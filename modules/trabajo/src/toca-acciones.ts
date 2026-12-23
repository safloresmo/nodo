import { DomainError, centsToPesos } from "@nodo/core";
import { type ActionDef, type ActionContext, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { aniosCumplidos, diasEntre, sumarDias } from "./calculos.ts";
import { alta, area, bloquear, cambia, centavos, delArea, empleoRef, fecha, id, motivo } from "./comun.ts";
import { PATRONES } from "./esquema.ts";
import { type Datos, ahoraDe, empleoDe } from "./leer.ts";
import { type EntradaPtu, type EntradaSalida, REGLAS, compararOferta, fechaLimitePtu, liquidacion, utilidades } from "./toca.ts";

// Las acciones de «Lo que te toca»: las cifras por año con su fuente (que una persona aprueba), los datos del reparto de utilidades y
// la lectura que calcula utilidades, finiquito, liquidación y la comparación con una oferta. Es un estimado antes de impuestos.

const AVISO = "Es un estimado antes de impuestos, con la Ley Federal del Trabajo; no es asesoría legal ni fiscal. Tu contrato puede darte más que la ley.";
const monto = z.union([z.string(), z.number()]).describe("En pesos: 120.50 o «$1,234.56».");
const soloDefinidos = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const dineroONulo = (v: string | number | null | undefined, que: string) => (v === undefined || v === null ? v : centavos(v, que, true));

const requerirToca = (datos: Datos, coleccion: "parametros_laborales" | "reparto_utilidades") => {
  if (!datos.colecciones[coleccion]) throw new DomainError("invalido", "esta área de Trabajo es anterior a «Lo que te toca»: quien la administra puede ponerla al día con «actualizar_trabajo»", { actualizar: true });
};

/** Con una llave el cambio solo se propone: una persona lo aprueba en Nodo. Lo leído fija la aprobación. */
const comoPropuesta = {
  monto: (_e: unknown, ctx: ActionContext) => (ctx.keyId ? 1 : 0),
  umbral: 1,
  estado: async (ctx: ActionContext, e: { area: string }) => ({ parametros: (await ahoraDe(ctx.tx, e.area)).datos.parametros.map((x) => [x.id, x.version]) }),
  mensaje: () => "este cambio del salario mínimo o de la UMA lo propone un agente",
};

const DINERO = new Set(["monto", "por_dia", "pagado", "total_siempre", "total_despido", "total", "salario_integrado", "sueldo_diario", "limite", "ofrecen", "estimado", "falta", "sobra", "por_dias", "por_sueldo", "valor_del_dia", "sueldo_que_cuenta", "total_sin_tope", "tres_meses", "promedio_3_anios", "maximo", "a_repartir", "sueldos_todos", "mi_sueldo", "sindicalizado_max_diario", "sueldo", "uma", "salario_minimo", "exento"]);
/** Los centavos de un resultado pasan a pesos; el resto se queda como está. */
function enPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => enPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, enPesos(v, k)]));
  return DINERO.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}

const DIAS_DEL_PERIODO = { Semanal: 7, Catorcenal: 14, Quincenal: 15, Mensual: 30 } as const;

/** El ejercicio de utilidades que toca mirar: el del año pasado hasta su fecha límite de pago, y el de este año después. */
export const ejercicioPorOmision = (hoy: string): number => {
  const y = Number(hoy.slice(0, 4));
  return hoy <= fechaLimitePtu(y - 1, "persona") ? y - 1 : y;
};

