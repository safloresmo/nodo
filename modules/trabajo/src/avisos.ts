import { DomainError } from "@nodo/core";
import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { aInstante, diasEntre, proximoTurno, sumarDias } from "./calculos.ts";
import { leer } from "./leer.ts";
import { calcularResumen, dinero, hhmm } from "./resumen.ts";

// Lo que Trabajo aporta al resumen de la mañana: el turno de hoy o de mañana y el pago que toca (o que ya se pasó, hasta una
// semana). Corre como la persona, así que solo ve lo que su acceso le deja. El texto lleva el nombre del empleo y la hora, nunca
// dinero: la cifra va aparte y solo se muestra si la persona activó los montos. Para el resumen del Inicio (`completo`) suma si
// hoy descansa o está de vacaciones y cuándo le pagan.

const ATRASO_MAXIMO = 7;

export const avisosTrabajo: AvisosDeModulo = {
  tipos: [
    { id: "trabajo_turno", nombre: "Tu turno de hoy o de mañana", cosa: ["turno", "turnos"] },
    { id: "trabajo_pago", nombre: "El pago que toca", cosa: ["pago", "pagos"] },
  ],

  async hoy({ tx, area, hoy, ahora: reloj, completo }) {
    let datos;
    try {
      datos = await leer(tx, area);
    } catch (e) {
      // un área de Trabajo genérica (aún no del módulo) no tiene de qué avisar
      if (e instanceof DomainError && e.code === "invalido") return [];
      throw e;
    }
    if (!datos.partes.turnos) return [];
    const manana = sumarDias(hoy, 1);
    const ahora = (reloj ?? new Date()).getTime();
    const r = calcularResumen(datos, ahora, hoy);
    const pendientes: Pendiente[] = [];

    const sitio = (empleo: string, entrada: string, salida: string) => `${empleo}, ${entrada}–${salida}`;
    for (const t of datos.turnos) {
      if (t.d.estado !== "Programado" || t.d.fecha < hoy || t.d.fecha > manana || !t.d.salida) continue;
      const nombre = datos.empleos.find((e) => e.id === t.d.empleo)?.d.nombre ?? "Trabajo";
      pendientes.push({ clave: `trabajo:turno:${t.id}`, tipo: "trabajo_turno", fecha: t.d.fecha, texto: sitio(nombre, hhmm(t.d.entrada, datos.zona), hhmm(t.d.salida, datos.zona)), hora: hhmm(t.d.entrada, datos.zona) });
    }
    // un turno que sale de un horario (aún sin programar)
    if (r.proximo && r.proximo.turno === null && r.proximo.fecha <= manana) {
      pendientes.push({ clave: `trabajo:turno:${r.proximo.empleo}:${r.proximo.fecha}`, tipo: "trabajo_turno", fecha: r.proximo.fecha, texto: sitio(r.proximo.empleo_nombre, r.proximo.hora_entrada, r.proximo.hora_salida), hora: r.proximo.hora_entrada });
    }

    for (const e of r.empleos) {
      const p = e.pago_esperado;
      if (p && p.fecha <= manana && p.fecha >= sumarDias(hoy, -ATRASO_MAXIMO)) pendientes.push({ clave: `trabajo:pago:${e.empleo}:${p.fecha}`, tipo: "trabajo_pago", fecha: p.fecha, texto: `Pago de ${e.nombre}`, monto: dinero(p.monto, e.moneda) });
      for (const f of e.periodos) {
        if (f.estado !== "Atrasado" || f.paga_el < sumarDias(hoy, -ATRASO_MAXIMO)) continue;
        pendientes.push({ clave: `trabajo:pago:${e.empleo}:${f.paga_el}`, tipo: "trabajo_pago", fecha: f.paga_el, texto: `Pago de ${e.nombre}`, monto: dinero(f.falta, e.moneda) });
      }
    }
    if (completo) pendientes.push(...delDia(datos, r, area, hoy));
    return pendientes;
  },
};

type Lectura = Awaited<ReturnType<typeof leer>>;

function delDia(datos: Lectura, r: ReturnType<typeof calcularResumen>, area: string, hoy: string): Pendiente[] {
  const info = (clave: string, texto: string, extra: Partial<Pendiente> = {}): Pendiente => ({ clave: `trabajo:${clave}:${area}`, tipo: clave, fecha: hoy, texto, urgencia: "info", ir: `/a/${area}`, ...extra });
  const salida: Pendiente[] = [];
  const ausente = datos.ausencias.find((a) => a.d.estado !== "Rechazada" && a.d.estado !== "Solicitada" && a.d.desde <= hoy && hoy <= a.d.hasta);
  if (ausente) {
    const tipo = ausente.d.tipo;
    salida.push(info("ausencia", tipo === "Vacaciones" ? "Estás de vacaciones" : tipo === "Descanso" || tipo === "Día libre" ? "Hoy descansas" : `Hoy tienes ${tipo.toLowerCase()}`, { detalle: `Hasta el ${diaLargo(ausente.d.hasta)}` }));
  } else if (datos.turnos.some((t) => t.d.supuesto && t.d.fecha === hoy)) {
    salida.push(info("dia_contado", "¿Trabajaste hoy?", { detalle: "Se cuenta solo según tu horario; avisa si faltaste, llegaste tarde o hiciste extra" }));
  } else if (datos.empleos.length) {
    // desde la medianoche, para que un turno de hoy que ya empezó cuente como de hoy
    const sigue = proximoTurno({ turnos: datos.turnos.map((t) => t.d), horarios: datos.horarios.map((h) => h.d), festivos: datos.festivos.map((f) => f.d), ausencias: datos.ausencias.map((a) => a.d), ahora: Date.parse(aInstante(hoy, "00:00", datos.zona)), zona: datos.zona, hoy });
    if (sigue && sigue.fecha > hoy) {
      const cuando = sigue.fecha === sumarDias(hoy, 1) ? "mañana" : `en ${diasEntre(hoy, sigue.fecha)} días`;
      const nombre = datos.empleos.find((e) => e.id === sigue.empleo)?.d.nombre ?? "Trabajo";
      salida.push(info("descanso", "Hoy descansas", { detalle: `Tu siguiente turno es ${cuando}: ${nombre}, ${hhmm(sigue.entrada, datos.zona)}–${hhmm(sigue.salida, datos.zona)}` }));
    }
  }
  const pagos = r.empleos.flatMap((e) => (e.pago_esperado && diasEntre(hoy, e.pago_esperado.fecha) > 1 && diasEntre(hoy, e.pago_esperado.fecha) <= 14 ? [{ e, p: e.pago_esperado }] : [])).sort((a, b) => (a.p.fecha < b.p.fecha ? -1 : 1));
  if (pagos[0]) salida.push(info("proximo_pago", `Pago de ${pagos[0].e.nombre}`, { detalle: `En ${diasEntre(hoy, pagos[0].p.fecha)} días, estimado`, monto: dinero(pagos[0].p.monto, pagos[0].e.moneda) }));
  return salida;
}

const diaLargo = (iso: string): string => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
