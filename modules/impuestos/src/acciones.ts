import { randomUUID } from "node:crypto";
import { DomainError, normalizeConcept } from "@nodo/core";
import { createArea, undoBatch } from "@nodo/db";
import { type ActionContext, type ActionDef, camposDeDinero, defineAction, seedModule } from "@nodo/plugin-sdk";
import { z } from "zod";
import { perfilVigente } from "./calculos.ts";
import { accionesDeConversion } from "./convertir-acciones.ts";
import { ahora, candado } from "./contexto.ts";
import { accionesDeVistas } from "./vistas-acciones.ts";
import { accionesDeCotejo } from "./cotejo-acciones.ts";
import { coleccionesCotejo } from "./cotejo-esquema.ts";
import { alta, archiva, area, cambia, centavos, delArea, ejercicio, fecha, huella, id, monto, motivo, pesos, porcentaje, porciento } from "./comun.ts";
import { METODOS, ORIGENES_DE_TIPO, REGIMENES_SUGERIDOS, REGLAS_ANUALES, SOBRE_DE_TOPE, TIPOS_DE_FUENTE, TIPOS_DE_PAGO, colecciones as definicion } from "./esquema.ts";
import { type Datos, type Reg, type Regimen, hoyDe, leer, regimenPorNombre, tipoPorNombre } from "./leer.ts";
import { leerOrigen } from "./origen.ts";
import { AVISO, calcularResumen, enPesos, paraBloques, validar } from "./resumen.ts";
import { verTablero } from "./tablero.ts";
import { tablaEntrada, filasDe } from "./tramos.ts";
import { tablerosImpuestos } from "./tableros.ts";

// Las acciones de Impuestos. Cada una escribe por la puerta de siempre (applyChange): motivo, versión, autoría y libro. Los montos
// llegan y salen en pesos; adentro todo es centavos enteros. Ninguna acción escribe en Finanzas ni en Trabajo: se leen. Lo que cambia
// el perfil o las reglas del ejercicio, con una llave solo se propone y una persona lo aprueba. Todo lo que dicen es un estimado.

export const base = { id: "impuestos", version: 1, colecciones: { ...definicion, ...coleccionesCotejo }, tableros: tablerosImpuestos };

const prueba = camposDeDinero.prueba;
const salidaPrueba = { prueba: z.literal(true).optional() };
const nombreCorto = z.string().trim().min(1).max(40);
const notaCorta = z.string().trim().min(1).max(500);

/** Con una llave el cambio solo se propone: una persona lo aprueba en Nodo. Lo leído (perfil y reglas) fija la aprobación. */
const comoPropuesta = {
  monto: (_e: unknown, ctx: ActionContext) => (ctx.keyId ? 1 : 0),
  umbral: 1,
  estado: async (ctx: ActionContext, e: { area: string }) => {
    const datos = await leer(ctx.tx, e.area);
    return { perfiles: datos.perfiles.map((x) => [x.id, x.version]), parametros: datos.parametros.map((x) => [x.id, x.version]) };
  },
  mensaje: () => "este cambio del perfil o de las reglas fiscales lo propone un agente",
};

/** El régimen por su nombre; si todavía no está en el catálogo, se añade (y la respuesta lo dice). */
async function regimenDe(ctx: ActionContext, datos: Datos, nombre: string, razon: string, lote: string): Promise<{ reg: Reg<Regimen>; creado: boolean }> {
  const hay = regimenPorNombre(datos, nombre);
  if (hay) return { reg: hay, creado: false };
  const hecho = await alta(ctx.tx, datos, "regimenes", { nombre: nombre.trim() }, razon, { lote });
  const reg: Reg<Regimen> = { id: hecho.recordId, version: hecho.record.version, d: { nombre: nombre.trim(), nota: null } };
  datos.regimenes.push(reg);
  return { reg, creado: true };
}

/** Comprueba que el área que se elige para leer sea de ese módulo y la pueda ver quien actúa. */
async function areaLegible(ctx: ActionContext, areaId: string, modulo: "finanzas" | "trabajo"): Promise<void> {
  const { rows } = await ctx.tx.query("select 1 from areas where id = $1 and module = $2 and not archived", [areaId, modulo]);
  if (!rows.length) throw new DomainError("invalido", `esa área no es un área de ${modulo === "finanzas" ? "Finanzas" : "Trabajo"} que puedas ver`);
}

const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
const umasDe = (v: unknown): number => {
  if (!/^\d{1,4}(\.\d{1,4})?$/.test(String(v).trim()) || !(Number(v) > 0)) throw new DomainError("invalido", "«umas» es un número mayor que 0, de menos de 10 mil y con a lo más 4 decimales (por ejemplo 5)");
  return Number(v);
};

