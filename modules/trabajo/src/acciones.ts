import { type Summaries, type Source, bloquesDelPedido, validateDashboard, comprobarRespuesta, computeBlock, coleccionesDelTablero, mismoTablero, pedidoDeCalendario, presupuestoDeLectura, ventanaDelPedido } from "@nodo/blocks";
import { DomainError, type Schema } from "@nodo/core";
import { cargarTableros, createArea, createCollection, createDashboard, puestoPorElModulo, updateCollection, updateDashboard } from "@nodo/db";
import { type ActionDef, automatico, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { DIAS, pagarTurnos, sumarDias, tarifaEn } from "./calculos.ts";
import { alta, area, bloquear, cambia, centavos, delArea, dia, empleoRef, fecha, hora, id, instante, motivo, pesos, texto } from "./comun.ts";
import { MONEDAS, PARTES, PERIODOS, TIPOS_DE_REGLA } from "./esquema.ts";
import { ahoraDe, coleccionesDe, empleoDe, registroDe } from "./leer.ts";
import { base, sembrar, sembrarCatalogo } from "./base.ts";
import { accionesDeFondo } from "./fondo-acciones.ts";
import { accionesDeNomina } from "./nomina-acciones.ts";
import { horasYPagoDeFabrica, hoySinHoras, tableroDeNomina, tablerosTrabajo } from "./tableros.ts";
import { calcularResumen, enPesos, paraBloques } from "./resumen.ts";
import { accionesDeToca } from "./toca-acciones.ts";
import { accionesDeTraer } from "./traer-acciones.ts";
import { accionesDeTurnos } from "./turnos-acciones.ts";
import { accionesDeTareas } from "./tareas-acciones.ts";

// Las acciones generales de Trabajo: crear el área, ver el resumen y los tableros, revisar, y definir lo que cambia poco
// (empleos, tarifas, reglas de horas extra y horarios). Cada una escribe por la puerta de siempre (applyChange): motivo,
// versión, autoría y libro. Los montos llegan y salen en pesos; adentro todo es centavos enteros.

export { base };

const partes = z.enum(["turnos", "tareas", "nomina"]);
const sinTurnos = () => new DomainError("invalido", "la nómina cuelga de los empleos: activa primero la parte de turnos");
const dineroOpcional = (v: string | number | null | undefined, que: string) => (v === undefined || v === null ? v : centavos(v, que, true));
const soloDefinidos = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const instanteOpcional = instante.optional().describe("Ver las cuentas como si ahora fuera este instante (UTC). Sin él, el reloj.");

const CAMPOS_DE_RESUMEN = ["totales", "empleos", "en_curso", "proximo", "turno_de_ahora", "turnos_de_hoy", "turnos_recientes", "festivos_proximos", "tareas"] as const;

export const acciones: ActionDef[] = [
  defineAction({
    id: "trabajo.crear_trabajo",
    descripcion: "Crea un área de Trabajo en un espacio. «partes» dice qué se activa: «turnos» (empleos, tarifas por hora, horas extra y recargos, turnos, cobros, vacaciones), «tareas» (proyectos y tareas) y «nomina» (recibos de nómina con sus percepciones, deducciones y otros pagos; necesita «turnos»); por omisión solo turnos, y cada parte se puede activar después con «activar_parte». Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Trabajo"), partes: z.array(partes).min(1).max(3).default(["turnos"]), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Trabajo", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      if (e.partes.includes("nomina") && !e.partes.includes("turnos")) throw sinTurnos();
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      return { area: nueva.id, ...(await sembrar(tx, nueva.id, [...new Set(e.partes)], e.motivo)) };
    },
  }),

  defineAction({
    id: "trabajo.activar_parte",
    descripcion: "Activa en un área de Trabajo la parte que le falta, «turnos», «tareas» o «nomina» (los recibos de nómina; necesita «turnos»): añade sus colecciones y su tablero sin tocar lo que ya hay. Si la parte ya estaba, no hace nada. Con «prueba» solo ensaya.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, parte: partes, motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ ya_activa: z.boolean(), colecciones: z.record(z.string(), id), tableros: z.array(id), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, parte: "tareas" as const, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const { partes: tiene } = await coleccionesDe(tx, e.area);
      if (tiene[e.parte]) return { ya_activa: true, colecciones: {}, tableros: [] };
      if (e.parte === "nomina" && !tiene.turnos) throw sinTurnos();
      return { ya_activa: false, ...(await sembrar(tx, e.area, [e.parte], e.motivo)) };
    },
  }),

  defineAction({
    id: "trabajo.resumen_trabajo",
    descripcion:
      "Lo que la página muestra, ya calculado: por empleo, las horas y lo ganado de la semana y del periodo de pago (con propinas aparte), lo proyectado con los turnos programados, el promedio por hora real, lo cobrado contra lo ganado, lo que te deben y lo atrasado, el pago esperado, los periodos recientes, las vacaciones por ley, el estimado bruto de aguinaldo y prima vacacional («aguinaldo_y_vacaciones») y el próximo turno. Todo lo de nómina es «estimado». Con «campos», solo esas partes.",
    permiso: "leer",
    entrada: z.strictObject({ area, campos: z.array(z.enum(CAMPOS_DE_RESUMEN)).optional().describe("Solo estas partes: cuesta menos."), ahora: instanteOpcional }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, ms, hoy } = await ahoraDe(ctx.tx, e.area, e.ahora);
      const r = calcularResumen(datos, ms, hoy) as unknown as Record<string, unknown>;
      // los tableros de horas de fábrica que la web esconde mientras no haya horas que contar
      if (r.sin_horas) {
        const { rows } = await ctx.tx.query("select id, definition from dashboards where area_id = $1 and name = 'Horas y pago'", [e.area]);
        r.tableros_sin_horas = rows.filter((t) => horasYPagoDeFabrica(t.definition)).map((t) => t.id);
      }
      const pedido = e.campos ? Object.fromEntries([["hoy", r.hoy], ["partes", r.partes], ["sin_horas", r.sin_horas], ["tableros_sin_horas", r.tableros_sin_horas], ["estimado", r.estimado], ["moneda_principal", r.moneda_principal], ...e.campos.map((k) => [k, r[k]])]) : r;
      return enPesos(pedido) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "trabajo.validar_trabajo",
    descripcion: "Revisa Trabajo y avisa de lo raro: turnos sin tarifa, un turno abierto desde hace muchas horas, un empleo sin periodo de pago, turnos en vacaciones aprobadas, cobros de más. No cambia nada.",
    permiso: "leer",
    entrada: z.strictObject({ area, ahora: instanteOpcional }),
    salida: z.object({ errores: z.array(z.object({ mensaje: z.string(), registro: id.optional() })), avisos: z.array(z.object({ mensaje: z.string(), registro: id.optional() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, ms, hoy } = await ahoraDe(ctx.tx, e.area, e.ahora);
      const errores: { mensaje: string; registro?: string }[] = [];
      const avisos: { mensaje: string; registro?: string }[] = [];
      const nombre = (emp: string) => datos.empleos.find((x) => x.id === emp)?.d.nombre ?? "un empleo archivado";
      for (const t of datos.turnos) {
        if (!datos.empleos.some((x) => x.id === t.d.empleo)) errores.push({ mensaje: "un turno es de un empleo que ya no está", registro: t.id });
        if (t.d.estado === "Trabajado" && t.d.salida === null && ms - Date.parse(t.d.entrada) > 16 * 3_600_000) avisos.push({ mensaje: `el turno de ${nombre(t.d.empleo)} del ${t.d.fecha} sigue abierto: ¿olvidaste fichar la salida? Corrígelo con «corregir_turno»`, registro: t.id });
        if (t.d.estado === "Trabajado" && datos.ausencias.some((a) => a.d.tipo === "Vacaciones" && a.d.estado === "Aprobada" && (a.d.empleo === null || a.d.empleo === t.d.empleo) && a.d.desde <= t.d.fecha && t.d.fecha <= a.d.hasta)) avisos.push({ mensaje: `hay un turno de ${nombre(t.d.empleo)} el ${t.d.fecha}, dentro de unas vacaciones aprobadas`, registro: t.id });
      }
      const pago = pagarTurnos(datos.turnos.filter((t) => t.d.estado === "Trabajado").map((t) => t.d), { zona: datos.zona, ahora: ms, tarifas: datos.tarifas.map((x) => x.d), reglas: datos.reglas.map((x) => x.d), festivos: datos.festivos.map((x) => x.d), empleos: datos.empleos.map((x) => x.d) });
      const sin = new Map<string, number>();
      for (const t of datos.turnos) if (pago.get(t.id)?.sin_tarifa) sin.set(t.d.empleo, (sin.get(t.d.empleo) ?? 0) + 1);
      for (const [emp, n] of sin) avisos.push({ mensaje: `${n} ${n === 1 ? "turno" : "turnos"} de ${nombre(emp)} no tienen tarifa vigente ese día: sus horas cuentan pero no su dinero («definir_tarifa»)` });
      for (const emp of datos.empleos) {
        if (!emp.d.periodo) avisos.push({ mensaje: `«${emp.d.nombre}» no dice cada cuánto te pagan: los periodos se cuentan por semana`, registro: emp.id });
        if (!emp.d.sueldo_periodo && tarifaEn(datos.tarifas.map((x) => x.d), emp.id, hoy) === null && !emp.d.hasta) avisos.push({ mensaje: `«${emp.d.nombre}» no tiene una tarifa vigente hoy`, registro: emp.id });
      }
      const r = calcularResumen(datos, ms, hoy);
      for (const emp of r.empleos) if (emp.cuenta.adelanto > 0) avisos.push({ mensaje: `en «${emp.nombre}» has cobrado más de lo que llevas ganado (un adelanto)`, registro: emp.empleo });
      return { errores, avisos };
    },
  }),

  defineAction({
    id: "trabajo.ver_tablero_trabajo",
    descripcion: "Un tablero de Trabajo con lo que pinta cada bloque, calculado en el momento (incluye los bloques que leen el resumen y, en un área compartida, quién añadió cada cosa).",
    permiso: "leer",
    entrada: z.strictObject({ tablero: id, ahora: instanteOpcional, calendario: pedidoDeCalendario.optional() }),
    salida: z.object({ tablero: id, nombre: z.string(), version: z.number().int(), definicion: z.record(z.string(), z.unknown()), datos: z.record(z.string(), z.looseObject({ estado: z.string() })) }),
    area: async ({ tx }, e) => (await tx.query("select area_id from dashboards where id = $1", [e.tablero])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ tablero: e.tablero }),
    async ejecutar(ctx, e) {
      const { tx } = ctx;
      const t = (await tx.query("select id, area_id, name, version, definition from dashboards where id = $1", [e.tablero])).rows[0];
      const ms = e.ahora ? Date.parse(e.ahora) : Date.now();
      let hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" }).format(new Date(ms));
      // un área de Trabajo que aún no es del módulo se pinta con sus colecciones; los bloques de resumen salen como error
      let resumenes: Summaries | undefined;
      let definicion = t.definition as { bloques: { tipo: string; opciones: Record<string, unknown> }[] };
      let base = definicion;
      try {
        const { datos, hoy: local } = await ahoraDe(tx, t.area_id, e.ahora);
        hoy = local;
        // con sueldo fijo y sin turnos, el «Hoy» de fábrica no habla de horas
        const calculado = calcularResumen(datos, ms, hoy);
        const sin = calculado.sin_horas && t.name === "Hoy" ? hoySinHoras(t.definition) : null;
        if (sin) base = definicion = sin as never;
        // el calendario atenúa los días que la persona no trabaja según su horario vigente, no un fin de semana fijo
        const laborables = new Set(datos.horarios.filter((h) => (!h.d.desde || h.d.desde <= hoy) && (!h.d.hasta || h.d.hasta >= hoy)).flatMap((h) => h.d.dias));
        if (laborables.size > 0) {
          const dias_de_descanso = DIAS.filter((_, i) => !laborables.has(i));
          definicion = { ...definicion, bloques: definicion.bloques.map((b) => (b.tipo === "calendario" ? { ...b, opciones: { ...b.opciones, dias_de_descanso } } : b)) };
        }
        resumenes = paraBloques(calculado, datos, ms);
      } catch (error) {
        if (!(error instanceof DomainError && error.code === "invalido")) throw error;
      }
      const bloques = bloquesDelPedido((base as unknown as { bloques: { id: string; tipo: string; opciones: Record<string, any> }[] }).bloques, e.calendario);
      const pedidas = coleccionesDelTablero(bloques as never);
      const lectura = presupuestoDeLectura();
      const compartida = bloques.length > 0 && (await tx.query("select app.area_shared($1) as s", [t.area_id])).rows[0].s;
      const { rows: cols } = await tx.query("select id, schema from collections where id = any($1::uuid[]) and not archived", [pedidas]);
      const fuentes = new Map<string, Source>();
      for (const c of cols) {
        const pedidos = lectura.siguiente();
        const { rows } = await tx.query("select r.id, r.version, r.data, r.created_at, p.name as autor from records r left join profiles p on p.user_id = r.created_by where r.collection_id = $1 and not r.archived order by r.id desc limit $2", [c.id, pedidos]);
        lectura.leidos(rows.length, pedidos);
        // el texto de lo apuntado por cada campo «relacion» (su primer campo)
        const etiquetas: Record<string, string> = {};
        const ids = new Set<string>();
        for (const [k, def] of Object.entries((c.schema as Schema).campos)) if (def.tipo === "relacion") for (const r of rows) if (typeof r.data[k] === "string") ids.add(r.data[k]);
        if (ids.size) {
          const { rows: apuntados } = await tx.query("select r.id, r.data, c.schema from records r join collections c on c.id = r.collection_id where r.id = any($1::uuid[])", [[...ids]]);
          for (const p of apuntados) {
            const primero = ((p.schema as Schema).orden ?? Object.keys((p.schema as Schema).campos))[0]!;
            etiquetas[p.id] = String(p.data[primero] ?? "");
          }
        }
        fuentes.set(c.id, { esquema: c.schema, etiquetas, registros: rows.map((x) => ({ id: x.id, version: x.version, datos: x.data, creado: x.created_at.toISOString(), ...(compartida && x.autor ? { autor: x.autor as string } : {}) })) });
      }
      const datosDeBloques = Object.fromEntries(bloques.map((b) => [b.id, computeBlock(b as never, (c) => fuentes.get(c), hoy, resumenes, ventanaDelPedido(e.calendario, b.id))]));
      comprobarRespuesta(datosDeBloques);
      return { tablero: t.id, nombre: t.name, version: t.version, definicion, datos: datosDeBloques } as never;
    },
  }),

  // ---------- lo que cambia poco ----------

  defineAction({
    id: "trabajo.definir_empleo",
    descripcion: "Crea un empleo (o lugar de trabajo) o cambia uno: su moneda, cada cuánto te pagan («periodo_pago»; el catorcenal necesita «ancla_pago», un día en que empieza un periodo), cuántos días pasan entre el cierre del periodo y el pago, la fecha de ingreso (de ahí salen las vacaciones por ley), «aguinaldo_dias» y «prima_vacacional» si te dan más que la ley (15 días y 25 %) y, si dejaste de ir, «hasta». Sin «empleo» crea uno nuevo (pide «nombre»). La moneda no cambia cuando ya hay turnos o tarifas.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      empleo: texto.optional().describe("El empleo que cambias (su nombre o su id). Sin él se crea uno nuevo."),
      nombre: texto.optional(),
      lugar: z.string().trim().max(200).nullable().optional(),
      moneda: z.enum(MONEDAS).optional().describe("Por omisión, MXN al crear."),
      periodo_pago: z.enum(PERIODOS).nullable().optional(),
      ancla_pago: fecha.nullable().optional(),
      dias_para_pago: z.number().int().min(0).max(45).nullable().optional(),
      ingreso: fecha.nullable().optional(),
      vacaciones_dias: z.number().int().min(0).max(60).nullable().optional().describe("Solo si tu empleo da otras vacaciones que las de la ley."),
      aguinaldo_dias: z.number().int().min(0).max(120).nullable().optional().describe("Aguinaldo: días de salario al año si te dan más de los 15 de la ley; sin él se usan 15."),
      prima_vacacional: z.number().min(0).max(100).nullable().optional().describe("Prima vacacional: porcentaje del salario de las vacaciones si te dan más del 25 % de la ley; sin él se usa 25."),
      hasta: fecha.nullable().optional(),
      jornada_horas: z.number().min(1).max(24).nullable().optional().describe("Horas netas de un día completo en el calendario; por omisión 7.5 (7 h 30 min)."),
      medio_dia_horas: z.number().min(0.5).max(12).nullable().optional().describe("Hasta cuántas horas netas cuenta como medio día; por omisión 4."),
      sueldo_periodo: z.union([z.string(), z.number()]).nullable().optional().describe("Sueldo bruto por cada periodo de pago, en pesos (p. ej. 3500 en pago semanal: 7 días × sueldo diario); null lo quita. Con él, lo estimado del periodo es el sueldo y no las horas."),
      bono_por_dia: z.union([z.string(), z.number()]).nullable().optional().describe("Bono en pesos por cada día trabajado del periodo (p. ej. vales por día presencial); null lo quita."),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ empleo: id, version: z.number().int(), nombre: z.string(), creado: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Restaurante", moneda: "MXN" as const, periodo_pago: "Semanal" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      const campos = soloDefinidos({ nombre: e.nombre, lugar: e.lugar, moneda: e.moneda, periodo_pago: e.periodo_pago, ancla_pago: e.ancla_pago, dias_para_pago: e.dias_para_pago, ingreso: e.ingreso, vacaciones_dias: e.vacaciones_dias, aguinaldo_dias: e.aguinaldo_dias, prima_vacacional: e.prima_vacacional, hasta: e.hasta, jornada_horas: e.jornada_horas, medio_dia_horas: e.medio_dia_horas, sueldo_periodo: dineroOpcional(e.sueldo_periodo, "sueldo_periodo"), bono_por_dia: dineroOpcional(e.bono_por_dia, "bono_por_dia") });
      if (e.empleo === undefined) {
        if (!e.nombre) throw new DomainError("invalido", "para crear un empleo manda «nombre»");
        const hecho = await alta(ctx.tx, datos, "empleos", { moneda: "MXN", ...campos }, e.motivo);
        return { empleo: hecho.recordId, version: hecho.record.version, nombre: e.nombre, creado: true };
      }
      if (!Object.keys(campos).length) throw new DomainError("invalido", "no mandaste nada que cambiar");
      const emp = registroDe(datos.empleos, e.empleo, (d) => d.nombre, "un empleo");
      await bloquear(ctx.tx, emp.id);
      const fresco = (await ahoraDe(ctx.tx, e.area)).datos.empleos.find((x) => x.id === emp.id)!;
      const hecho = await cambia(ctx.tx, datos, "empleos", fresco, campos, e.motivo);
      return { empleo: emp.id, version: hecho.record.version, nombre: String((hecho.record.data as Record<string, unknown>).nombre), creado: false };
    },
  }),

  defineAction({
    id: "trabajo.definir_tarifa",
    descripcion:
      "Fija lo que se paga por hora desde una fecha (por omisión, hoy; la primera tarifa de un empleo rige de siempre): si había una tarifa vigente sin fin, la cierra el día anterior, así siempre hay una sola tarifa vigente por fecha. Lo ganado de los turnos se calcula con la tarifa que regía cada día. Cambia lo que se calcula que te deben, así que pide confirmación de la persona.",
    permiso: "datos",
    prueba: true,
    confirmar: { umbral: 1, monto: (e) => (e.por_hora === undefined ? 0 : 1), mensaje: () => "cambiar la tarifa por hora cambia lo que se calcula que ganas" },
    entrada: z.strictObject({ area, empleo: empleoRef, por_hora: z.union([z.string(), z.number()]).describe("Pesos por hora: 125.50."), desde: fecha.optional().describe("Desde cuándo rige; por omisión, hoy."), hasta: fecha.optional(), nota: z.string().trim().max(200).optional(), motivo, ...camposDeDinero }),
    salida: z.object({ tarifa: id, version: z.number().int(), cerro: id.nullable().describe("La tarifa anterior que se cerró."), desde: z.string(), por_hora: z.string(), lote: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, por_hora: "125.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahoraDe(ctx.tx, e.area);
      const emp = empleoDe(datos, e.empleo);
      const propias = datos.tarifas.filter((t) => t.d.empleo === emp.id);
      // la primera tarifa de un empleo rige de siempre: así lo que ya trabajaste también se calcula
      const desde = e.desde ?? (propias.length ? hoy : "2000-01-01");
      const lote = randomUUID();
      const posterior = propias.find((t) => t.d.desde >= desde);
      if (posterior) throw new DomainError("invalido", `ya hay una tarifa que empieza el ${posterior.d.desde}: cámbiala o fija la nueva desde después`);
      const abierta = propias.find((t) => t.d.hasta === null || t.d.hasta >= desde);
      if (abierta && abierta.d.hasta !== null) throw new DomainError("invalido", `la tarifa del ${abierta.d.desde} al ${abierta.d.hasta} cubre el ${desde}: elige una fecha después de ella`);
      let cerro: string | null = null;
      if (abierta) {
        await cambia(ctx.tx, datos, "tarifas", abierta, { hasta: sumarDias(desde, -1) }, e.motivo, lote);
        cerro = abierta.id;
      }
      const centavosPorHora = centavos(e.por_hora, "por_hora");
      const hecho = await alta(ctx.tx, datos, "tarifas", { empleo: emp.id, desde, hasta: e.hasta ?? null, por_hora: centavosPorHora, moneda: emp.d.moneda, nota: e.nota ?? null }, e.motivo, { lote });
      return { tarifa: hecho.recordId, version: hecho.record.version, cerro, desde, por_hora: pesos(centavosPorHora), lote };
    },
  }),

  defineAction({
    id: "trabajo.definir_regla_de_horas",
    descripcion:
      "Crea o cambia una regla de horas extra o de recargo de un empleo. «Horas extra de la semana» y «Horas extra del día» son tramos: desde qué hora cuenta, hasta cuál (sin tope si falta) y a cuántas veces la tarifa se paga («multiplicador»: 2 es doble); los tramos de un mismo tipo no se pisan. Los recargos suman un por ciento sobre la tarifa de las horas que tocan: «Recargo por día de la semana» (con «dias»), «Recargo por día festivo» y «Recargo nocturno» (de «desde_hora» a «hasta_hora»). Ejemplo de la ley mexicana (estimado): de la hora 48 a la 57 de la semana al doble y de la 57 en adelante al triple.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      empleo: empleoRef,
      regla: id.optional().describe("La regla que cambias. Sin ella se crea una."),
      nombre: texto.optional(),
      tipo: z.enum(Object.keys(TIPOS_DE_REGLA) as [string, ...string[]]).optional(),
      desde_horas: z.number().min(0).max(168).nullable().optional(),
      hasta_horas: z.number().min(0).max(168).nullable().optional(),
      multiplicador: z.number().min(1).max(10).nullable().optional(),
      recargo: z.number().min(0).max(300).nullable().optional().describe("Por ciento: 25 es un cuarto más."),
      dias: z.array(dia).min(1).max(7).nullable().optional(),
      desde_hora: hora.nullable().optional(),
      hasta_hora: hora.nullable().optional(),
      vigente_desde: fecha.nullable().optional(),
      vigente_hasta: fecha.nullable().optional(),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ regla: id, version: z.number().int(), creada: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Doble", tipo: "Horas extra de la semana", desde_horas: 48, hasta_horas: 57, multiplicador: 2, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      const campos = soloDefinidos({ nombre: e.nombre, tipo: e.tipo, desde_horas: e.desde_horas, hasta_horas: e.hasta_horas, multiplicador: e.multiplicador, recargo: e.recargo, dias: e.dias, desde_hora: e.desde_hora, hasta_hora: e.hasta_hora, vigente_desde: e.vigente_desde, vigente_hasta: e.vigente_hasta });
      if (e.regla === undefined) {
        if (!e.nombre || !e.tipo) throw new DomainError("invalido", "para crear una regla manda «nombre» y «tipo»");
        const hecho = await alta(ctx.tx, datos, "reglas", { empleo: empleoDe(datos, e.empleo).id, ...campos }, e.motivo);
        return { regla: hecho.recordId, version: hecho.record.version, creada: true };
      }
      const r = datos.reglas.find((x) => x.id === e.regla);
      if (!r) throw new DomainError("no_existe", "no hay una regla con ese id en esta área");
      if (!Object.keys(campos).length) throw new DomainError("invalido", "no mandaste nada que cambiar");
      await bloquear(ctx.tx, r.id);
      const hecho = await cambia(ctx.tx, datos, "reglas", (await ahoraDe(ctx.tx, e.area)).datos.reglas.find((x) => x.id === r.id)!, campos, e.motivo);
      return { regla: r.id, version: hecho.record.version, creada: false };
    },
  }),

  defineAction({
    id: "trabajo.definir_horario",
    descripcion: "Crea o cambia un horario de un empleo: los días, la entrada y la salida (si la salida es menor que la entrada, termina al día siguiente), el descanso sin pago y desde cuándo y hasta cuándo lo tienes. Con él «resumen_trabajo» dice cuál es tu próximo turno aunque no lo hayas programado (salta los festivos y las vacaciones aprobadas).",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      empleo: empleoRef,
      horario: id.optional().describe("El horario que cambias. Sin él se crea uno."),
      nombre: texto.optional(),
      dias: z.array(dia).min(1).max(7).optional(),
      entrada: hora.optional(),
      salida: hora.optional(),
      descanso_min: z.number().int().min(0).max(720).nullable().optional(),
      desde: fecha.nullable().optional(),
      hasta: fecha.nullable().optional(),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ horario: id, version: z.number().int(), creado: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Matutino", dias: ["lunes" as const, "martes" as const], entrada: "08:00", salida: "16:00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      const campos = soloDefinidos({ nombre: e.nombre, dias: e.dias, entrada: e.entrada, salida: e.salida, descanso_min: e.descanso_min, desde: e.desde, hasta: e.hasta });
      if (e.horario === undefined) {
        if (!e.nombre || !e.dias || !e.entrada || !e.salida) throw new DomainError("invalido", "para crear un horario manda «nombre», «dias», «entrada» y «salida»");
        const hecho = await alta(ctx.tx, datos, "horarios", { empleo: empleoDe(datos, e.empleo).id, ...campos }, e.motivo);
        return { horario: hecho.recordId, version: hecho.record.version, creado: true };
      }
      const h = datos.horarios.find((x) => x.id === e.horario);
      if (!h) throw new DomainError("no_existe", "no hay un horario con ese id en esta área");
      if (!Object.keys(campos).length) throw new DomainError("invalido", "no mandaste nada que cambiar");
      await bloquear(ctx.tx, h.id);
      const hecho = await cambia(ctx.tx, datos, "horarios", (await ahoraDe(ctx.tx, e.area)).datos.horarios.find((x) => x.id === h.id)!, campos, e.motivo);
      return { horario: h.id, version: hecho.record.version, creado: false };
    },
  }),

  defineAction({
    id: "trabajo.actualizar_trabajo",
    descripcion:
      "Pone al día un área de Trabajo hecha con una versión anterior: en cada parte que ya tiene añade las colecciones y los campos que le faltan y, si tiene la parte de nómina, trae el tablero «Nómina» con el fondo de ahorro: si ya era el de ahora no hace nada, si era el de antes y nadie lo editó lo reemplaza, y si lo editaron deja el suyo y lo dice. No activa partes (eso es «activar_parte»), no borra datos y repetirla no hace nada. Solo quien administra el área.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area, motivo, automatico }),
    salida: z.object({
      creadas: z.array(z.string()),
      campos_anadidos: z.record(z.string(), z.array(z.string())),
      tableros_cambiados: z.array(z.string()).describe("Los tableros que se añadieron."),
      tableros_editados: z.array(z.string()).describe("Tableros «Nómina» que alguien editó: se dejan como están."),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query("select id, key, version, schema from collections where area_id = $1 and owner_module = $2 and not archived", [e.area, base.id]);
      if (rows.length === 0) throw new DomainError("invalido", "esa área no es de Trabajo");
      const creadas: string[] = [];
      const campos_anadidos: Record<string, string[]> = {};
      const ids: Record<string, string> = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
      for (const defs of Object.values(PARTES)) {
        // una parte cuenta como activa si tiene alguna de sus colecciones
        if (!Object.keys(defs).some((k) => ids[k])) continue;
        for (const [clave, def] of Object.entries(defs)) {
          const hay = rows.find((r) => r.key === clave);
          if (!hay) {
            ids[clave] = (await createCollection(tx, { areaId: e.area, key: clave, name: def.nombre, schema: { campos: def.campos, orden: Object.keys(def.campos) }, reason: e.motivo, ownerModule: base.id, moduleWritesOnly: def.soloModulo === true })).id;
            if (clave === "tipos_de_concepto") await sembrarCatalogo(tx, ids[clave], e.motivo);
            creadas.push(clave);
            continue;
          }
          const actuales = (hay.schema as Schema).campos;
          const faltan = Object.keys(def.campos).filter((k) => !(k in actuales));
          if (faltan.length === 0) continue;
          const orden = (hay.schema as Schema).orden ?? Object.keys(actuales);
          await updateCollection(tx, { collectionId: hay.id, version: hay.version, reason: e.motivo, schema: { campos: { ...actuales, ...Object.fromEntries(faltan.map((k) => [k, def.campos[k]])) }, orden: [...orden, ...faltan] } });
          campos_anadidos[clave] = faltan;
        }
      }
      const tableros_cambiados: string[] = [];
      const tableros_editados: string[] = [];
      if (Object.keys(PARTES.nomina).every((k) => ids[k])) {
        const nuevo = tablerosTrabajo(ids, { turnos: false, tareas: false, nomina: true })[0]!;
        const { filas, historia } = await cargarTableros(tx, e.area, e.automatico);
        const tableros = filas.filter((t) => t.visible);
        const marca = (d: { bloques?: { id: string }[] }) => (d.bloques ?? []).some((b) => b.id === "neto-ultimo");
        const alDia = tableros.some((t) => mismoTablero(t.definition, nuevo.definicion));
        // el de antes del fondo de ahorro, o el que dejó esta misma puesta al día, sin editar, se reemplaza por el de ahora
        const sinTocar = alDia ? undefined : tableros.find((t) => t.name === nuevo.nombre && (mismoTablero(t.definition, tableroDeNomina(false)) || puestoPorElModulo(t)));
        if (sinTocar) {
          await updateDashboard(tx, { dashboardId: sinTocar.id, version: sinTocar.version, reason: e.motivo, definition: validateDashboard(nuevo.definicion), deFabrica: true });
          tableros_cambiados.push(nuevo.nombre);
        } else if (!alDia && tableros.some((t) => marca(t.definition as never))) tableros_editados.push(nuevo.nombre);
        else if (!alDia) {
          const hayNombre = tableros.some((t) => t.name === nuevo.nombre);
          // automática: lo editado no se copia y lo archivado o renombrado no vuelve (por su bloque, su nombre o el libro)
          const respetado = e.automatico && (hayNombre || filas.some((t) => !t.visible && (t.name === nuevo.nombre || marca(t.definition as never))) || (historia.get(nuevo.nombre)?.size ?? 0) > 0);
          if (respetado) {
            if (hayNombre) tableros_editados.push(nuevo.nombre);
          } else {
            const nombre = hayNombre ? `${nuevo.nombre} con recibos` : nuevo.nombre;
            await createDashboard(tx, { areaId: e.area, name: nombre, definition: validateDashboard(nuevo.definicion), reason: e.motivo });
            tableros_cambiados.push(nombre);
          }
        }
      }
      return { creadas, campos_anadidos, tableros_cambiados, tableros_editados };
    },
  }),

  ...accionesDeNomina,
  ...accionesDeFondo,
  ...accionesDeTurnos,
  ...accionesDeTareas,
  ...accionesDeTraer,
  ...accionesDeToca,
];
