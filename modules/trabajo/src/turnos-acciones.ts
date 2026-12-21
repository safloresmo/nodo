import { DomainError } from "@nodo/core";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { aInstante, diasEntre, fechaLocalDe, pagarTurnos, periodoDeEmpleo, periodoParaCobro, seEncima, sueldoDelPeriodo, sumarDias, type Periodo } from "./calculos.ts";
import { alta, area, bloquear, bloquearEmpleo, cambia, centavos, centavosOCero, delArea, empleoRef, fecha, horaOInstante, huella, id, instante, monto, motivo, pesos, sinHora } from "./comun.ts";
import { ESTADOS_DE_AUSENCIA, TIPOS_DE_AUSENCIA, TIPOS_DE_DIA, TIPOS_DE_FESTIVO } from "./esquema.ts";
import { type Datos, ahoraDe, empleoDe } from "./leer.ts";
import { calcularResumen } from "./resumen.ts";

// Lo que se hace todos los días: registrar y fichar turnos, corregirlos, anotar lo cobrado, las vacaciones y los festivos.
// Los turnos se escriben con la hora local de quien los anota (HH:MM) o con instantes UTC; adentro todo es UTC.

const HORA = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const VEINTE_HORAS = 20 * 3_600_000;
const instanteDe = (ms: number): string => sinHora(new Date(ms).toISOString());

const ctxDePago = (datos: Datos, ms: number) => ({ zona: datos.zona, ahora: ms, tarifas: datos.tarifas.map((x) => x.d), reglas: datos.reglas.map((x) => x.d), festivos: datos.festivos.map((x) => x.d), empleos: datos.empleos.map((x) => x.d) });

/** Lo que paga un turno, junto con los trabajados (para que cuenten las horas extra de su semana). */
function desgloseDe(datos: Datos, ms: number, turno: string) {
  const lista = datos.turnos.filter((t) => t.d.estado === "Trabajado" || t.id === turno).map((t) => t.d);
  return pagarTurnos(lista, ctxDePago(datos, ms)).get(turno)!;
}

/** La hora local de un día, o un instante tal cual. */
const resolver = (valor: string, dia: string, zona: string): string => (HORA.test(valor) ? aInstante(dia, valor, zona) : sinHora(valor));

const salidaDeTurno = z.object({
  turno: id,
  version: z.number().int(),
  fecha: z.string(),
  entrada: z.string(),
  salida: z.string().nullable(),
  estado: z.string(),
  horas: z.number().describe("Horas netas (sin el descanso)."),
  ganado: z.string().describe("Lo que el empleo debe pagar por el turno, en pesos (estimado)."),
  total: z.string().describe("Con las propinas."),
  sin_tarifa: z.boolean(),
  repetido: z.boolean(),
});

async function respuestaDeTurno(ctx: { tx: Parameters<typeof ahoraDe>[0] }, area: string, ms: number, r: { id: string; version: number }, repetido: boolean): Promise<z.input<typeof salidaDeTurno>> {
  const { datos } = await ahoraDe(ctx.tx, area, instanteDe(ms));
  const t = datos.turnos.find((x) => x.id === r.id)!;
  const d = desgloseDe(datos, ms, r.id);
  return { turno: r.id, version: t.version, fecha: t.d.fecha, entrada: t.d.entrada, salida: t.d.salida, estado: t.d.estado, horas: Math.round((d.minutos / 60) * 100) / 100, ganado: pesos(d.ganado), total: pesos(d.total), sin_tarifa: d.sin_tarifa, repetido };
}

function sinEncimar(datos: Datos, ms: number, empleo: string, entrada: string, salida: string | null, excepto?: string): void {
  const choca = datos.turnos.find((t) => t.id !== excepto && !t.d.supuesto && t.d.empleo === empleo && t.d.estado !== "Cancelado" && seEncima({ entrada, salida }, t.d, ms));
  if (choca) throw new DomainError("invalido", `se encima con un turno de ese empleo (${choca.d.entrada} a ${choca.d.salida ?? "sin salida"}, ${choca.d.estado.toLowerCase()}): corrígelo con «corregir_turno» o elige otro horario`, { turno: choca.id });
}

const dinero = { propinas: monto.optional().describe("Propinas que recibiste en el turno, en pesos (en tu mano: no las debe el empleo)."), bono: monto.optional().describe("Bono u otro ingreso que paga el empleo por el turno, en pesos.") };

