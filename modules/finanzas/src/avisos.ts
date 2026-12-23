import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { estadoDeCuenta, loQueVence, mesesDespues, proximoPago, sumarDias } from "./calculos.ts";
import { gruposDelArea } from "./amigos-datos.ts";
import { leer } from "./leer.ts";
import { planPagaPrimero, planVivo } from "./plan-de-gasto.ts";
import { calcularResumen } from "./resumen.ts";
import { gastoPorDia } from "./series.ts";

// Lo que Finanzas aporta al resumen de la mañana: los pagos de tarjeta, las cuotas y los cargos fijos que vencen
// hoy o mañana, y lo que se pasó de fecha en la última semana. Es la misma cuenta que «Lo que vence» del resumen. Para el
// resumen del Inicio (`completo`) suma lo que ya sabe el resumen del área: lo gastado en el mes, lo que rindió el dinero hoy
// y los pagos por confirmar.

const ATRASO_MAXIMO = 7;

const dinero = (centavos: number, moneda: string): string =>
  `$${(centavos / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${moneda === "MXN" ? "" : ` ${moneda}`}`;

export const avisosFinanzas: AvisosDeModulo = {
  tipos: [{ id: "vence", nombre: "Lo que vence", cosa: ["pago", "pagos"] }, { id: "aparta", nombre: "Aparta lo que cobraste", cosa: ["recordatorio", "recordatorios"] }, { id: "amigos", nombre: "Pagos de cuentas entre amigos", cosa: ["pago por confirmar", "pagos por confirmar"] }],

  async hoy({ tx, area, hoy, completo, escribe }) {
    const datos = await leer(tx, area);
    const manana = sumarDias(hoy, 1);
    const pendientes: Pendiente[] = [];

    // el pago de una tarjeta ya incluye las cuotas de ese día: no se cuentan otra vez
    const enTarjeta = new Set<string>();
    for (const c of datos.cuentas) {
      if (c.d.clase !== "credito" || !c.d.dia_corte || !c.d.dia_pago) continue;
      const pago = proximoPago(c.d.dia_pago, hoy);
      if (pago > manana) continue;
      const suyos = datos.movimientos.map((m) => m.d).filter((m) => m.cuenta === c.id);
      const estado = estadoDeCuenta({ dia_corte: c.d.dia_corte, dia_pago: c.d.dia_pago }, pago, suyos, datos.cuotas.filter((q) => q.d.cuenta === c.id).map((q) => q.d), suyos.reduce((a, m) => a + m.importe, 0), hoy);
      if (estado.a_pagar <= 0) continue;
      enTarjeta.add(`${c.id}|${pago}`);
      pendientes.push({ clave: `finanzas:tarjeta:${c.id}:${pago}`, tipo: "vence", fecha: pago, texto: `Pago de ${c.d.nombre}`, monto: dinero(estado.a_pagar, c.d.moneda), ir: `/a/${area}/vence` });
    }

    const desde = sumarDias(hoy, -ATRASO_MAXIMO);
    const vence = loQueVence(
      datos.cuotas.filter((q) => !enTarjeta.has(`${q.d.cuenta}|${q.d.fecha}`)).map((q) => ({ registro: q.id, fecha: q.d.fecha, monto: q.d.monto, moneda: q.d.moneda, concepto: q.d.concepto ?? "Cuota" })),
      datos.recurrentes.map((r) => ({ registro: r.id, nombre: r.d.nombre, siguiente_fecha: r.d.siguiente_fecha, monto: r.d.monto, moneda: r.d.moneda, estado: r.d.estado, termina: r.d.termina })),
      hoy,
      1,
    );
    for (const v of vence) {
      if (v.fecha < desde) continue;
      const recurrente = v.tipo === "recurrente" ? datos.recurrentes.find((r) => r.id === v.registro) : undefined;
      pendientes.push({ clave: `finanzas:${v.tipo}:${v.registro}:${v.fecha}`, tipo: "vence", fecha: v.fecha, texto: v.concepto, ...(v.monto === null ? {} : { monto: dinero(v.monto, v.moneda ?? "MXN") }), ir: `/a/${area}/vence`, ...(recurrente && escribe ? { accion: { nombre: "finanzas.registrar_recurrente", entrada: { area, recurrente: recurrente.id, version: recurrente.version, motivo: "registrado desde «Hoy»" } } } : {}) });
    }
    // «págate primero»: tras un cobro reciente, mientras falte apartar. Solo un recordatorio: nunca mueve dinero
    const guardado = planVivo(datos)?.d;
    if (guardado?.gasto === "paga_primero") {
      const p = planPagaPrimero(datos, hoy, { porcentaje: guardado.apartar_pct, monto: guardado.apartar_monto });
      if (p.recordar && p.recordar.fecha >= sumarDias(hoy, -3)) pendientes.push({ clave: `finanzas:aparta:${area}:${p.recordar.fecha}`, tipo: "aparta", fecha: hoy, texto: `Cobraste ${dinero(p.recordar.importe, "MXN")}: aparta ${dinero(p.recordar.apartar, "MXN")}`, urgencia: "hoy", ir: `/a/${area}` });
    }
    // «ya le pagué» que dejó alguien con el enlace de una cuenta entre amigos: hasta que lo confirmas no cambia ningún saldo. Solo se lee si hay cuentas entre amigos
    if (datos.grupos?.length) {
      const grupos = gruposDelArea(datos);
      const { rows } = await tx.query("select id, group_id, from_n, to_n, amount from friend_notices where area_id = $1 order by created_at limit 10", [area]);
      for (const r of rows) {
        const g = grupos.find((x) => x.id === r.group_id);
        const de = g?.personas.find((p) => p.d.numero === r.from_n);
        const a = g?.personas.find((p) => p.d.numero === r.to_n);
        if (!g || !de || !a) continue;
        const contigo = a.id === g.tu.id;
        pendientes.push({ clave: `finanzas:amigos:${r.id}`, tipo: "amigos", fecha: hoy, urgencia: "hoy", texto: contigo ? `${de.d.nombre} dice que ya te pagó` : `${de.d.nombre} dice que ya le pagó a ${a.d.nombre}`, detalle: g.d.nombre, monto: dinero(Number(r.amount), "MXN"), ir: `/a/${area}/finanzas/amigos?cuenta=${g.id}` });
      }
    }
    if (completo) pendientes.push(...delDia(datos, area, hoy));
    return pendientes;
  },
};

