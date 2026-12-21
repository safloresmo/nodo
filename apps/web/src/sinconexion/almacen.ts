// Almacén de lo que la página guarda para abrir sin señal: IndexedDB en el navegador y un Map en las pruebas.
// Todo lleva a la persona dentro de la clave o del valor: ver `lecturas.ts` y `cola.ts`.

export type Tienda = "lecturas" | "cola" | "meta" | "avisos";
export const TIENDAS: Tienda[] = ["lecturas", "cola", "meta", "avisos"];
export const NOMBRE_DB = "nodo-sin-conexion";

export interface Almacen {
  ver<T>(tienda: Tienda, clave: string): Promise<T | undefined>;
  poner(tienda: Tienda, clave: string, valor: unknown): Promise<void>;
  quitar(tienda: Tienda, clave: string): Promise<void>;
  /** Los valores de una tienda, con su clave. */
  todos<T>(tienda: Tienda): Promise<{ clave: string; valor: T }[]>;
  vaciar(tienda?: Tienda): Promise<void>;
}

export function almacenEnMemoria(): Almacen {
  const t = new Map<Tienda, Map<string, unknown>>(TIENDAS.map((n) => [n, new Map()]));
  // se copia al entrar y al salir, como hace IndexedDB: nadie comparte objetos con el almacén
  const copia = <T>(v: T): T => structuredClone(v);
  return {
    ver: async <T>(tienda: Tienda, clave: string) => copia(t.get(tienda)!.get(clave) as T | undefined),
    poner: async (tienda, clave, valor) => void t.get(tienda)!.set(clave, copia(valor)),
    quitar: async (tienda, clave) => void t.get(tienda)!.delete(clave),
    todos: async <T>(tienda: Tienda) => [...t.get(tienda)!].map(([clave, valor]) => ({ clave, valor: copia(valor) as T })),
    vaciar: async (tienda) => {
      for (const n of tienda ? [tienda] : TIENDAS) t.get(n)!.clear();
    },
  };
}

/** IndexedDB sin biblioteca. Se reabre si el navegador cierra la conexión; una escritura termina cuando la transacción se confirma. */
export function almacenIndexedDB(): Almacen {
  let abierta: Promise<IDBDatabase> | null = null;
  const abrir = (): Promise<IDBDatabase> =>
    (abierta ??= new Promise<IDBDatabase>((ok, mal) => {
      const r = indexedDB.open(NOMBRE_DB, 1);
      r.onupgradeneeded = () => {
        for (const n of TIENDAS) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n);
      };
      r.onsuccess = () => {
        r.result.onclose = r.result.onversionchange = () => (abierta = null);
        ok(r.result);
      };
      r.onerror = () => mal(r.error);
      r.onblocked = () => mal(new Error("IndexedDB bloqueada"));
    }).catch((e) => ((abierta = null), Promise.reject(e))));
  /** Corre `f` (que solo pide cosas, sin esperar) en una transacción y devuelve su resultado al confirmarse. */
  const con = async <T>(tienda: Tienda, modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest[]): Promise<T[]> => {
    const t = (await abrir()).transaction(tienda, modo);
    const pedidos = f(t.objectStore(tienda));
    return new Promise((ok, mal) => {
      t.oncomplete = () => ok(pedidos.map((p) => p.result as T));
      t.onerror = t.onabort = () => mal(t.error);
    });
  };
  return {
    ver: async <T>(tienda: Tienda, clave: string) => (await con<T>(tienda, "readonly", (s) => [s.get(clave)]))[0],
    poner: async (tienda, clave, valor) => void (await con(tienda, "readwrite", (s) => [s.put(valor, clave)])),
    quitar: async (tienda, clave) => void (await con(tienda, "readwrite", (s) => [s.delete(clave)])),
    todos: async <T>(tienda: Tienda) => {
      const [claves, valores] = await con<unknown[]>(tienda, "readonly", (s) => [s.getAllKeys(), s.getAll()]);
      return (claves as IDBValidKey[]).map((c, i) => ({ clave: String(c), valor: valores![i] as T }));
    },
    vaciar: async (tienda) => {
      for (const n of tienda ? [tienda] : TIENDAS) await con(n, "readwrite", (s) => [s.clear()]);
    },
  };
}

let unico: Almacen | undefined;
/** El almacén de la página: IndexedDB, o la memoria de la pestaña si el navegador no la deja usar (navegación privada). */
export function almacen(): Almacen {
  return (unico ??= typeof indexedDB === "undefined" ? almacenEnMemoria() : almacenIndexedDB());
}
