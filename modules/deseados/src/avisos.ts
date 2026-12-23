import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { bajadas, llegoAlObjetivo, sumarDias } from "./calculos.ts";
import { type Datos, leer } from "./leer.ts";
import { dinero } from "./resumen.ts";

// Lo que «Por comprar» aporta al resumen de la mañana: lo que bajó de precio en la última semana y lo que se quiere para hoy o mañana.
// Corre como la persona, así que solo ve lo que su acceso le deja.

const ATRASO_MAXIMO = 7;

export const avisosDeseados: AvisosDeModulo = {
  tipos: [
    { id: "deseado_baja", nombre: "Bajadas de precio de lo que quiero", cosa: ["bajada de precio", "bajadas de precio"] },
    { id: "deseado_objetivo", nombre: "Lo que llegó a tu precio", cosa: ["deseo que llegó a su precio", "deseos que llegaron a su precio"] },
    { id: "deseado_cuando", nombre: "Lo que quiero para hoy o mañana", cosa: ["deseo con fecha", "deseos con fecha"] },
  ],

  async hoy({ tx, area, hoy }) {
    return pendientesDe(await leer(tx, area), hoy);
  },
};

/** Los pendientes del día para unos datos ya leídos (sin base, para poder probarlo). */
export function pendientesDe(datos: Datos, hoy: string): Pendiente[] {
  const manana = sumarDias(hoy, 1);
  const desde = sumarDias(hoy, -ATRASO_MAXIMO);
  const deseados = datos.deseados.map((d) => d.d);
  const pendientes: Pendiente[] = [];
  // Como las bajadas, sale la semana después de anotar el precio y no todos los días sin fin. Si además bajó, sale solo este aviso.
  const conObjetivo = new Set<string>();
  for (const d of deseados.filter(llegoAlObjetivo)) {
    if (!d.revisado || d.revisado < desde || d.revisado > hoy) continue;
    conObjetivo.add(d.id);
    pendientes.push({ clave: `deseados:objetivo:${d.id}:${d.precio}`, tipo: "deseado_objetivo", fecha: d.revisado, texto: d.cosa, monto: dinero(d.precio!, d.moneda), urgencia: "info", detalle: "Llegó a tu precio" });
  }
  for (const b of bajadas(deseados, datos.precios.map((p) => p.d), hoy, ATRASO_MAXIMO)) {
    if (conObjetivo.has(b.deseado)) continue;
    const d = deseados.find((x) => x.id === b.deseado)!;
    pendientes.push({ clave: `deseados:baja:${b.deseado}:${b.fecha}`, tipo: "deseado_baja", fecha: b.fecha, texto: d.cosa, monto: dinero(b.ahora, d.moneda), urgencia: "info", detalle: "Bajó de precio" });
  }
  for (const d of deseados) {
    if ((d.estado !== "Deseado" && d.estado !== "Apartado") || !d.cuando || d.cuando > manana || d.cuando < desde) continue;
    pendientes.push({ clave: `deseados:cuando:${d.id}:${d.cuando}`, tipo: "deseado_cuando", fecha: d.cuando, texto: d.cosa, ...(d.precio !== null ? { monto: dinero(d.precio, d.moneda) } : {}) });
  }
  return pendientes;
}