const limites = z
  .strictObject({
    porcentaje: porcentaje.optional().describe("Por ciento de los ingresos del ejercicio de los regímenes «por tarifa anual»: en el tope global, de todo lo que ganó (con lo exento); en el de un tipo, de lo acumulable."),
    monto: monto.optional().describe("Un monto fijo, en pesos."),
    umas: z.union([z.number(), z.string()]).optional().describe("Número de UMA anuales: 5, 2.5. Necesita el valor de la UMA del ejercicio."),
    sobre: z.enum(SOBRE_DE_TOPE).optional().describe("Sobre qué se mide el «porcentaje»: «total» (todo lo ganado, con lo exento; lo de siempre en el tope global), «acumulable» (lo acumulable del año; lo de siempre en el tope de un tipo) o «acumulable_anterior» (lo acumulable del ejercicio anterior, como los donativos; sin él calculable, el tope no se sabe)."),
  })
  .refine((l) => l.porcentaje !== undefined || l.monto !== undefined || l.umas !== undefined, "manda al menos un límite: «porcentaje», «monto» o «umas»")
  .refine((l) => l.sobre === undefined || l.porcentaje !== undefined, "«sobre» solo va con «porcentaje»");

const reglaAnual = z
  .strictObject({
    regla: z.enum(REGLAS_ANUALES).describe("«correccion_de_recibos» y «devolucion_automatica» llevan «fecha»; «limite_para_declarar» y «limite_para_efirma», «monto»."),
    fecha: fecha.optional(),
    monto: monto.optional(),
  })
  .refine((r) => (r.fecha === undefined) !== (r.monto === undefined), "manda la «fecha» o el «monto», no los dos ni ninguno")
  .refine((r) => (r.regla.startsWith("limite") ? r.monto !== undefined : r.fecha !== undefined), "las fechas son de «correccion_de_recibos» y «devolucion_automatica»; los montos, de los «limite_para_…»");

const reglaDeRegimen = z
  .strictObject({
    regimen: nombreCorto.describe("El régimen como lo llamas en tu perfil. Si no está en el catálogo, se añade."),
    metodo: z.enum(METODOS).describe("«tarifa_anual»: entra a la tarifa anual con lo demás. «tasa_fija»: un porcentaje de sus ingresos. «tabla_marginal»: tabla con cuota fija más porcentaje del excedente. «tabla_sobre_total»: tabla con porcentaje sobre el total."),
    porcentaje: porcentaje.optional().describe("Solo para «tasa_fija»."),
    tramos: tablaEntrada.optional().describe("Solo para las tablas."),
  })
  .superRefine((r, ctx) => {
    if (r.metodo === "tasa_fija" && r.porcentaje === undefined) ctx.addIssue({ code: "custom", path: ["porcentaje"], message: "una tasa fija lleva su «porcentaje»" });
    if (r.metodo.startsWith("tabla") && !r.tramos) ctx.addIssue({ code: "custom", path: ["tramos"], message: "una tabla lleva sus «tramos»" });
    if (r.metodo !== "tasa_fija" && r.porcentaje !== undefined) ctx.addIssue({ code: "custom", path: ["porcentaje"], message: "«porcentaje» solo va con «tasa_fija»" });
    if (!r.metodo.startsWith("tabla") && r.tramos) ctx.addIssue({ code: "custom", path: ["tramos"], message: "«tramos» solo va con una tabla" });
  });