export const accionesDeToca: ActionDef[] = [
  defineAction({
    id: "trabajo.fijar_parametros_laborales",
    descripcion:
      "Carga el salario mínimo general diario y la UMA diaria de un año como datos con su fundamento y su fuente (nada viene cargado: sin el salario mínimo del año de salida, la prima de antigüedad dice «Falta un dato»; sin la UMA no se dice qué parte no paga impuesto). Se añaden y no se pisan: si ya hay uno de ese año, responde cuál y se deshace con «deshacer_carga». Con una llave solo se propone: una persona lo aprueba en Nodo. Responde un «lote».",
    permiso: "datos",
    prueba: true,
    confirmar: comoPropuesta,
    entrada: z
      .strictObject({
        area,
        ejercicio: z.number().int().min(2000).max(2200),
        salario_minimo: monto.optional().describe("El salario mínimo general diario del año, en pesos."),
        uma: monto.optional().describe("La UMA diaria del año, en pesos."),
        fundamento: z.string().trim().min(1).max(300).optional().describe("Decreto o resolución, tal como lo dice la fuente."),
        fuente: z.string().trim().min(1).max(300).optional().describe("Dónde se consultó."),
        comprobado_el: fecha.optional().describe("Cuándo se consultó."),
        nota: z.string().trim().min(1).max(500).optional(),
        motivo,
        ...camposDeDinero,
      })
      .refine((e) => e.salario_minimo !== undefined || e.uma !== undefined, "manda «salario_minimo» o «uma»"),
    salida: z.object({ lote: id, ejercicio: z.number().int(), creados: z.array(z.object({ clase: z.string(), parametro: id })), aviso: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ejercicio: 2098, salario_minimo: "100.00", fundamento: "ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`trabajo:parametros:${e.area}`]);
      const { datos } = await ahoraDe(ctx.tx, e.area);
      requerirToca(datos, "parametros_laborales");
      const lote = randomUUID();
      const creados: { clase: string; parametro: string }[] = [];
      for (const [clase, valor, que] of [["Salario mínimo general", e.salario_minimo, "salario_minimo"], ["UMA", e.uma, "uma"]] as const) {
        if (valor === undefined) continue;
        if (datos.parametros.some((p) => p.d.ejercicio === e.ejercicio && p.d.clase === clase)) throw new DomainError("invalido", `ya hay un valor de «${clase}» en ${e.ejercicio}: los valores no se pisan; si estaba mal, deshaz su lote con «deshacer_carga»`);
        const hecho = await alta(ctx.tx, datos, "parametros_laborales", { ejercicio: e.ejercicio, clase, monto: centavos(valor, que), moneda: "MXN", fundamento: e.fundamento ?? null, fuente: e.fuente ?? null, comprobado_el: e.comprobado_el ?? null, nota: e.nota ?? null }, e.motivo, { lote });
        creados.push({ clase, parametro: hecho.recordId });
      }
      return { lote, ejercicio: e.ejercicio, creados, aviso: AVISO };
    },
  }),

  defineAction({
    id: "trabajo.definir_reparto_de_utilidades",
    descripcion:
      "Guarda los datos del reparto de utilidades (PTU) de un empleo y un año, tal como vienen en el proyecto de reparto que la empresa pone a la vista: lo que se reparte entre todos (el 10 % de la utilidad), los días y los sueldos de todos, tus días y tu sueldo del año sin aguinaldo ni extras, si eres personal de confianza (con el salario diario del sindicalizado que más gana) y tu promedio de 3 años si lo tienes. Lo que no mandas no cambia; un «null» lo borra. Con ellos «lo_que_te_toca» calcula cuánto te toca. Sin los datos de la empresa no hay número.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      empleo: empleoRef,
      ejercicio: z.number().int().min(2000).max(2200).describe("El año de las utilidades: las de 2026 se pagan en 2027."),
      a_repartir: monto.nullable().optional().describe("Lo que se reparte entre todos, en pesos (el 10 % de la utilidad)."),
      dias_todos: z.number().int().min(1).max(1_000_000_000).nullable().optional().describe("Días trabajados por todos los trabajadores."),
      sueldos_todos: monto.nullable().optional().describe("Los sueldos de todos, en pesos."),
      mis_dias: z.number().int().min(0).max(366).nullable().optional(),
      mi_sueldo: monto.nullable().optional().describe("Tu sueldo del año en pesos, sin aguinaldo ni extras."),
      confianza: z.boolean().optional(),
      sindicalizado_max_diario: monto.nullable().optional().describe("El salario diario del sindicalizado que más gana; el sueldo de confianza cuenta hasta ese más 20 %."),
      promedio_3_anios: monto.nullable().optional().describe("El promedio de lo que te repartieron los últimos 3 años, en pesos."),
      patron: z.enum(["empresa", "persona"]).optional().describe("Si tu patrón es una empresa o una persona física: cambia la fecha límite de pago."),
      nota: z.string().trim().min(1).max(500).nullable().optional(),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ reparto: id, version: z.number().int(), creado: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ejercicio: 2098, a_repartir: "1000.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      requerirToca(datos, "reparto_utilidades");
      const emp = empleoDe(datos, e.empleo);
      const campos = soloDefinidos({
        a_repartir: dineroONulo(e.a_repartir, "a_repartir"),
        dias_todos: e.dias_todos,
        sueldos_todos: dineroONulo(e.sueldos_todos, "sueldos_todos"),
        mis_dias: e.mis_dias,
        mi_sueldo: dineroONulo(e.mi_sueldo, "mi_sueldo"),
        confianza: e.confianza,
        sindicalizado_max_diario: dineroONulo(e.sindicalizado_max_diario, "sindicalizado_max_diario"),
        promedio_3_anios: dineroONulo(e.promedio_3_anios, "promedio_3_anios"),
        patron: e.patron === undefined ? undefined : e.patron === "persona" ? PATRONES[1] : PATRONES[0],
        nota: e.nota,
      });
      if (!Object.keys(campos).length) throw new DomainError("invalido", "no mandaste nada que guardar");
      const previo = datos.repartos.find((x) => x.d.empleo === emp.id && x.d.ejercicio === e.ejercicio);
      if (!previo) {
        const hecho = await alta(ctx.tx, datos, "reparto_utilidades", { empleo: emp.id, ejercicio: e.ejercicio, moneda: emp.d.moneda, ...campos }, e.motivo);
        return { reparto: hecho.recordId, version: hecho.record.version, creado: true };
      }
      await bloquear(ctx.tx, previo.id);
      const fresco = (await ahoraDe(ctx.tx, e.area)).datos.repartos.find((x) => x.id === previo.id)!;
      const hecho = await cambia(ctx.tx, datos, "reparto_utilidades", fresco, campos, e.motivo);
      return { reparto: previo.id, version: hecho.record.version, creado: false };
    },
  }),

  defineAction({
    id: "trabajo.lo_que_te_toca",
    descripcion:
      "Lo que te toca, como estimado antes de impuestos con la Ley Federal del Trabajo, de un empleo: (1) las utilidades (PTU) de un año, con lo que falta saber si la empresa no dio sus datos (entonces no hay número); y (2) si te vas, el finiquito por renuncia o la liquidación por despido sin causa con el artículo de cada renglón (los 20 días por año y los sueldos caídos van aparte, fuera del total) y, si mandas «oferta», la comparación renglón por renglón con un mensaje para pedir que lo revisen. El salario mínimo y la UMA del año salen de lo que una persona aprobó con «fijar_parametros_laborales»: sin el salario mínimo, la prima de antigüedad dice que falta un dato. El impuesto no se calcula. No cambia nada.",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      empleo: empleoRef,
      ejercicio: z.number().int().min(2000).max(2200).optional().describe("El año de las utilidades; por omisión, el que toca según la fecha."),
      hoy: fecha.optional().describe("Ver las cuentas como si hoy fuera este día."),
      salida: z
        .strictObject({ motivo: z.enum(["renuncia", "despido"]).default("despido"), ultimo_dia: fecha.optional().describe("Por omisión, el último día del empleo si ya lo dejaste, o hoy."), ingreso: fecha.optional().describe("Por omisión, la fecha de ingreso del empleo.") })
        .optional()
        .describe("Si te vas; sin esto se calcula como despido hoy."),
      oferta: z
        .strictObject({ finiquito: monto.nullable().optional(), tres_meses: monto.nullable().optional(), prima_antiguedad: monto.nullable().optional() })
        .optional()
        .describe("Lo que te ofrecen en el papel, por renglón; lo que falta o va en null es que no viene."),
    }),
    salida: z.looseObject({ empleo: id, ejercicio: z.number().int(), aviso: z.string() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy: hoyReal } = await ahoraDe(ctx.tx, e.area);
      const hoy = e.hoy ?? hoyReal;
      const emp = empleoDe(datos, e.empleo);
      const ejercicio = e.ejercicio ?? ejercicioPorOmision(hoy);
      const alDia = { parametros: !!datos.colecciones.parametros_laborales, reparto: !!datos.colecciones.reparto_utilidades };
      const valorDe = (clase: string, anio: number) => datos.parametros.find((p) => p.d.ejercicio === anio && p.d.clase === clase) ?? null;
      const dp = DIAS_DEL_PERIODO[emp.d.periodo ?? "Semanal"];
      const sueldoDiario = emp.d.sueldo_periodo && emp.d.sueldo_periodo > 0 ? emp.d.sueldo_periodo / dp : null;
      const faltaDeEmpleo = !emp.d.ingreso ? "ingreso" : sueldoDiario === null ? "sueldo" : null;

      // ----- utilidades
      const guardado = datos.repartos.find((x) => x.d.empleo === emp.id && x.d.ejercicio === ejercicio)?.d ?? null;
      const recibosDelAnio = datos.recibos.filter((r) => r.d.empleo === emp.id && r.d.tipo_nomina === "ordinaria" && r.d.periodo_hasta.startsWith(String(ejercicio)));
      const idsOrdinarios = new Set(recibosDelAnio.map((r) => r.id));
      const sueldoDeRecibos = datos.conceptos.filter((c) => idsOrdinarios.has(c.d.recibo) && c.d.clase === "percepcion" && c.d.tipo === "001").reduce((a, c) => a + c.d.importe, 0);
      const deRecibos = recibosDelAnio.length > 0 && sueldoDeRecibos > 0 ? { recibos: recibosDelAnio.length, sueldo: sueldoDeRecibos } : null;
      // los días del año en este empleo, de sus fechas: una sugerencia que la persona confirma
      const desde = emp.d.ingreso && emp.d.ingreso > `${ejercicio}-01-01` ? emp.d.ingreso : `${ejercicio}-01-01`;
      const hasta = emp.d.hasta && emp.d.hasta < `${ejercicio}-12-31` ? emp.d.hasta : `${ejercicio}-12-31`;
      const diasSugeridos = emp.d.ingreso ? Math.max(0, diasEntre(hasta, desde) + 1) : null;
      const patron = guardado?.patron ?? "empresa";
      const diasUsados = guardado?.mis_dias ?? diasSugeridos;
      const sueldoUsado = guardado?.mi_sueldo ?? deRecibos?.sueldo ?? null;
      const anioDePago = Number(fechaLimitePtu(ejercicio, patron).slice(0, 4));
      const umaPago = valorDe("UMA", anioDePago);
      const entradaPtu: EntradaPtu = {
        ejercicio,
        moneda: emp.d.moneda,
        a_repartir: guardado?.a_repartir ?? null,
        dias_todos: guardado?.dias_todos ?? null,
        sueldos_todos: guardado?.sueldos_todos ?? null,
        mis_dias: diasUsados,
        mi_sueldo: sueldoUsado,
        sueldo_diario: sueldoDiario === null ? null : Math.round(sueldoDiario),
        confianza: guardado?.confianza ?? false,
        sindicalizado_max_diario: guardado?.sindicalizado_max_diario ?? null,
        promedio_3_anios: guardado?.promedio_3_anios ?? null,
        patron,
        uma: umaPago?.d.monto ?? null,
      };
      const calculoPtu = utilidades(entradaPtu);
      // lo que ya se registró como recibo extraordinario con el concepto de PTU (003), pagado después del año de las utilidades
      const conPtu = datos.conceptos.filter((c) => c.d.clase === "percepcion" && c.d.tipo === "003");
      const pagos = datos.recibos
        .filter((r) => r.d.empleo === emp.id && r.d.tipo_nomina === "extraordinaria" && r.d.fecha_pago >= `${ejercicio + 1}-01-01` && r.d.fecha_pago < `${ejercicio + 2}-01-01`)
        .map((r) => ({ recibo: r.id, fecha: r.d.fecha_pago, monto: conPtu.filter((c) => c.d.recibo === r.id).reduce((a, c) => a + c.d.importe, 0) }))
        .filter((x) => x.monto > 0)
        .sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
      const utilidadesSalida = {
        entrada: { ...entradaPtu, guardado: guardado !== null, dias_sugeridos: diasSugeridos, mis_dias_de: guardado?.mis_dias != null ? "tuyo" : "fechas", mi_sueldo_de: guardado?.mi_sueldo != null ? "tuyo" : deRecibos ? "recibos" : null },
        de_recibos: deRecibos,
        calculo: calculoPtu,
        pagado: pagos[0] ?? null,
        puede_registrar_pago: datos.partes.nomina,
        falta_uma: umaPago === null ? anioDePago : null,
      };

      // ----- si te vas
      const pedida = e.salida ?? { motivo: "despido" as const };
      const ultimoDia = pedida.ultimo_dia ?? emp.d.hasta ?? hoy;
      const anioSalida = ultimoDia.slice(0, 4);
      const sm = valorDe("Salario mínimo general", Number(anioSalida));
      const uma = valorDe("UMA", Number(anioSalida));
      const aguinaldosDelAnio = datos.recibos.filter((r) => r.d.empleo === emp.id && r.d.tipo_nomina === "extraordinaria" && r.d.fecha_pago.startsWith(anioSalida));
      const idsAguinaldo = new Set(aguinaldosDelAnio.map((r) => r.id));
      const montoAguinaldo = datos.conceptos.filter((c) => idsAguinaldo.has(c.d.recibo) && c.d.clase === "percepcion" && c.d.tipo === "002").reduce((a, c) => a + c.d.importe, 0);
      const fechaAguinaldo = aguinaldosDelAnio.filter((r) => datos.conceptos.some((c) => c.d.recibo === r.id && c.d.tipo === "002" && c.d.clase === "percepcion")).map((r) => r.d.fecha_pago).sort().at(-1) ?? null;
      const entradaSalida: EntradaSalida = {
        motivo: pedida.motivo,
        moneda: emp.d.moneda,
        ingreso: pedida.ingreso ?? emp.d.ingreso,
        ultimo_dia: ultimoDia,
        periodo: emp.d.periodo,
        ancla: emp.d.ancla,
        sueldo_periodo: emp.d.sueldo_periodo ?? null,
        aguinaldo_dias: emp.d.aguinaldo_dias ?? null,
        prima_vacacional: emp.d.prima_vacacional ?? null,
        vacaciones_dias: emp.d.vacaciones_dias,
        ausencias: datos.ausencias.map((a) => a.d).filter((a) => a.empleo === null || a.empleo === emp.id),
        aguinaldo_pagado: montoAguinaldo > 0 ? { monto: montoAguinaldo, fecha: fechaAguinaldo } : null,
        salario_minimo: sm?.d.monto ?? null,
        uma: uma?.d.monto ?? null,
        hoy,
      };
      const calculoSalida = liquidacion(entradaSalida);
      const oferta = e.oferta
        ? { finiquito: dineroONulo(e.oferta.finiquito, "finiquito") ?? null, tres_meses: dineroONulo(e.oferta.tres_meses, "tres_meses") ?? null, prima_antiguedad: dineroONulo(e.oferta.prima_antiguedad, "prima_antiguedad") ?? null }
        : null;
      const parametro = (p: typeof sm) => (p ? { ejercicio: p.d.ejercicio, monto: p.d.monto, fundamento: p.d.fundamento, fuente: p.d.fuente, comprobado_el: p.d.comprobado_el } : null);

      return enPesos({
        hoy,
        empleo: emp.id,
        nombre: emp.d.nombre,
        moneda: emp.d.moneda,
        empleos: datos.empleos.filter((x) => !x.d.hasta || x.id === emp.id || datos.empleos.length > 1).map((x) => ({ empleo: x.id, nombre: x.d.nombre })),
        falta_de_empleo: faltaDeEmpleo,
        ejercicio,
        al_dia: alDia,
        utilidades: utilidadesSalida,
        si_te_vas: {
          entrada: { motivo: entradaSalida.motivo, ultimo_dia: ultimoDia, ingreso: entradaSalida.ingreso, anios_hoy: emp.d.ingreso ? Math.max(0, aniosCumplidos(emp.d.ingreso, sumarDias(hoy, 1))) : null },
          calculo: calculoSalida,
          comparacion: oferta && calculoSalida.estado === "ok" ? compararOferta(calculoSalida, oferta) : null,
          parametros: { salario_minimo: parametro(sm), uma: parametro(uma), falta_salario_minimo: sm === null ? Number(anioSalida) : null, falta_uma: uma === null ? Number(anioSalida) : null },
        },
        reglas: REGLAS,
        aviso: AVISO,
      }) as never;
    },
  }),
];

