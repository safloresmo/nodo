import { leer } from "../lib/api.ts";
import type { Area } from "../marco/areas.tsx";
import { esSalud } from "../salud/datos.ts";

const RECIENTE = "nodo.precalentado";
const SEIS_HORAS = 6 * 3_600_000;

/**
 * Con señal, lee lo que piden los formularios de captura (cuentas, categorías, campos de cada colección) para que
 * existan guardados la primera vez que se necesitan sin señal. Las peticiones son las mismas que hacen los formularios.
 */
export async function precalentar(areas: Area[]): Promise<void> {
  // la lista de áreas se vuelve a leer a menudo: sin esto, cada recarga repetía decenas de lecturas y agotaba el tope por minuto
  const firma = areas.map((a) => `${a.area}:${a.colecciones.length}`).join(",");
  try {
    const [cuando, cual] = (localStorage.getItem(RECIENTE) ?? "").split("|");
    if (cual === firma && Date.now() - Number(cuando) < SEIS_HORAS) return;
    localStorage.setItem(RECIENTE, `${Date.now()}|${firma}`);
  } catch {
    // sin almacenamiento (ventana privada): se precalienta como antes
  }
  const pedidos: [string, unknown][] = [];
  for (const a of areas.filter((x) => x.nivel !== "leer")) {
    if (a.modulo === "finanzas") {
      pedidos.push(["finanzas.resumen", { area: a.area, campos: ["cuentas", "categorias_disponibles"] }]);
      const movimientos = a.colecciones.find((c) => c.clave === "movimientos")?.coleccion;
      if (movimientos) pedidos.push(["nucleo.leer_registros", { coleccion: movimientos, campos: ["concepto", "categoria"], limite: 100 }]);
    }
    // lo que piden «Pesarme» y «Marcar hábitos» sin señal
    if (esSalud(a)) pedidos.push(["salud.resumen_salud", { area: a.area, campos: ["peso"] }], ["salud.resumen_salud", { area: a.area, campos: ["habitos"] }]);
    for (const c of a.colecciones) pedidos.push(["nucleo.describir_coleccion", { coleccion: c.coleccion }]);
  }
  for (const [id, entrada] of pedidos.slice(0, 40)) {
    try {
      await leer(id, entrada);
    } catch {
      return; // sin red o sin permiso: no se insiste
    }
  }
}