export const acciones: ActionDef[] = [
  defineAction({
    id: "impuestos.crear_impuestos",
    descripcion: "Crea un área de Impuestos en un espacio, con sus colecciones (perfil fiscal, parámetros del ejercicio, fuentes de ingreso, deducciones, pagos, constancias, recibos y declaraciones) y sus tableros. No trae ninguna cifra ni régimen cargados. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Impuestos"), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Impuestos", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      return { area: nueva.id, ...(await seedModule(tx, base, nueva.id, e.motivo)) };
    },
  }),

  // ---------- lecturas ----------

  defineAction({
    id: "impuestos.resumen_impuestos",
    descripcion:
      "Lo que Nodo junta de tu ejercicio, ya calculado y siempre como estimado (no es asesoría fiscal): tu perfil, los ingresos por fuente (la nómina de Trabajo con lo gravado, lo exento y el ISR retenido; los ingresos de Finanzas por procedencia o categoría que asignaste a un régimen), lo de Finanzas que aún no está asignado, las deducciones frente a su tope y el estimado a cargo o a favor con sus faltantes. No escribe en Finanzas ni en Trabajo: los lee con tu permiso. Sin «ejercicio», el de hoy.",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      ejercicio: ejercicio.optional(),
      campos: z.array(z.enum(["perfil", "ingresos", "deducciones", "pagos", "estimado", "catalogo"])).optional().describe("Solo estas partes: cuesta menos."),
      hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha (solo decide el ejercicio por omisión)."),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy, ejercicio: ej, origen, anterior } = await ahora(ctx, e.area, e.ejercicio, e.hoy);
      const r = calcularResumen(datos, origen, ej, hoy, anterior) as unknown as Record<string, unknown>;
      const pedido = e.campos ? Object.fromEntries([["hoy", r.hoy], ["ejercicio", r.ejercicio], ["aviso", r.aviso], ["ejercicios_con_datos", r.ejercicios_con_datos], ...e.campos.map((k) => [k, r[k]])]) : r;
      return enPesos(pedido) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "impuestos.estimado_anual",
    descripcion:
      "El estimado de tu declaración anual de un ejercicio, paso a paso y marcado como ESTIMADO (no es asesoría fiscal): ingresos de cada régimen, deducciones con sus topes, base, impuesto según las reglas del ejercicio que cargaste, menos lo retenido y pagado, igual a saldo a cargo o a favor. Cada paso dice de dónde sale. Si falta un dato (el perfil, la tarifa, la regla de un régimen, un tope) no calcula a medias: responde «calculable: false» y lista qué falta y con qué acción se resuelve.",
    permiso: "leer",
    entrada: z.strictObject({ area, ejercicio: ejercicio.optional(), hoy: fecha.optional() }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy, ejercicio: ej, origen, anterior } = await ahora(ctx, e.area, e.ejercicio, e.hoy);
      return enPesos({ aviso: AVISO, ...calcularResumen(datos, origen, ej, hoy, anterior).estimado }) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "impuestos.validar_impuestos",
    descripcion: "Revisa Impuestos y avisa de lo raro sin cambiar nada: un régimen del perfil sin su regla del ejercicio, una tabla sin filas o desordenada, fuentes que van a un régimen que no está en el perfil, deducciones sin comprobante, un RFC que no parece RFC, ingresos de Finanzas sin asignar.",
    permiso: "leer",
    entrada: z.strictObject({ area, ejercicio: ejercicio.optional(), hoy: fecha.optional() }),
    salida: z.object({ errores: z.array(z.object({ mensaje: z.string(), registro: id.optional() })), avisos: z.array(z.object({ mensaje: z.string(), registro: id.optional() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, ejercicio: ej, origen } = await ahora(ctx, e.area, e.ejercicio, e.hoy);
      return validar(datos, origen, ej);
    },
  }),

  defineAction({
    id: "impuestos.ver_tablero_impuestos",
    descripcion: "Un tablero de Impuestos con lo que pinta cada bloque, calculado en el momento desde quien lo pide (incluye los bloques que leen el resumen). Estimado, no asesoría fiscal.",
    permiso: "leer",
    entrada: z.strictObject({ tablero: id, ejercicio: ejercicio.optional(), hoy: fecha.optional() }),
    salida: z.object({ tablero: id, nombre: z.string(), version: z.number().int(), definicion: z.record(z.string(), z.unknown()), datos: z.record(z.string(), z.looseObject({ estado: z.string() })) }),
    area: async ({ tx }, e) => (await tx.query("select area_id from dashboards where id = $1", [e.tablero])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ tablero: e.tablero }),
    ejecutar: async ({ tx }, e) => (await verTablero(tx, e.tablero, e.hoy, e.ejercicio)) as never,
  }),

  // ---------- el perfil y las reglas ----------

  defineAction({
    id: "impuestos.definir_perfil",
    descripcion:
      `Define tu perfil fiscal desde un ejercicio: tu régimen o regímenes (con los nombres que uses: por ejemplo ${REGIMENES_SUGERIDOS.slice(0, 3).join(", ")}; son solo nombres, no traen ninguna regla), tu RFC si quieres, si presentas declaración anual y, si tienes varias áreas de Finanzas o de Trabajo, de cuál se leen tus ingresos. El perfil de un ejercicio es el más reciente que ya empezó; uno nuevo desde otro ejercicio no borra el anterior, y repetir el ejercicio corrige ese perfil. Los regímenes que no estén en el catálogo se añaden. Nada se asume: sin perfil, Impuestos solo junta lo que hay y dice qué falta. Con una llave solo se propone: una persona lo aprueba en Nodo. Responde un «lote» que «deshacer_impuestos» revierte. Estimado, no asesoría fiscal.`,
    permiso: "datos",
    prueba: true,
    confirmar: comoPropuesta,
    entrada: z.strictObject({
      area,
      desde_ejercicio: ejercicio.describe("El primer ejercicio en que rige este perfil."),
      regimenes: z.array(nombreCorto).min(1).max(12).describe("Tus regímenes en ese ejercicio, por nombre."),
      rfc: z.string().trim().max(13).nullable().optional().describe("Tu RFC; null lo quita."),
      presenta_anual: z.boolean().nullable().optional().describe("Si presentas declaración anual; null = no lo sé."),
      area_finanzas: id.nullable().optional().describe("El área de Finanzas de donde se leen los ingresos, si tienes más de una."),
      area_trabajo: id.nullable().optional().describe("El área de Trabajo de donde se leen los recibos de nómina, si tienes más de una."),
      nota: notaCorta.nullable().optional(),
      motivo,
      prueba,
    }),
    salida: z.object({
      lote: id,
      perfil: id,
      version: z.number().int(),
      creado: z.boolean().describe("false si corrigió el perfil que ya había desde ese ejercicio."),
      desde_ejercicio: z.number().int(),
      regimenes: z.array(z.string()),
      regimenes_nuevos: z.array(z.string()).describe("Los que no estaban en el catálogo y se añadieron."),
      aviso: z.string(),
      ...salidaPrueba,
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, desde_ejercicio: 2098, regimenes: ["Régimen de ejemplo"], motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const datos = await leer(ctx.tx, e.area);
      const lote = randomUUID();
      const rfc = e.rfc === undefined ? undefined : e.rfc === null || e.rfc === "" ? null : e.rfc.toUpperCase().replace(/\s/g, "");
      if (typeof rfc === "string" && !RFC.test(rfc)) throw new DomainError("invalido", "el RFC no tiene la forma de un RFC (3 o 4 letras, 6 dígitos y 3 caracteres): revísalo");
      if (e.area_finanzas) await areaLegible(ctx, e.area_finanzas, "finanzas");
      if (e.area_trabajo) await areaLegible(ctx, e.area_trabajo, "trabajo");
      const vistos = new Set<string>();
      const nombres: string[] = [];
      const nuevos: string[] = [];
      for (const n of e.regimenes) {
        if (vistos.has(normalizeConcept(n))) continue;
        vistos.add(normalizeConcept(n));
        const { reg, creado } = await regimenDe(ctx, datos, n, e.motivo, lote);
        nombres.push(reg.d.nombre);
        if (creado) nuevos.push(reg.d.nombre);
      }
      const campos: Record<string, unknown> = { regimenes: nombres };
      if (rfc !== undefined) campos.rfc = rfc;
      if (e.presenta_anual !== undefined) campos.presenta_anual = e.presenta_anual === null ? null : e.presenta_anual ? "sí" : "no";
      if (e.area_finanzas !== undefined) campos.area_finanzas = e.area_finanzas;
      if (e.area_trabajo !== undefined) campos.area_trabajo = e.area_trabajo;
      if (e.nota !== undefined) campos.nota = e.nota;
      const previo = datos.perfiles.find((p) => p.d.desde_ejercicio === e.desde_ejercicio);
      const hecho = previo
        ? await cambia(ctx.tx, datos, "perfil_fiscal", previo.id, previo.version, campos, e.motivo, lote)
        : await alta(ctx.tx, datos, "perfil_fiscal", { desde_ejercicio: e.desde_ejercicio, rfc: null, presenta_anual: null, area_finanzas: null, area_trabajo: null, nota: null, ...campos }, e.motivo, { lote });
      return { lote, perfil: hecho.recordId, version: hecho.record.version, creado: !previo, desde_ejercicio: e.desde_ejercicio, regimenes: nombres, regimenes_nuevos: nuevos, aviso: AVISO };
    },
  }),

  defineAction({
    id: "impuestos.fijar_parametros",
    descripcion:
      "Carga las reglas de un ejercicio fiscal como datos (nada viene cargado: ni la UMA, ni la tarifa, ni un tope, ni cómo calcula un régimen; cita su fundamento y su fuente). En una sola llamada puedes mandar: «uma_anual»; la «tarifa» anual como filas {limite_inferior, cuota_fija, porcentaje} (impuesto = cuota fija + porcentaje del excedente del límite inferior); el «tope_global» de deducciones personales ({porcentaje, monto, umas}: rige el menor de los que definas); «topes_de_tipo» para un tipo de deducción con su propio tope; y «regimenes»: cómo calcula cada uno, «tarifa_anual» (entra a la tarifa con lo demás), «tasa_fija» (un porcentaje de sus ingresos), «tabla_marginal» o «tabla_sobre_total» (con sus «tramos»). Son reglas con vigencia por ejercicio: se añaden y nunca se pisan; si ya hay una igual, responde cuál y se deshace con «deshacer_impuestos». Con una llave solo se propone: una persona lo aprueba en Nodo. Responde un «lote» que «deshacer_impuestos» revierte. Estimado, no asesoría fiscal.",
    permiso: "datos",
    prueba: true,
    confirmar: comoPropuesta,
    entrada: z
      .strictObject({
        area,
        ejercicio,
        uma_anual: monto.optional().describe("El valor anual de la UMA del ejercicio, en pesos."),
        tarifa: tablaEntrada.optional().describe("La tarifa anual, por filas."),
        reglas_anuales: z.array(reglaAnual).max(12).optional().describe("Lo que el SAT publica cada año y no se hereda: fechas (corrección de recibos, devolución automática) y montos (desde cuánto se declara, desde cuánto se pide e.firma). Sin la del ejercicio, la pantalla dice «por publicarse»."),
        tope_global: limites.optional().describe("El tope de las deducciones personales que entran al tope global."),
        topes_de_tipo: z.array(z.strictObject({ tipo: nombreCorto.describe("El nombre de un tipo de deducción ya definido."), limites: limites })).max(30).optional(),
        regimenes: z.array(reglaDeRegimen).max(12).optional(),
        fundamento: z.string().trim().min(1).max(300).optional().describe("Ley y artículo, tal como lo dice la fuente."),
        fuente: z.string().trim().min(1).max(300).optional().describe("Dónde se consultó."),
        comprobado_el: fecha.optional().describe("Cuándo se consultó."),
        nota: notaCorta.optional(),
        motivo,
        prueba,
      })
      .refine((e) => e.uma_anual !== undefined || e.tarifa !== undefined || e.reglas_anuales?.length || e.tope_global !== undefined || e.topes_de_tipo?.length || e.regimenes?.length, "manda al menos una regla: «uma_anual», «tarifa», «tope_global», «topes_de_tipo» o «regimenes»"),
    salida: z.object({
      lote: id,
      ejercicio: z.number().int(),
      creados: z.array(z.object({ clase: z.string(), regimen: z.string().nullable(), tipo: z.string().nullable(), parametro: id, tramos: z.number().int() })),
      regimenes_nuevos: z.array(z.string()),
      aviso: z.string(),
      ...salidaPrueba,
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ejercicio: 2098, uma_anual: "1000.00", fundamento: "ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const datos = await leer(ctx.tx, e.area);
      const lote = randomUUID();
      const comun = { fundamento: e.fundamento ?? null, fuente: e.fuente ?? null, comprobado_el: e.comprobado_el ?? null, nota: e.nota ?? null };
      const creados: { clase: string; regimen: string | null; tipo: string | null; parametro: string; tramos: number }[] = [];
      const nuevos: string[] = [];
      const hay = (clase: string, regimen: string | null, tipo: string | null, regla: string | null = null) => datos.parametros.some((p) => p.d.ejercicio === e.ejercicio && p.d.clase === clase && (p.d.regimen ?? null) === regimen && (p.d.tipo ?? null) === tipo && (p.d.regla ?? null) === regla);
      const crear = async (clase: string, regimen: Reg<Regimen> | null, tipo: Reg<{ nombre: string }> | null, campos: Record<string, unknown>, filas: ReturnType<typeof filasDe> = []) => {
        if (hay(clase, regimen?.id ?? null, tipo?.id ?? null, (campos.regla as string | undefined) ?? null)) throw new DomainError("invalido", `ya hay una regla de ${clase.replace(/_/g, " ")}${campos.regla ? ` «${campos.regla}»` : ""}${regimen ? ` de «${regimen.d.nombre}»` : ""}${tipo ? ` de «${tipo.d.nombre}»` : ""} en ${e.ejercicio}: las reglas no se pisan; si estaba mal, deshaz su lote con «deshacer_impuestos»`);
        const hecho = await alta(ctx.tx, datos, "parametros", { ejercicio: e.ejercicio, clase, regimen: regimen?.id ?? null, tipo: tipo?.id ?? null, metodo: null, porcentaje: null, monto: null, umas: null, sobre: null, regla: null, fecha: null, ...comun, ...campos }, e.motivo, { lote });
        for (const f of filas) await alta(ctx.tx, datos, "tramos", { parametro: hecho.recordId, ...f }, e.motivo, { lote });
        datos.parametros.push({ id: hecho.recordId, version: hecho.record.version, d: { ejercicio: e.ejercicio, clase: clase as never, regimen: regimen?.id ?? null, tipo: tipo?.id ?? null, metodo: null, porcentaje: null, monto: null, umas: null, sobre: null, regla: null, fecha: null, fundamento: null, fuente: null, comprobado_el: null, nota: null, ...(campos as object) } });
        creados.push({ clase, regimen: regimen?.d.nombre ?? null, tipo: tipo?.d.nombre ?? null, parametro: hecho.recordId, tramos: filas.length });
      };
      const dejaLimites = (l: z.infer<typeof limites>) => ({ porcentaje: l.porcentaje === undefined ? null : porciento(l.porcentaje), monto: l.monto === undefined ? null : centavos(l.monto, "monto"), umas: l.umas === undefined ? null : umasDe(l.umas), sobre: l.sobre ?? null });

      if (e.uma_anual !== undefined) await crear("uma", null, null, { monto: centavos(e.uma_anual, "uma_anual") });
      if (e.tarifa) await crear("tarifa", null, null, {}, filasDe(e.tarifa, "tarifa"));
      for (const r of e.reglas_anuales ?? []) await crear("regla_anual", null, null, r.monto !== undefined ? { regla: r.regla, monto: centavos(r.monto, "monto") } : { regla: r.regla, fecha: r.fecha });
      if (e.tope_global) await crear("tope_global", null, null, dejaLimites(e.tope_global));
      for (const t of e.topes_de_tipo ?? []) {
        const tipo = tipoPorNombre(datos, t.tipo);
        if (!tipo) throw new DomainError("invalido", `no hay un tipo de deducción «${t.tipo}»: defínelo antes con «definir_tipo_de_deduccion»; los que hay: ${datos.tipos.map((x) => x.d.nombre).join(", ") || "ninguno"}`);
        await crear("tope_de_tipo", null, tipo, dejaLimites(t.limites));
      }
      for (const r of e.regimenes ?? []) {
        const { reg, creado } = await regimenDe(ctx, datos, r.regimen, e.motivo, lote);
        if (creado) nuevos.push(reg.d.nombre);
        await crear("regimen", reg, null, { metodo: r.metodo, porcentaje: r.porcentaje === undefined ? null : porciento(r.porcentaje) }, r.tramos ? filasDe(r.tramos, `tabla de «${reg.d.nombre}»`) : []);
      }
      return { lote, ejercicio: e.ejercicio, creados, regimenes_nuevos: nuevos, aviso: AVISO };
    },
  }),

  defineAction({
    id: "impuestos.asignar_fuente",
    descripcion:
      "Dice a qué régimen va una fuente de ingreso: «nomina» (los recibos de nómina de Trabajo; con «valor» el nombre de un empleo, sin él todos), «procedencia» (los ingresos de Finanzas con esa procedencia: ganado, rendimiento…) o «categoria» (los de esa categoría). Impuestos suma lo gravado y el ISR retenido de los recibos, y el bruto (o el importe) y la retención de los ingresos de Finanzas; un depósito que ya es el de un recibo de nómina no se cuenta dos veces. Repetir la misma asignación no hace nada; con «regimen» distinto la cambia y con «regimen»: null la quita. No toca Finanzas ni Trabajo. Responde un «lote» que «deshacer_impuestos» revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      tipo: z.enum(TIPOS_DE_FUENTE),
      valor: z.string().trim().min(1).max(80).optional().describe("La procedencia, la categoría o el nombre del empleo. Obligatorio salvo en «nomina»."),
      regimen: nombreCorto.nullable().describe("El régimen al que va; null quita la asignación."),
      nota: notaCorta.optional(),
      motivo,
      prueba,
    }).refine((e) => e.tipo === "nomina" || e.valor !== undefined, "«procedencia» y «categoria» dicen cuál en «valor»"),
    salida: z.object({ lote: id, fuente: id.nullable(), version: z.number().int().nullable(), repetido: z.boolean(), quitada: z.boolean(), regimen: z.string().nullable(), regimen_nuevo: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tipo: "procedencia" as const, valor: "ejemplo", regimen: "Régimen de ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const datos = await leer(ctx.tx, e.area);
      const lote = randomUUID();
      const clave = normalizeConcept(e.valor ?? "");
      const previa = datos.fuentes.find((f) => f.d.tipo === e.tipo && normalizeConcept(f.d.valor ?? "") === clave);
      if (e.regimen === null) {
        if (!previa) throw new DomainError("no_existe", "esa fuente no está asignada a ningún régimen");
        await archiva(ctx.tx, datos, "fuentes", previa.id, previa.version, e.motivo, lote);
        return { lote, fuente: previa.id, version: null, repetido: false, quitada: true, regimen: null, regimen_nuevo: false };
      }
      const { reg, creado } = await regimenDe(ctx, datos, e.regimen, e.motivo, lote);
      if (previa && previa.d.regimen === reg.id && (e.nota === undefined || e.nota === previa.d.nota)) return { lote, fuente: previa.id, version: previa.version, repetido: true, quitada: false, regimen: reg.d.nombre, regimen_nuevo: false };
      const hecho = previa
        ? await cambia(ctx.tx, datos, "fuentes", previa.id, previa.version, { regimen: reg.id, ...(e.nota !== undefined ? { nota: e.nota } : {}) }, e.motivo, lote)
        : await alta(ctx.tx, datos, "fuentes", { tipo: e.tipo, valor: e.valor ?? null, regimen: reg.id, nota: e.nota ?? null }, e.motivo, { lote });
      return { lote, fuente: hecho.recordId, version: hecho.record.version, repetido: false, quitada: false, regimen: reg.d.nombre, regimen_nuevo: creado };
    },
  }),

  // ---------- deducciones y pagos ----------

  defineAction({
    id: "impuestos.definir_tipo_de_deduccion",
    descripcion:
      `Añade o corrige un tipo de deducción de tu catálogo (los nombres los pones tú), y dice si lo que lleva entra al tope global de deducciones personales («entra_al_tope»). Con «desde_finanzas»: "${ORIGENES_DE_TIPO[0]}", las aportaciones de retiro marcadas como deducibles en Finanzas se cuentan en este tipo (solo un tipo puede recibirlas). El tope propio de un tipo se carga con «fijar_parametros». No trae ningún tipo ni tope cargados.`,
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      nombre: nombreCorto,
      entra_al_tope: z.boolean().describe("Si las deducciones de este tipo entran al tope global de deducciones personales."),
      desde_finanzas: z.enum(ORIGENES_DE_TIPO).nullable().optional().describe("Recibe de Finanzas; null lo quita."),
      nota: notaCorta.nullable().optional(),
      motivo,
      prueba,
    }),
    salida: z.object({ lote: id, tipo: id, version: z.number().int(), creado: z.boolean(), nombre: z.string(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Tipo de ejemplo", entra_al_tope: true, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const datos = await leer(ctx.tx, e.area);
      const lote = randomUUID();
      const previo = tipoPorNombre(datos, e.nombre);
      if (e.desde_finanzas) {
        const otro = datos.tipos.find((t) => t.d.desde_finanzas === e.desde_finanzas && t.id !== previo?.id);
        if (otro) throw new DomainError("invalido", `«${otro.d.nombre}» ya recibe las aportaciones de retiro de Finanzas: quítaselo antes (desde_finanzas: null)`);
      }
      const campos: Record<string, unknown> = { entra_al_tope: e.entra_al_tope };
      if (e.desde_finanzas !== undefined) campos.desde_finanzas = e.desde_finanzas;
      if (e.nota !== undefined) campos.nota = e.nota;
      const hecho = previo
        ? await cambia(ctx.tx, datos, "tipos_de_deduccion", previo.id, previo.version, campos, e.motivo, lote)
        : await alta(ctx.tx, datos, "tipos_de_deduccion", { nombre: e.nombre, desde_finanzas: null, nota: null, ...campos }, e.motivo, { lote });
      return { lote, tipo: hecho.recordId, version: hecho.record.version, creado: !previo, nombre: previo?.d.nombre ?? e.nombre };
    },
  }),

  defineAction({
    id: "impuestos.registrar_deduccion",
    descripcion:
      "Registra una deducción: concepto, monto en pesos, fecha, su tipo (del catálogo; defínelo con «definir_tipo_de_deduccion»), el comprobante (un enlace https o un texto: folio, UUID del CFDI…) y si entra al tope global de deducciones personales (por omisión, lo que diga su tipo; sin tipo, hay que decirlo). Con «regimen» es una deducción de ese régimen (gastos), que baja su base y no cuenta como personal. El ejercicio es el año de la fecha, salvo que digas otro. Mandar la misma «huella» no la duplica. Responde un «lote» que «deshacer_impuestos» revierte. No es la declaración: solo lo que Nodo suma para el estimado.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      concepto: z.string().trim().min(1).max(200),
      monto,
      fecha,
      tipo: nombreCorto.optional().describe("El tipo, del catálogo."),
      ejercicio: ejercicio.optional().describe("El ejercicio al que se cuenta; por omisión, el año de la fecha."),
      comprobante: z.string().trim().min(1).max(500).optional().describe("Un enlace https o un texto (folio, UUID)."),
      entra_al_tope: z.boolean().optional().describe("Si entra al tope global; por omisión, lo que diga su tipo."),
      regimen: nombreCorto.optional().describe("Si es una deducción de un régimen y no personal."),
      nota: notaCorta.optional(),
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ lote: id.nullable(), deduccion: id, version: z.number().int(), repetido: z.boolean(), ejercicio: z.number().int(), monto: z.string(), entra_al_tope: z.boolean().nullable(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, concepto: "Deducción de ejemplo", monto: "1000.00", fecha: "2098-01-15", entra_al_tope: true, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const datos = await leer(ctx.tx, e.area);
      const tipo = e.tipo ? tipoPorNombre(datos, e.tipo) : undefined;
      if (e.tipo && !tipo) throw new DomainError("invalido", `no hay un tipo de deducción «${e.tipo}»: defínelo con «definir_tipo_de_deduccion»; los que hay: ${datos.tipos.map((x) => x.d.nombre).join(", ") || "ninguno"}`);
      const regimen = e.regimen ? regimenPorNombre(datos, e.regimen) : undefined;
      if (e.regimen && !regimen) throw new DomainError("invalido", `no hay un régimen «${e.regimen}» en el catálogo: se añade con «definir_perfil»`);
      const entra = regimen ? null : (e.entra_al_tope ?? tipo?.d.entra_al_tope ?? null);
      if (!regimen && entra === null) throw new DomainError("invalido", "di si esta deducción entra al tope global («entra_al_tope») o dale un tipo que ya lo diga");
      const lote = randomUUID();
      const montoC = centavos(e.monto, "monto");
      const ej = e.ejercicio ?? Number(e.fecha.slice(0, 4));
      const hecho = await alta(ctx.tx, datos, "deducciones", { concepto: e.concepto, monto: montoC, fecha: e.fecha, tipo: tipo?.id ?? null, ejercicio: ej, comprobante: e.comprobante ?? null, entra_al_tope: regimen ? null : entra, regimen: regimen?.id ?? null, nota: e.nota ?? null }, e.motivo, { huella: e.huella, lote });
      return { lote: hecho.repeated ? null : lote, deduccion: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated, ejercicio: ej, monto: pesos(montoC), entra_al_tope: regimen ? null : entra };
    },
  }),

  defineAction({
    id: "impuestos.registrar_pago_fiscal",
    descripcion:
      "Registra un pago provisional, una retención que no llega por recibos de Trabajo ni por ingresos de Finanzas (los de esas fuentes se leen solos) o cualquier otro pago de impuestos del ejercicio. Todo lo registrado se resta del impuesto en el estimado. Mandar la misma «huella» no lo duplica. Responde un «lote» que «deshacer_impuestos» revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      tipo: z.enum(TIPOS_DE_PAGO),
      monto,
      fecha,
      ejercicio: ejercicio.optional().describe("El ejercicio al que se cuenta; por omisión, el año de la fecha."),
      regimen: nombreCorto.optional(),
      concepto: z.string().trim().min(1).max(200).optional(),
      nota: notaCorta.optional(),
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ lote: id.nullable(), pago: id, version: z.number().int(), repetido: z.boolean(), ejercicio: z.number().int(), monto: z.string(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tipo: "pago_provisional" as const, monto: "500.00", fecha: "2098-03-17", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const datos = await leer(ctx.tx, e.area);
      const regimen = e.regimen ? regimenPorNombre(datos, e.regimen) : undefined;
      if (e.regimen && !regimen) throw new DomainError("invalido", `no hay un régimen «${e.regimen}» en el catálogo: se añade con «definir_perfil»`);
      const lote = randomUUID();
      const montoC = centavos(e.monto, "monto");
      const ej = e.ejercicio ?? Number(e.fecha.slice(0, 4));
      const hecho = await alta(ctx.tx, datos, "pagos", { tipo: e.tipo, ejercicio: ej, fecha: e.fecha, monto: montoC, regimen: regimen?.id ?? null, concepto: e.concepto ?? null, nota: e.nota ?? null }, e.motivo, { huella: e.huella, lote });
      return { lote: hecho.repeated ? null : lote, pago: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated, ejercicio: ej, monto: pesos(montoC) };
    },
  }),

  defineAction({
    id: "impuestos.deshacer_impuestos",
    descripcion: "Deshace entero lo que escribió una acción de Impuestos con su «lote» (un perfil, las reglas de un ejercicio, una asignación, una deducción, un pago). Si algo cambió después, responde «conflicto» y no toca nada.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, lote: id.describe("El lote que respondió la acción."), motivo, prueba }),
    salida: z.object({ deshechos: z.number().int(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, lote: e.lote, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      // solo lo de Impuestos y de esta área: un lote de otra cosa se deshace con las acciones del núcleo
      const { rows } = await ctx.tx.query("select l.area_id, l.target_type, c.owner_module from ledger l left join records r on r.id = l.target_id and l.target_type = 'record' left join collections c on c.id = r.collection_id where l.batch = $1 and l.undoes is null", [e.lote]);
      if (!rows.length || rows.some((r) => r.area_id !== e.area)) throw new DomainError("no_existe", "no hay ningún lote con ese id en esta área, o no lo puedes ver");
      if (rows.some((r) => r.target_type !== "record" || r.owner_module !== "impuestos")) throw new DomainError("invalido", "ese lote trae cosas que no son de Impuestos: se deshace con «deshacer_carga»");
      return { deshechos: await undoBatch(ctx.tx, e.lote, e.motivo) };
    },
  }),

  ...accionesDeConversion,
  ...accionesDeVistas,
  ...accionesDeCotejo,
];