export const accionesDeTurnos: ActionDef[] = [
  defineAction({
    id: "trabajo.registrar_turno",
    descripcion:
      "Registra un turno: entrada y salida (HH:MM de tu hora local con «fecha», o instantes UTC), el descanso sin pago, las propinas y el bono. Si la salida es menor que la entrada, termina al día siguiente. «estado» es «Trabajado» (ya pasó) o «Programado» (lo que viene: de ahí sale el próximo turno y lo proyectado). Un turno no se encima con otro del mismo empleo. Responde las horas y lo ganado, estimados. Con «huella» no se duplica.",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: (e) => centavosOCero(e.propinas) + centavosOCero(e.bono) },
    entrada: z.strictObject({
      area,
      empleo: empleoRef,
      fecha: fecha.optional().describe("El día en que empieza, en tu hora local; por omisión, hoy (o el de la entrada si es un instante)."),
      entrada: horaOInstante,
      salida: horaOInstante,
      descanso_min: z.number().int().min(0).max(720).optional().describe("Minutos de descanso sin pago."),
      ...dinero,
      estado: z.enum(["Trabajado", "Programado"]).default("Trabajado"),
      tipo_dia: z.enum(TIPOS_DE_DIA).optional().describe("«Día completo», «Medio día» o «Por horas»; sin decirlo sale de las horas (7 h 30 min o más es un día completo, hasta 4 h un medio día; cada empleo puede cambiarlo)."),
      nota: z.string().trim().max(500).optional(),
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: salidaDeTurno.extend({ prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, entrada: "08:00", salida: "16:00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, ms, hoy } = await ahoraDe(ctx.tx, e.area);
      const emp = empleoDe(datos, e.empleo);
      const entrada = resolver(e.entrada, e.fecha ?? hoy, datos.zona);
      const dia = e.fecha ?? (HORA.test(e.entrada) ? hoy : fechaLocalDe(entrada, datos.zona));
      let salida = resolver(e.salida, dia, datos.zona);
      if (HORA.test(e.salida) && salida <= entrada) salida = resolver(e.salida, sumarDias(dia, 1), datos.zona);
      sinEncimar(datos, ms, emp.id, entrada, salida);
      const hecho = await alta(ctx.tx, datos, "turnos", { empleo: emp.id, fecha: dia, entrada, salida, descanso_min: e.descanso_min ?? 0, estado: e.estado, tipo_dia: e.tipo_dia ?? null, propinas: e.propinas !== undefined ? centavos(e.propinas, "propinas", true) : null, bono: e.bono !== undefined ? centavos(e.bono, "bono", true) : null, moneda: emp.d.moneda, origen: "manual", nota: e.nota ?? null }, e.motivo, { huella: e.huella ? `turno|${e.huella}` : undefined });
      return respuestaDeTurno(ctx, e.area, ms, { id: hecho.recordId, version: hecho.record.version }, hecho.repeated);
    },
  }),

  defineAction({
    id: "trabajo.fichar_entrada",
    descripcion: "Ficha la entrada con un toque: abre un turno que empieza ahora (o en «instante»). Si había un turno programado de ese empleo cerca de esta hora, lo convierte en el turno trabajado en vez de abrir otro. Si ya había una entrada fichada sin salida, no escribe nada y lo dice; si es de hace más de 20 horas, pide corregirla antes.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, empleo: empleoRef, instante: instante.optional().describe("Si la entrada fue antes, su instante exacto; por omisión, ahora."), huella, motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ turno: id, version: z.number().int(), empleo: z.string(), entrada: z.string(), ya_estaba: z.boolean().describe("true si ya había una entrada fichada sin salida: no se escribió nada."), desde_programado: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pre = await ahoraDe(ctx.tx, e.area);
      const emp = empleoDe(pre.datos, e.empleo);
      // dos toques a la vez se turnan: el segundo ve lo que dejó el primero
      await bloquearEmpleo(ctx.tx, emp.id);
      const { datos, ms } = await ahoraDe(ctx.tx, e.area);
      const abierto = datos.turnos.find((t) => t.d.empleo === emp.id && t.d.estado === "Trabajado" && t.d.salida === null);
      const entrada = e.instante ?? instanteDe(ms);
      if (abierto) {
        if (ms - Date.parse(abierto.d.entrada) > VEINTE_HORAS) throw new DomainError("invalido", `la entrada del ${abierto.d.fecha} sigue sin salida: ¿olvidaste fichar? Pon su salida con «corregir_turno» y vuelve a fichar`, { turno: abierto.id });
        return { turno: abierto.id, version: abierto.version, empleo: emp.d.nombre, entrada: abierto.d.entrada, ya_estaba: true, desde_programado: false };
      }
      const programado = datos.turnos
        .filter((t) => t.d.empleo === emp.id && t.d.estado === "Programado" && Math.abs(Date.parse(t.d.entrada) - Date.parse(entrada)) <= 6 * 3_600_000)
        .sort((a, b) => Math.abs(Date.parse(a.d.entrada) - Date.parse(entrada)) - Math.abs(Date.parse(b.d.entrada) - Date.parse(entrada)))[0];
      if (programado) {
        const hecho = await cambia(ctx.tx, datos, "turnos", programado, { estado: "Trabajado", entrada, salida: null, origen: "ficha", fecha: fechaLocalDe(entrada, datos.zona) }, e.motivo);
        return { turno: programado.id, version: hecho.record.version, empleo: emp.d.nombre, entrada, ya_estaba: false, desde_programado: true };
      }
      const hecho = await alta(ctx.tx, datos, "turnos", { empleo: emp.id, fecha: fechaLocalDe(entrada, datos.zona), entrada, salida: null, descanso_min: 0, estado: "Trabajado", moneda: emp.d.moneda, origen: "ficha" }, e.motivo, { huella: e.huella ? `ficha|${e.huella}` : undefined });
      return { turno: hecho.recordId, version: hecho.record.version, empleo: emp.d.nombre, entrada, ya_estaba: hecho.repeated, desde_programado: false };
    },
  }),

  defineAction({
    id: "trabajo.fichar_salida",
    descripcion: "Ficha la salida con un toque: cierra el turno abierto (el de la entrada fichada) ahora o en «instante», y de paso anota el descanso sin pago, las propinas y el bono. Si el turno se cerró hace menos de 10 minutos, no escribe nada y lo dice. Responde las horas y lo ganado, estimados.",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: (e) => centavosOCero(e.propinas) + centavosOCero(e.bono) },
    entrada: z.strictObject({ area, empleo: empleoRef, instante: instante.optional().describe("Si la salida fue antes, su instante exacto; por omisión, ahora."), descanso_min: z.number().int().min(0).max(720).optional(), ...dinero, nota: z.string().trim().max(500).optional(), motivo, ...camposDeDinero }),
    salida: salidaDeTurno.extend({ ya_estaba: z.boolean().describe("true si el turno ya estaba cerrado hace poco: no se escribió nada."), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pre = await ahoraDe(ctx.tx, e.area);
      const emp = empleoDe(pre.datos, e.empleo);
      await bloquearEmpleo(ctx.tx, emp.id);
      const { datos, ms } = await ahoraDe(ctx.tx, e.area);
      const salida = e.instante ?? instanteDe(ms);
      const abierto = datos.turnos.find((t) => t.d.empleo === emp.id && t.d.estado === "Trabajado" && t.d.salida === null);
      if (!abierto) {
        const reciente = datos.turnos.filter((t) => t.d.empleo === emp.id && t.d.estado === "Trabajado" && t.d.salida !== null && Math.abs(ms - Date.parse(t.d.salida!)) <= 600_000).sort((a, b) => (a.d.salida! < b.d.salida! ? 1 : -1))[0];
        if (reciente) return { ...(await respuestaDeTurno(ctx, e.area, ms, reciente, false)), ya_estaba: true };
        throw new DomainError("invalido", "no hay una entrada fichada sin salida: registra el turno entero con «registrar_turno»");
      }
      if (Date.parse(salida) <= Date.parse(abierto.d.entrada)) throw new DomainError("invalido", "la salida debe ser posterior a la entrada");
      const patch: Record<string, unknown> = { salida };
      if (e.descanso_min !== undefined) patch.descanso_min = e.descanso_min;
      if (e.propinas !== undefined) patch.propinas = centavos(e.propinas, "propinas", true);
      if (e.bono !== undefined) patch.bono = centavos(e.bono, "bono", true);
      if (e.nota !== undefined) patch.nota = e.nota;
      const hecho = await cambia(ctx.tx, datos, "turnos", abierto, patch, e.motivo);
      return { ...(await respuestaDeTurno(ctx, e.area, ms, { id: abierto.id, version: hecho.record.version }, false)), ya_estaba: false };
    },
  }),

  defineAction({
    id: "trabajo.corregir_turno",
    descripcion: "Corrige un turno: su día, entrada, salida (HH:MM local o instantes UTC), descanso, propinas, bono o nota; con «estado» lo pasas de «Programado» a «Trabajado» o lo cancelas («Cancelado»: deja de contar y de encimar). Con «version» avisa de conflicto si alguien lo cambió. Es la manera de cerrar una salida olvidada.",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: (e) => centavosOCero(e.propinas) + centavosOCero(e.bono) },
    entrada: z.strictObject({
      area,
      turno: id,
      fecha: fecha.optional(),
      entrada: horaOInstante.optional(),
      salida: horaOInstante.optional(),
      descanso_min: z.number().int().min(0).max(720).optional(),
      ...dinero,
      estado: z.enum(["Programado", "Trabajado", "Cancelado"]).optional(),
      tipo_dia: z.enum(TIPOS_DE_DIA).nullable().optional().describe("Fija el tipo de día; null lo vuelve a sacar de las horas."),
      nota: z.string().trim().max(500).nullable().optional(),
      version: z.number().int().optional().describe("La versión que leíste: si ya cambió, la respuesta es «conflicto»."),
      motivo,
      ...camposDeDinero,
    }),
    salida: salidaDeTurno.extend({ prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, turno: e.registro, nota: "ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pre = await ahoraDe(ctx.tx, e.area);
      const hallado = pre.datos.turnos.find((t) => t.id === e.turno);
      if (!hallado) throw new DomainError("no_existe", "no hay un turno con ese id en esta área");
      await bloquear(ctx.tx, hallado.id);
      const { datos, ms } = await ahoraDe(ctx.tx, e.area);
      const t = datos.turnos.find((x) => x.id === e.turno)!;
      if (e.version !== undefined && e.version !== t.version) throw new DomainError("conflicto", `el turno va en la versión ${t.version} y mandaste la ${e.version}: alguien lo cambió, vuelve a leerlo`, { version: t.version });
      const dia = e.fecha ?? t.d.fecha;
      const patch: Record<string, unknown> = {};
      if (e.fecha !== undefined) patch.fecha = e.fecha;
      const entrada = e.entrada !== undefined ? resolver(e.entrada, dia, datos.zona) : t.d.entrada;
      if (e.entrada !== undefined) patch.entrada = entrada;
      if (e.entrada !== undefined && !HORA.test(e.entrada) && e.fecha === undefined) patch.fecha = fechaLocalDe(entrada, datos.zona);
      let salida = t.d.salida;
      if (e.salida !== undefined) {
        const diaDeEntrada = fechaLocalDe(entrada, datos.zona);
        salida = resolver(e.salida, diaDeEntrada, datos.zona);
        if (HORA.test(e.salida) && salida <= entrada) salida = resolver(e.salida, sumarDias(diaDeEntrada, 1), datos.zona);
        patch.salida = salida;
      }
      if (e.descanso_min !== undefined) patch.descanso_min = e.descanso_min;
      if (e.propinas !== undefined) patch.propinas = centavos(e.propinas, "propinas", true);
      if (e.bono !== undefined) patch.bono = centavos(e.bono, "bono", true);
      if (e.estado !== undefined) patch.estado = e.estado;
      if (e.tipo_dia !== undefined) patch.tipo_dia = e.tipo_dia;
      if (e.nota !== undefined) patch.nota = e.nota;
      if (!Object.keys(patch).length) throw new DomainError("invalido", "no mandaste nada que cambiar");
      if ((e.estado ?? t.d.estado) !== "Cancelado") sinEncimar(datos, ms, t.d.empleo, entrada, salida, t.id);
      const hecho = await cambia(ctx.tx, datos, "turnos", t, patch, e.motivo);
      return respuestaDeTurno(ctx, e.area, ms, { id: t.id, version: hecho.record.version }, false);
    },
  }),

  defineAction({
    id: "trabajo.registrar_cobro",
    descripcion:
      "Registra un pago recibido del empleo: lo que te depositaron o te dieron («monto») y lo que te descontaron (impuestos, cuotas: «descuentos»), que juntos son lo cobrado contra lo ganado. Sin «periodo_desde» se acomoda en el periodo más viejo que aún se debe. Responde cuánto te deben y trae, listo, lo necesario para registrarlo como ingreso en Finanzas si quieres («para_finanzas»: no se registra solo). Desde $5,000 pide confirmación de la persona. Con «huella» no se duplica.",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: (e) => centavosOCero(e.monto) },
    entrada: z.strictObject({
      area,
      empleo: empleoRef,
      monto,
      descuentos: monto.optional().describe("Lo que te descontaron del pago bruto, en pesos."),
      fecha: fecha.optional().describe("El día en que lo recibiste; por omisión, hoy."),
      periodo_desde: fecha.optional().describe("Un día del periodo de pago que cubre."),
      nota: z.string().trim().max(500).optional(),
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({
      pago: id,
      version: z.number().int(),
      repetido: z.boolean(),
      monto: z.string(),
      descuentos: z.string(),
      periodo_desde: z.string().nullable(),
      periodo_hasta: z.string().nullable(),
      cuenta: z.object({ ganado: z.string(), cobrado: z.string(), te_deben: z.string(), adelanto: z.string(), atrasado: z.string() }),
      para_finanzas: z.object({ accion: z.literal("finanzas.registrar_movimiento"), entrada: z.record(z.string(), z.unknown()) }),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, monto: "1500.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, ms, hoy } = await ahoraDe(ctx.tx, e.area);
      const emp = empleoDe(datos, e.empleo);
      const recibido = centavos(e.monto, "monto");
      const descuentos = e.descuentos !== undefined ? centavos(e.descuentos, "descuentos", true) : 0;
      const dia = e.fecha ?? hoy;
      const trabajados = datos.turnos.filter((t) => t.d.estado === "Trabajado" && t.d.empleo === emp.id);
      const pago = pagarTurnos(trabajados.map((t) => t.d), ctxDePago(datos, ms));
      const cobros = datos.pagos.filter((p) => p.d.empleo === emp.id).map((p) => p.d);
      const items = trabajados.map((t) => ({ fecha: t.d.fecha, d: pago.get(t.id)! }));
      const fijo = (pp: Periodo) => sueldoDelPeriodo(emp.d, pp, { turnos: trabajados.map((t) => t.d), ausencias: datos.ausencias.map((a) => a.d) });
      const desde = e.periodo_desde ?? periodoParaCobro(emp.d, items, cobros, hoy, fijo) ?? dia;
      const periodo = periodoDeEmpleo(emp.d, desde);
      const hecho = await alta(ctx.tx, datos, "pagos", { empleo: emp.id, fecha: dia, monto: recibido, descuentos, moneda: emp.d.moneda, periodo_desde: periodo.desde, periodo_hasta: periodo.hasta, nota: e.nota ?? null }, e.motivo, { huella: e.huella ? `cobro|${e.huella}` : undefined });
      const despues = await ahoraDe(ctx.tx, e.area, instanteDe(ms));
      const r = calcularResumen(despues.datos, ms, hoy).empleos.find((x) => x.empleo === emp.id)!;
      return {
        pago: hecho.recordId,
        version: hecho.record.version,
        repetido: hecho.repeated,
        monto: pesos(recibido),
        descuentos: pesos(descuentos),
        periodo_desde: periodo.desde,
        periodo_hasta: periodo.hasta,
        cuenta: { ganado: pesos(r.cuenta.ganado), cobrado: pesos(r.cuenta.cobrado), te_deben: pesos(r.cuenta.te_deben), adelanto: pesos(r.cuenta.adelanto), atrasado: pesos(r.cuenta.atrasado) },
        para_finanzas: paraFinanzas(hecho.recordId, emp.d.nombre, dia, recibido, periodo),
      };
    },
  }),

  defineAction({
    id: "trabajo.ingreso_para_finanzas",
    descripcion:
      "Dice cómo registrar un pago recibido como ingreso en Finanzas, sin hacerlo: devuelve la acción pública de Finanzas («finanzas.registrar_movimiento») con su entrada casi lista (clase «ingreso», monto, concepto, fecha y una huella para que repetirlo no duplique). Faltan «area» (el área de Finanzas que elija la persona), «cuenta» y «motivo». Trabajo y Finanzas no se enlazan solos: lo hace quien llama, con la confirmación de la persona.",
    permiso: "leer",
    entrada: z.strictObject({ area, pago: id }),
    salida: z.object({ accion: z.literal("finanzas.registrar_movimiento"), entrada: z.record(z.string(), z.unknown()), faltan: z.array(z.string()) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, pago: e.registro }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      const p = datos.pagos.find((x) => x.id === e.pago);
      if (!p) throw new DomainError("no_existe", "no hay un pago recibido con ese id en esta área");
      const nombre = datos.empleos.find((x) => x.id === p.d.empleo)?.d.nombre ?? "tu empleo";
      return { ...paraFinanzas(p.id, nombre, p.d.fecha, p.d.monto, p.d.periodo_desde && p.d.periodo_hasta ? { desde: p.d.periodo_desde, hasta: p.d.periodo_hasta } : null), faltan: ["area", "cuenta", "motivo"] };
    },
  }),

  defineAction({
    id: "trabajo.marcar_dias",
    descripcion:
      "Marca uno o varios días con un tipo, para que el calendario los pinte: «Vacaciones», «Descanso», «Día libre», «Permiso», «Incapacidad» u «Otro». Un rango («desde» y «hasta») o una lista de fechas suelta («dias»; las seguidas se juntan en una sola marca); de un empleo o, sin «empleo», de todos. Es la acción de «agrégame este día como vacaciones». No pisa lo trabajado: si algún día ya tiene un turno trabajado, no escribe nada y dice cuáles (con «aunque_haya_trabajados» marca igual y deja el turno como está); los turnos programados de esos días se dicen y, con «cancelar_programados», se cancelan. Con «prueba» solo dice qué marcaría. Responde un «lote»: con «deshacer_carga» se quita todo junto. Repetir lo mismo no duplica. Las vacaciones aprobadas o tomadas descuentan de los días por ley.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      empleo: z.string().trim().min(1).optional().describe("Un empleo (su nombre o su id); sin él, vale para todos."),
      tipo: z.enum(TIPOS_DE_AUSENCIA),
      desde: fecha.optional().describe("El primer día del rango."),
      hasta: fecha.optional().describe("El último día del rango; sin él, solo «desde»."),
      dias: z.array(fecha).min(1).max(62).optional().describe("Fechas sueltas, en vez de un rango."),
      estado: z.enum(ESTADOS_DE_AUSENCIA).default("Aprobada"),
      goce: z.boolean().optional().describe("Con goce de sueldo."),
      notas: z.string().trim().max(500).optional(),
      aunque_haya_trabajados: z.boolean().default(false).describe("true: marcar también los días que ya tienen un turno trabajado (el turno no se toca)."),
      cancelar_programados: z.boolean().default(false).describe("true: cancelar los turnos programados de esos días."),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({
      lote: id.describe("Con él, «deshacer_carga» quita todo lo que marcó."),
      marcas: z.array(z.object({ ausencia: id.nullable(), desde: z.string(), hasta: z.string(), dias: z.number().int(), repetido: z.boolean() })),
      dias_marcados: z.number().int(),
      con_turnos_trabajados: z.array(z.object({ fecha: z.string(), turno: id })).describe("Los días marcados que ya tenían un turno trabajado (solo con «aunque_haya_trabajados»)."),
      programados: z.array(z.object({ fecha: z.string(), turno: id, cancelado: z.boolean() })),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tipo: "Vacaciones" as const, desde: "2027-01-04", hasta: "2027-01-08", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      if ((e.dias === undefined) === (e.desde === undefined)) throw new DomainError("invalido", "manda un rango («desde», y «hasta» si son varios días) o una lista de «dias», una de las dos");
      const { datos } = await ahoraDe(ctx.tx, e.area);
      const emp = e.empleo ? empleoDe(datos, e.empleo) : null;
      const sueltos = e.dias ? [...new Set(e.dias)].sort() : [];
      // las fechas seguidas se juntan en una sola marca
      const rangos: { desde: string; hasta: string }[] = [];
      if (e.desde !== undefined) rangos.push({ desde: e.desde, hasta: e.hasta ?? e.desde });
      else for (const f of sueltos) (rangos.at(-1) && sumarDias(rangos.at(-1)!.hasta, 1) === f ? (rangos.at(-1)!.hasta = f) : rangos.push({ desde: f, hasta: f }));
      for (const r of rangos) {
        if (r.hasta < r.desde) throw new DomainError("invalido", "«hasta» no puede ser antes que «desde»");
        if (diasEntre(r.hasta, r.desde) >= 366) throw new DomainError("invalido", "un rango abarca a lo más 366 días");
      }
      const dentro = (f: string) => rangos.some((r) => r.desde <= f && f <= r.hasta);
      const delEmpleo = (t: { d: { empleo: string } }) => !emp || t.d.empleo === emp.id;
      const trabajados = datos.turnos.filter((t) => t.d.estado === "Trabajado" && !t.d.supuesto && delEmpleo(t) && dentro(t.d.fecha));
      if (trabajados.length && !e.aunque_haya_trabajados) {
        const dias = [...new Set(trabajados.map((t) => t.d.fecha))].sort();
        throw new DomainError("invalido", `hay turnos trabajados el ${dias.slice(0, 5).join(", ")}${dias.length > 5 ? ` y ${dias.length - 5} más` : ""}: no se pisan. Quita esos días, o manda «aunque_haya_trabajados»: true para marcarlos sin tocar el turno`, { fechas: dias });
      }
      const programados = datos.turnos.filter((t) => t.d.estado === "Programado" && delEmpleo(t) && dentro(t.d.fecha));
      const lote = randomUUID();
      const marcas: { ausencia: string | null; desde: string; hasta: string; dias: number; repetido: boolean }[] = [];
      let marcados = 0;
      for (const r of rangos) {
        const dias = diasEntre(r.hasta, r.desde) + 1;
        const hecho = await alta(ctx.tx, datos, "ausencias", { empleo: emp?.id ?? null, tipo: e.tipo, desde: r.desde, hasta: r.hasta, dias: null, goce: e.goce ?? null, estado: e.estado, notas: e.notas ?? null }, e.motivo, { huella: `marca|${emp?.id ?? "todos"}|${e.tipo}|${r.desde}|${r.hasta}`, lote });
        marcas.push({ ausencia: hecho.recordId, desde: r.desde, hasta: r.hasta, dias, repetido: hecho.repeated });
        if (!hecho.repeated) marcados += dias;
      }
      const cancelados: Record<string, boolean> = {};
      if (e.cancelar_programados) {
        for (const t of programados) {
          await cambia(ctx.tx, datos, "turnos", t, { estado: "Cancelado" }, e.motivo, lote);
          cancelados[t.id] = true;
        }
      }
      return {
        lote,
        marcas,
        dias_marcados: marcados,
        con_turnos_trabajados: trabajados.map((t) => ({ fecha: t.d.fecha, turno: t.id })),
        programados: programados.map((t) => ({ fecha: t.d.fecha, turno: t.id, cancelado: cancelados[t.id] === true })),
      };
    },
  }),

  defineAction({
    id: "trabajo.registrar_festivo",
    descripcion: "Anota un día festivo o de descanso (de un empleo o de todos): una regla de «Recargo por día festivo» lo cobra y el próximo turno por horario lo salta. «tipo» «Obligatorio por ley» para un festivo de ley; sin él (o con «De la empresa») lo da la empresa. «medio_dia» lo cuenta solo desde las 12:00.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, empleo: z.string().trim().min(1).optional().describe("Un empleo; sin él, vale para todos."), fecha, nombre: z.string().trim().min(1).max(100), tipo: z.enum(TIPOS_DE_FESTIVO).optional(), medio_dia: z.boolean().optional(), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ festivo: id, version: z.number().int(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, fecha: "2027-02-01", nombre: "Día de la Constitución", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      const emp = e.empleo ? empleoDe(datos, e.empleo) : null;
      const hecho = await alta(ctx.tx, datos, "festivos", { empleo: emp?.id ?? null, fecha: e.fecha, nombre: e.nombre, tipo: e.tipo ?? "De la empresa", medio_dia: e.medio_dia ?? false }, e.motivo);
      return { festivo: hecho.recordId, version: hecho.record.version };
    },
  }),
];

/** Lo que Finanzas necesita para recibir el pago como un ingreso; la huella hace que repetirlo no lo duplique. */
function paraFinanzas(pago: string, empleo: string, fechaDelPago: string, recibido: number, periodo: { desde: string; hasta: string } | null) {
  return { accion: "finanzas.registrar_movimiento" as const, entrada: { clase: "ingreso", monto: pesos(recibido), concepto: `Pago de ${empleo}${periodo ? ` (${periodo.desde} al ${periodo.hasta})` : ""}`, fecha: fechaDelPago, huella: `trabajo|pago|${pago}`, origen: "manual" } };
}
