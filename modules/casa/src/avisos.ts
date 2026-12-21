import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { clasificarVencimientos, estadoDeQuehacer, quienToca, sumarDias } from "./calculos.ts";
import { leer } from "./leer.ts";
import { calcularResumen, dinero } from "./resumen.ts";

// Lo que Casa aporta al resumen de la mañana de cada persona: los quehaceres que le tocan a ELLA hoy o que ya pasaron, y lo que
// vence en la casa hoy, mañana o en la última semana. Corre como la persona, así que solo ve lo que su acceso le deja; el turno
// de otra persona no entra al aviso de esta. Para el resumen del Inicio (`completo`) suma lo que debe o le deben a esta persona
// y lo que caduca pronto en la despensa.

const ATRASO_MAXIMO = 7;

export const avisosCasa: AvisosDeModulo = {
  tipos: [
    { id: "casa_turno", nombre: "Lo que te toca en casa", cosa: ["quehacer", "quehaceres"] },
    { id: "casa_vence", nombre: "Lo que vence en casa", cosa: ["vencimiento", "vencimientos"] },
  ],
  // la casa es de quienes viven en ella: su turno (ya filtrado por persona) y lo que vence les llega a todas
  compartidos: ["casa_turno", "casa_vence"],

  async hoy({ tx, userId, area, hoy, completo }) {
    const datos = await leer(tx, area);
    const manana = sumarDias(hoy, 1);
    const desde = sumarDias(hoy, -ATRASO_MAXIMO);
    const turnos = { personas: datos.personas, ausencias: datos.ausencias.map((a) => a.d), hechos: datos.hechos.map((h) => h.d) };
    const pendientes: Pendiente[] = [];

    for (const q of datos.quehaceres) {
      const e = estadoDeQuehacer(q.d, hoy);
      if (!q.d.proxima || q.d.proxima > manana || q.d.proxima < desde || (e.estado !== "vencido" && e.estado !== "hoy" && q.d.proxima !== manana)) continue;
      if (q.d.pausada || (q.d.hecho && q.d.cada_dias === null)) continue;
      // el día en que toca, o hoy si ya pasó: solo si es de esta persona
      if (quienToca(q.d, q.d.proxima < hoy ? hoy : q.d.proxima, turnos).persona !== userId) continue;
      pendientes.push({ clave: `casa:turno:${q.id}:${q.d.proxima}`, tipo: "casa_turno", fecha: q.d.proxima, texto: q.d.tarea });
    }

    for (const v of clasificarVencimientos(datos.vencimientos.map((x) => x.d), hoy, 1)) {
      if (v.fecha < desde) continue;
      pendientes.push({ clave: `casa:vence:${v.id}:${v.fecha}`, tipo: "casa_vence", fecha: v.fecha, texto: v.concepto, ...(v.costo ? { monto: dinero(v.costo) } : {}) });
    }
    if (completo) {
      const r = calcularResumen(datos, hoy, userId);
      const info = (clave: string, texto: string, extra: Partial<Pendiente> = {}): Pendiente => ({ clave: `casa:${clave}:${area}`, tipo: clave, fecha: hoy, texto, urgencia: "info", ir: `/a/${area}`, ...extra });
      for (const m of r.saldos.mios) for (const [i, linea] of m.lineas.slice(0, 2).entries()) pendientes.push(info(`saldo_${m.moneda}_${i}`, linea));
      const caduca = r.despensa.caduca;
      if (caduca.length) {
        const vencido = caduca.some((x) => x.nivel === "caducado");
        pendientes.push(info("caduca", vencido ? "Hay algo caducado en la despensa" : "Algo caduca pronto en la despensa", { urgencia: vencido ? "ahora" : caduca[0]!.dias <= 0 ? "hoy" : "pronto", detalle: caduca.slice(0, 3).map((x) => x.producto).join(", ") + (caduca.length > 3 ? ` y ${caduca.length - 3} más` : "") }));
      }
    }
    return pendientes;
  },
};