function delDia(datos: Awaited<ReturnType<typeof leer>>, area: string, hoy: string): Pendiente[] {
  const r = calcularResumen(datos, hoy);
  const info = (clave: string, texto: string, detalle?: string, urgencia: "hoy" | "info" = "info"): Pendiente => ({ clave: `finanzas:${clave}:${area}`, tipo: clave, fecha: hoy, texto, urgencia, ir: `/a/${area}`, ...(detalle ? { detalle } : {}) });
  const salida: Pendiente[] = [];
  const porConfirmar = r.por_confirmar.length;
  if (porConfirmar) salida.push({ ...info("por_confirmar", `${porConfirmar === 1 ? "Tienes 1 pago" : `Tienes ${porConfirmar} pagos`} por confirmar`, undefined, "hoy"), ir: `/a/${area}?ver=por-confirmar` });
  const gasto = r.por_moneda.MXN?.gasto_mes ?? 0;
  if (gasto > 0) {
    // el mes pasado hasta este mismo día, como en la gráfica «Gastado este mes»
    const antes = gastoPorDia(datos.movimientos.map((m) => m.d), mesesDespues(`${r.mes}-01`, -1), mesesDespues(hoy, -1)).reduce((a, p) => a + p.valor, 0);
    const dif = gasto - antes;
    salida.push(info("gasto_mes", `Llevas ${dinero(gasto, "MXN")} gastados este mes`, antes > 0 && dif !== 0 ? `${dinero(Math.abs(dif), "MXN")} ${dif > 0 ? "más" : "menos"} que el mes pasado a esta fecha` : undefined));
  }
  const rindio = r.rendimientos.filter((x) => x.moneda === "MXN").reduce((a, x) => a + x.dia.neto, 0);
  if (rindio > 0) salida.push(info("rendimiento", `Tu dinero rindió ${dinero(rindio, "MXN")} hoy (estimado)`));
  return salida;
}
