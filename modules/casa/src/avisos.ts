import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { clasificarVencimientos, estadoDeQuehacer, quienToca, sumarDias } from "./calculos.ts";
import { type Datos, leer } from "./leer.ts";
import { plantasDesde } from "./plantas.ts";
import { calcularResumen, dinero } from "./resumen.ts";

// Lo que otras personas agregan al súper se junta en un solo aviso por casa (`agregados`, que corre el trabajo «aviso_altas»).
// Lo que Casa aporta al resumen de la mañana de cada persona: los quehaceres que le tocan a ELLA hoy o que ya pasaron, y lo que
// vence en la casa hoy, mañana o en la última semana. Corre como la persona, así que solo ve lo que su acceso le deja; el turno
// de otra persona no entra al aviso de esta. Para el resumen del Inicio (`completo`) suma lo que debe o le deben a esta persona
// y lo que caduca pronto en la despensa.

const ATRASO_MAXIMO = 7;

export const avisosCasa: AvisosDeModulo = {
  tipos: [
    { id: "casa_turno", nombre: "Lo que te toca en casa", cosa: ["quehacer", "quehaceres"] },
    { id: "casa_vence", nombre: "Lo que vence en casa", cosa: ["vencimiento", "vencimientos"] },
    { id: "casa_super", nombre: "Lo que otra persona agrega al súper", cosa: ["cosa del súper", "cosas del súper"] },
    { id: "casa_plantas", nombre: "Las plantas que tocan", cosa: ["riego de plantas", "riegos de plantas"] },
  ],
  // la casa es de quienes viven en ella: su turno (ya filtrado por persona), lo que vence y lo que se agrega al súper les llega a todas
  compartidos: ["casa_turno", "casa_vence", "casa_super", "casa_plantas"],

  async agregados({ tx, userId, area, desde, hasta }) {
    const { rows } = await tx.query(
      `select r.data->>'cosa' as cosa from records r join collections c on c.id = r.collection_id
       where r.area_id = $1 and c.key = 'super' and c.owner_module = 'casa' and not c.archived and not r.archived
         and coalesce(r.data->>'comprado', 'false') <> 'true' and r.created_at >= $2 and r.created_at < $3 and r.created_by <> $4
       order by r.created_at, r.id`,
      [area, desde, hasta, userId],
    );
    const vistas = new Set<string>();
    const cosas = rows.map((r) => String(r.cosa ?? "").trim()).filter((c) => c && !vistas.has(c.toLowerCase()) && vistas.add(c.toLowerCase()));
    if (!cosas.length) return null;
    const nombres = cosas.slice(0, 3);
    const resto = cosas.length - nombres.length;
    const partes = resto ? [...nombres, `${resto} más`] : nombres;
    return {
      tipo: "casa_super",
      titulo: cosas.length === 1 ? "Se agregó 1 cosa al súper" : `Se agregaron ${cosas.length} cosas al súper`,
      lista: partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}` : partes[0]!,
      ruta: `/a/${area}`,
    };
  },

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
    pendientes.push(...(plantasQueTocan(datos, userId, area, hoy)));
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

/**
 * Las plantas que tocan hoy o se pasaron, en un solo aviso para no hacer una línea por planta. Mientras alguien está de salida («Voy a salir»),
 * el aviso le llega a quien riega y no a quien se fue. Una casa sin plantas (o anterior a ellas) no aporta nada.
 */
function plantasQueTocan(datos: Datos, userId: string, area: string, hoy: string): Pendiente[] {
  const pl = plantasDesde(area, datos.colecciones, datos.filasDePlantas);
  if (!pl) return [];
  const vigentes = pl.salidas.filter((s) => s.desde <= hoy && hoy <= s.hasta);
  if (vigentes.some((s) => s.persona === userId) && !vigentes.some((s) => s.riega === userId)) return [];
  const tocan = pl.plantas.filter((p) => p.proximo_riego !== null && p.proximo_riego <= hoy).sort((a, b) => (a.proximo_riego! < b.proximo_riego! ? -1 : a.proximo_riego! > b.proximo_riego! ? 1 : a.nombre.localeCompare(b.nombre, "es")));
  if (!tocan.length) return [];
  const nombres = tocan.slice(0, 3).map((p) => p.nombre);
  const resto = tocan.length - nombres.length;
  const lista = resto ? [...nombres, `${resto} más`] : nombres;
  const sale = vigentes.find((s) => s.riega === userId && s.persona !== userId);
  const atrasadas = tocan.some((p) => p.proximo_riego! < hoy);
  const texto = tocan.length === 1 ? "Toca regar 1 planta" : `Toca regar ${tocan.length} plantas`;
  return [{ clave: `casa:plantas:${area}:${hoy}`, tipo: "casa_plantas", fecha: hoy, texto: sale ? `${texto} mientras alguien no está` : texto, detalle: lista.length > 1 ? `${lista.slice(0, -1).join(", ")} y ${lista.at(-1)}` : lista[0]!, urgencia: atrasadas ? "ahora" : "hoy", ir: `/a/${area}/casa/plantas` }];
}
