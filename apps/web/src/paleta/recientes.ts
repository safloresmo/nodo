/** Lo último que se abrió desde la búsqueda, y cuántas veces se usó cada destino de «Añadir a…»; todo por usuario en localStorage. */
export interface Reciente {
  clave: string;
  titulo: string;
  detalle?: string;
  tipo: string;
  ruta: string;
}

const MAX = 5;
const llave = (cual: string, usuario: string) => `nodo.${cual}.${usuario}`;

function leerJson<T>(k: string, defecto: T): T {
  try {
    return (JSON.parse(localStorage.getItem(k) ?? "null") as T | null) ?? defecto;
  } catch {
    return defecto;
  }
}
function guardarJson(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    // sin almacenamiento: no hay recientes y ya
  }
}

export const recientes = (usuario: string): Reciente[] => leerJson<Reciente[]>(llave("buscados", usuario), []).filter((r) => r && typeof r.clave === "string" && typeof r.ruta === "string").slice(0, MAX);

export function anotarReciente(usuario: string, nuevo: Reciente) {
  guardarJson(llave("buscados", usuario), [nuevo, ...recientes(usuario).filter((r) => r.clave !== nuevo.clave)].slice(0, MAX));
}

export const usos = (usuario: string): Record<string, number> => leerJson<Record<string, number>>(llave("usos", usuario), {});

export function anotarUso(usuario: string, destino: string) {
  const u = usos(usuario);
  u[destino] = (u[destino] ?? 0) + 1;
  guardarJson(llave("usos", usuario), u);
}

/** Los `n` destinos más usados (con al menos un uso), del más al menos usado. */
export const masUsados = (usuario: string, n = 3): string[] =>
  Object.entries(usos(usuario))
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k);

/** Si la persona descartó la oferta del Recetario («Ahora no»); por usuario en localStorage. */
export const ofertaDescartada = (usuario: string): boolean => leerJson<boolean>(llave("sin-oferta-recetario", usuario), false);
export const descartarOferta = (usuario: string) => guardarJson(llave("sin-oferta-recetario", usuario), true);
