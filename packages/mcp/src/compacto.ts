// La capa común de salida: respuestas más cortas para quien las lee (un agente que paga por cada carácter).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Claves que son id de algo con nombre, y la lista donde ese algo viene con su nombre. */
const PLURAL: Record<string, string> = { area: "areas", coleccion: "colecciones", cuenta: "cuentas" };

type Nombres = Map<string, string>;

/** Quita las claves en null y los arreglos vacíos de los objetos; los elementos de un arreglo se conservan, y las listas de primer nivel también (una lista vacía es la respuesta). */
function limpiar(valor: unknown, raiz = true): unknown {
  if (Array.isArray(valor)) return valor.map((v) => limpiar(v, false));
  if (valor && typeof valor === "object") {
    const salida: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor)) {
      if (v === null || (!raiz && Array.isArray(v) && v.length === 0)) continue;
      salida[k] = limpiar(v, false);
    }
    return salida;
  }
  return valor;
}

const esObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Los nombres que la misma respuesta ya trae: los elementos de `areas`, `colecciones` y `cuentas` con su id y su `nombre`. */
function recoger(valor: unknown, clave: string | null, nombres: Record<string, Nombres>): void {
  if (Array.isArray(valor)) return valor.forEach((v) => recoger(v, clave, nombres));
  if (!esObjeto(valor)) return;
  for (const [k, plural] of Object.entries(PLURAL)) {
    if (clave === plural && typeof valor[k] === "string" && UUID.test(valor[k]) && typeof valor.nombre === "string") nombres[k]!.set(valor[k], valor.nombre);
  }
  for (const [k, v] of Object.entries(valor)) recoger(v, k, nombres);
}

function anadir(valor: unknown, clave: string | null, nombres: Record<string, Nombres>): unknown {
  if (Array.isArray(valor)) return valor.map((v) => anadir(v, clave, nombres));
  if (!esObjeto(valor)) return valor;
  const salida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(valor)) {
    salida[k] = anadir(v, k, nombres);
    const nombre = typeof v === "string" ? nombres[k]?.get(v) : undefined;
    // el elemento que define el nombre ya lo trae; los demás lo ganan al lado de su id
    if (nombre !== undefined && !(`${k}_nombre` in valor) && !(clave === PLURAL[k] && "nombre" in valor)) salida[`${k}_nombre`] = nombre;
  }
  return salida;
}

/** Respuesta de una herramienta sin ruido: sin nulls ni arreglos vacíos, y con el nombre junto a los ids que la propia respuesta nombra. */
export function compactar(valor: unknown): unknown {
  const nombres: Record<string, Nombres> = Object.fromEntries(Object.keys(PLURAL).map((k) => [k, new Map()]));
  const limpio = limpiar(valor);
  recoger(limpio, null, nombres);
  return anadir(limpio, null, nombres);
}
