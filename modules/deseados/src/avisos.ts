import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { bajadas, sumarDias } from "./calculos.ts";
import { leer } from "./leer.ts";
import { dinero } from "./resumen.ts";

// Lo que Deseados aporta al resumen de la mañana: lo que bajó de precio en la última semana y lo que se quiere para hoy o mañana.
// Corre como la persona, así que solo ve lo que su acceso le deja.

const ATRASO_MAXIMO = 7;

export const avisosDeseados: AvisosDeModulo = {
  tipos: [
    { id: "deseado_baja", nombre: "Bajadas de precio de lo que quiero", cosa: ["bajada de precio", "bajadas de precio"] },
    { id: "deseado_cuando", nombre: "Lo que quiero para hoy o mañana", cosa: ["deseo con fecha", "deseos con fecha"] },
  ],

  async hoy({ tx, area, hoy }) {
    const datos = await leer(tx, area);
    const manana = sumarDias(hoy, 1);
    const desde = sumarDias(hoy, -ATRASO_MAXIMO);
    const deseados = datos.deseados.map((d) => d.d);
    const pendientes: Pendiente[] = [];
    for (const b of bajadas(deseados, datos.precios.map((p) => p.d), hoy, ATRASO_MAXIMO)) {
      const d = deseados.find((x) => x.id === b.deseado)!;
      pendientes.push({ clave: `deseados:baja:${b.deseado}:${b.fecha}`, tipo: "deseado_baja", fecha: b.fecha, texto: d.cosa, monto: dinero(b.ahora, d.moneda), urgencia: "info", detalle: "Bajó de precio" });
    }
    for (const d of deseados) {
      if ((d.estado !== "Deseado" && d.estado !== "Apartado") || !d.cuando || d.cuando > manana || d.cuando < desde) continue;
      pendientes.push({ clave: `deseados:cuando:${d.id}:${d.cuando}`, tipo: "deseado_cuando", fecha: d.cuando, texto: d.cosa, ...(d.precio !== null ? { monto: dinero(d.precio, d.moneda) } : {}) });
    }
    return pendientes;
  },
};
