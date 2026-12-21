import { randomUUID } from "node:crypto";
import { DomainError, normalizeConcept, pesosToCents } from "@nodo/core";
import { applyChange } from "@nodo/db";
import { type ActionContext, type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { ORIGENES_DE_APORTACION, TIPOS_DE_RETIRO } from "./esquema.ts";
import { alta, area, centavosOCero, delArea, fecha, huella, id, monto, motivo, pesos, saldoAhora } from "./comun.ts";
import { type Cuenta, type Datos, type Reg, type Regimen, cuentaDe, hoyDe, leer, requerir } from "./leer.ts";
import { porcientoAMillonesimas } from "./rendimientos.ts";
import { enPesos } from "./resumen.ts";
import { lecturaDeRetiro } from "./retiro.ts";

// El retiro: marcar o crear la cuenta de una Afore o un PPR, aportar con su origen, anotar el desglose de una Afore y fijar los
// topes y la UMA como datos con vigencia por ejercicio. Una aportación propia es un traspaso real; la de terceros no mueve
// ninguna cuenta tuya. Con una llave, fijar un tope o la UMA solo se propone.

const cuentaRef = z.string().trim().min(1).describe("El nombre de la cuenta (sin importar mayúsculas ni acentos) o su id.");
const ejercicio = z.number().int().min(2000).max(2100);

/** Lo que `registrar_traspaso` ya hace para una operación de dos lados; llega de fuera para no importar `acciones.ts` en círculo. */
export type DosLados = (
  ctx: ActionContext,
  e: { area: string; de: string; destino: string; monto: string | number; fecha?: string | undefined; concepto?: string | undefined; huella?: string | undefined; motivo: string },
  clase: "traspaso",
) => Promise<{ operacion: string; repetido: boolean; movimientos: { movimiento: string; version: number; cuenta: string; importe: string }[]; saldos: { cuenta: string; nombre: string; saldo: string }[] }>;

/** Con una llave el cambio solo se propone: una persona lo aprueba en Nodo. Lo leído (topes y UMA) fija la aprobación. */
const comoPropuesta = {
  monto: (_e: unknown, ctx: ActionContext) => (ctx.keyId ? 1 : 0),
  umbral: 1,
  estado: async (ctx: ActionContext, e: { area: string }) => {
    const datos = await leer(ctx.tx, e.area);
    return { topes: datos.topes_de_retiro.map((x) => [x.id, x.version]), umas: datos.umas.map((x) => [x.id, x.version]) };
  },
  mensaje: () => "este cambio de reglas de retiro lo propone un agente",
};

/** El régimen por su nombre; si todavía no está en la lista editable, se añade (y la respuesta lo dice). */
async function regimenDe(ctx: ActionContext, datos: Datos, nombre: string, razon: string, lote: string): Promise<{ reg: Reg<Regimen>; creado: boolean }> {
  const buscado = normalizeConcept(nombre);
  const hay = datos.regimenes_de_retiro.find((r) => normalizeConcept(r.d.nombre) === buscado);
  if (hay) return { reg: hay, creado: false };
  const hecho = await alta(ctx.tx, datos, "regimenes_de_retiro", { nombre: nombre.trim(), nota: null }, razon, { lote });
  const reg: Reg<Regimen> = { id: hecho.recordId, version: hecho.record.version, d: { nombre: nombre.trim(), nota: null } };
  datos.regimenes_de_retiro.push(reg);
  return { reg, creado: true };
}

const centavosPositivos = (v: unknown, que: string): number => {
  const c = pesosToCents(v);
  if (c === null || c <= 0) throw new DomainError("invalido", `«${que}» va en pesos y debe ser mayor que cero (por ejemplo 150000)`);
  return c;
};

const DINERO = new Set(["todo", "propio", "terceros", "obligatoria", "patronal", "gobierno", "valor", "rendimiento", "aportado", "tope", "queda", "base", "importe", "uma", "monto", "valor_anual"]);

const salidaDeAportacion = z.object({
  lote: id.describe("Con este id se deshace todo: «deshacer_operacion» con «lote» (una propia también con cualquiera de sus movimientos)."),
  repetido: z.boolean(),
  aportacion: id.nullable(),
  version: z.number().int().nullable(),
  origen: z.string(),
  monto: z.string(),
  deducible: z.boolean(),
  ejercicio: z.number().int(),
  operacion: id.nullable().describe("Solo en una aportación propia: la operación del traspaso."),
  movimientos: z.array(z.object({ movimiento: id, version: z.number().int(), cuenta: id, importe: z.string() })),
  saldos: z.array(z.object({ cuenta: id, nombre: z.string(), saldo: z.string() })),
  aportado: z.string().describe("Lo aportado a la cuenta de retiro ahora: lo propio más lo de terceros."),
  avisos: z.array(z.string()),
  prueba: z.literal(true).optional(),
});

export const accionesDeRetiro = (dosLados: DosLados): ActionDef[] => [
  defineAction({
    id: "finanzas.definir_retiro",
    descripcion:
      "Marca una cuenta como cuenta de retiro (una Afore, un PPR u otra) o crea una nueva: su tipo («afore», «ppr» u «otro»), la institución, el régimen fiscal del plan como texto de una lista editable («art. 151»; si todavía no está se añade) y desde cuándo se puede retirar sin penalización. Una cuenta de inversión se convierte en de retiro conservando sus movimientos; para otra clase, crea la de retiro y pasa el dinero con un traspaso. Puedes tener varios PPR. «null» quita el régimen o la fecha. No mueve dinero.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      cuenta: cuentaRef.describe("La cuenta que marcas; con «crear», el nombre de la nueva."),
      crear: z.boolean().default(false).describe("true: si no existe, créala (clase retiro)."),
      moneda: z.enum(["MXN", "USD"]).default("MXN").describe("Solo al crear."),
      tipo: z.enum(TIPOS_DE_RETIRO).optional(),
      institucion: z.string().trim().min(1).max(80).nullable().optional().describe("El banco o la administradora."),
      regimen: z.string().trim().min(1).max(80).nullable().optional().describe("El régimen fiscal del plan como texto, por ejemplo «art. 151»."),
      retiro_desde: fecha.nullable().optional().describe("Desde cuándo se puede retirar sin penalización (AAAA-MM-DD)."),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({
      lote: id,
      cuenta: id,
      version: z.number().int(),
      nombre: z.string(),
      creada: z.boolean(),
      clase_anterior: z.string().nullable(),
      tipo: z.string(),
      institucion: z.string().nullable(),
      regimen: z.string().nullable(),
      regimen_creado: z.boolean(),
      retiro_desde: z.string().nullable(),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuenta: "Mi Afore", crear: true, tipo: "afore" as const, institucion: "Afore Ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "regimenes_de_retiro");
      let cuenta: Reg<Cuenta> | undefined;
      try {
        cuenta = cuentaDe(datos, e.cuenta);
      } catch (error) {
        if (!(error instanceof DomainError && error.code === "no_existe") || !e.crear) throw error;
      }
      const lote = randomUUID();
      let regimenId: string | null | undefined;
      let regimenNombre: string | null = null;
      let regimenCreado = false;
      if (e.regimen === null) regimenId = null;
      else if (e.regimen !== undefined) {
        const r = await regimenDe(ctx, datos, e.regimen, e.motivo, lote);
        regimenId = r.reg.id;
        regimenNombre = r.reg.d.nombre;
        regimenCreado = r.creado;
      }
      const nombreDeRegimen = (rid: string | null | undefined) => (rid ? (datos.regimenes_de_retiro.find((r) => r.id === rid)?.d.nombre ?? null) : null);

      if (!cuenta) {
        if (!e.tipo) throw new DomainError("invalido", "dime el tipo de la cuenta de retiro: «afore», «ppr» u «otro»");
        const hecha = await alta(
          ctx.tx,
          datos,
          "cuentas",
          { nombre: e.cuenta, clase: "retiro", moneda: e.moneda, banco: e.institucion ?? null, retiro_tipo: e.tipo, regimen: regimenId ?? null, retiro_desde: e.retiro_desde ?? null },
          e.motivo,
          { lote },
        );
        return { lote, cuenta: hecha.recordId, version: hecha.record.version, nombre: e.cuenta, creada: true, clase_anterior: null, tipo: e.tipo, institucion: e.institucion ?? null, regimen: regimenNombre, regimen_creado: regimenCreado, retiro_desde: e.retiro_desde ?? null };
      }

      if (!["inversion", "retiro"].includes(cuenta.d.clase)) {
        throw new DomainError("invalido", `«${cuenta.d.nombre}» es ${cuenta.d.clase}: una cuenta de retiro nueva se crea con «crear»: true y el dinero se pasa con un traspaso`);
      }
      const tipo = e.tipo ?? cuenta.d.retiro_tipo ?? null;
      if (!tipo) throw new DomainError("invalido", "dime el tipo de la cuenta de retiro: «afore», «ppr» u «otro»");
      const patch: Record<string, unknown> = {};
      if (cuenta.d.clase !== "retiro") patch.clase = "retiro";
      if (tipo !== (cuenta.d.retiro_tipo ?? null)) patch.retiro_tipo = tipo;
      if (e.institucion !== undefined && e.institucion !== cuenta.d.banco) patch.banco = e.institucion;
      if (regimenId !== undefined && regimenId !== (cuenta.d.regimen ?? null)) patch.regimen = regimenId;
      if (e.retiro_desde !== undefined && e.retiro_desde !== (cuenta.d.retiro_desde ?? null)) patch.retiro_desde = e.retiro_desde;
      if (Object.keys(patch).length === 0) throw new DomainError("invalido", `«${cuenta.d.nombre}» ya tiene esos datos: no cambia nada`);
      const hecha = await applyChange(ctx.tx, { collectionId: datos.colecciones.cuentas!, recordId: cuenta.id, change: { kind: "update", patch, version: cuenta.version }, reason: e.motivo, batch: lote });
      const regimenFinal = regimenId !== undefined ? regimenId : (cuenta.d.regimen ?? null);
      return {
        lote,
        cuenta: cuenta.id,
        version: hecha.record.version,
        nombre: cuenta.d.nombre,
        creada: false,
        clase_anterior: patch.clase ? cuenta.d.clase : null,
        tipo,
        institucion: e.institucion !== undefined ? e.institucion : cuenta.d.banco,
        regimen: nombreDeRegimen(regimenFinal),
        regimen_creado: regimenCreado,
        retiro_desde: e.retiro_desde !== undefined ? e.retiro_desde : (cuenta.d.retiro_desde ?? null),
      };
    },
  }),

  defineAction({
    id: "finanzas.aportar_a_retiro",
    descripcion:
      "Registra una aportación a una cuenta de retiro con su origen: «propia» (voluntaria: sale de una cuenta tuya, «de», como un traspaso real que baja su saldo), «obligatoria» (la del trabajador, descontada en nómina), «patronal» o «gobierno» (no salen de ninguna cuenta tuya: solo suben lo aportado y el valor lo dice el estado de cuenta). Dice si es deducible y de qué ejercicio fiscal (por omisión, el año de la fecha). Es un estimado: no es asesoría fiscal. «deshacer_operacion» con el «lote» la revierte.",
    permiso: "datos",
    prueba: true,
    // solo una aportación propia saca dinero de una cuenta: las de terceros no pasan por ninguna
    confirmar: {
      monto: (e) => (e.origen === "propia" ? centavosOCero(e.monto) : 0),
      estado: async (ctx, e) => {
        const datos = await leer(ctx.tx, e.area);
        return Object.fromEntries(await Promise.all([e.de, e.cuenta].filter((t): t is string => Boolean(t)).map(async (t) => { const c = cuentaDe(datos, t); return [c.id, await saldoAhora(ctx.tx, datos, c.id)]; })));
      },
    },
    sobre: "cuentas",
    entrada: z.strictObject({
      area,
      cuenta: cuentaRef.describe("La cuenta de retiro que recibe."),
      monto,
      origen: z.enum(ORIGENES_DE_APORTACION).default("propia"),
      de: cuentaRef.optional().describe("Solo en una propia: la cuenta de donde sale el dinero."),
      fecha: fecha.optional(),
      deducible: z.boolean().default(false).describe("Si la cuentas como deducible en tu declaración (por confirmar con tu fuente fiscal)."),
      ejercicio: ejercicio.optional().describe("El ejercicio fiscal al que se le cuenta. Sin él, el año de la fecha."),
      concepto: z.string().trim().min(1).max(200).optional(),
      nota: z.string().trim().max(500).optional(),
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: salidaDeAportacion,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuenta: "Afore", monto: "10.00", origen: "patronal" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "aportaciones_retiro");
      const cuenta = cuentaDe(datos, e.cuenta);
      if (cuenta.d.clase !== "retiro") throw new DomainError("invalido", `«${cuenta.d.nombre}» no es una cuenta de retiro: márcala con «definir_retiro»`);
      const cents = centavosPositivos(e.monto, "monto");
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const año = e.ejercicio ?? Number(dia.slice(0, 4));
      const avisos: string[] = [];
      if (e.deducible && !cuenta.d.regimen) avisos.push(`«${cuenta.d.nombre}» no tiene régimen: la aportación no se compara con ningún tope hasta que lo asignes con «definir_retiro»`);

      let operacion: string | null = null;
      let lote: string;
      let movimientos: { movimiento: string; version: number; cuenta: string; importe: string }[] = [];
      let saldos: { cuenta: string; nombre: string; saldo: string }[] = [];
      let hecha: Awaited<ReturnType<typeof alta>> | null = null;
      if (e.origen === "propia") {
        if (!e.de) throw new DomainError("invalido", "una aportación propia sale de una cuenta tuya: manda «de». Lo que aporta el patrón, el gobierno o tu nómina va con «origen» «patronal», «gobierno» u «obligatoria» y sin «de»");
        const origen = cuentaDe(datos, e.de);
        if (origen.d.moneda !== cuenta.d.moneda) throw new DomainError("invalido", `«${origen.d.nombre}» es ${origen.d.moneda} y «${cuenta.d.nombre}» es ${cuenta.d.moneda}: pasa el dinero con un traspaso entre monedas y registra aquí lo aportado como «obligatoria», «patronal» o «gobierno» si no sale de una cuenta tuya`);
        const t = await dosLados(ctx, { area: e.area, de: origen.id, destino: cuenta.id, monto: e.monto, fecha: dia, concepto: e.concepto ?? `Aportación a ${cuenta.d.nombre}`, huella: e.huella, motivo: e.motivo }, "traspaso");
        lote = t.operacion;
        operacion = t.operacion;
        movimientos = t.movimientos;
        saldos = t.saldos;
        if (t.repetido) return { lote, repetido: true, aportacion: null, version: null, origen: e.origen, monto: pesos(cents), deducible: e.deducible, ejercicio: año, operacion, movimientos, saldos, aportado: pesos(await aportadoDe(ctx, datos, cuenta.id, 0)), avisos };
        hecha = await alta(ctx.tx, datos, "aportaciones_retiro", { cuenta: cuenta.id, fecha: dia, monto: cents, moneda: cuenta.d.moneda, origen: e.origen, deducible: e.deducible, ejercicio: año, sale_de: origen.id, operacion, nota: e.nota ?? null }, e.motivo, { lote });
      } else {
        if (e.de) throw new DomainError("invalido", "lo que aporta el patrón, el gobierno o tu nómina no sale de ninguna cuenta tuya: quita «de»");
        lote = randomUUID();
        hecha = await alta(ctx.tx, datos, "aportaciones_retiro", { cuenta: cuenta.id, fecha: dia, monto: cents, moneda: cuenta.d.moneda, origen: e.origen, deducible: e.deducible, ejercicio: año, sale_de: null, operacion: null, nota: e.nota ?? null }, e.motivo, { huella: e.huella, lote });
        if (hecha.repeated) return { lote, repetido: true, aportacion: hecha.recordId, version: hecha.record.version, origen: e.origen, monto: pesos(cents), deducible: e.deducible, ejercicio: año, operacion: null, movimientos: [], saldos: [], aportado: pesos(await aportadoDe(ctx, datos, cuenta.id, 0)), avisos };
        avisos.push("no sale de ninguna cuenta tuya: sube lo aportado, no tu saldo; anota el valor de tu estado de cuenta con «capturar_valor»");
      }
      return {
        lote,
        repetido: false,
        aportacion: hecha.recordId,
        version: hecha.record.version,
        origen: e.origen,
        monto: pesos(cents),
        deducible: e.deducible,
        ejercicio: año,
        operacion,
        movimientos,
        saldos,
        aportado: pesos(await aportadoDe(ctx, datos, cuenta.id, e.origen === "propia" ? 0 : cents)),
        avisos,
      };
    },
  }),

  defineAction({
    id: "finanzas.capturar_subcuenta",
    descripcion:
      "Anota cuánto vale una subcuenta de tu Afore (retiro, vivienda, voluntarias…) en una fecha: un desglose opcional que no sustituye al valor de toda la cuenta («capturar_valor») ni cambia lo aportado. No tienes que capturarlas. No mueve dinero.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, cuenta: cuentaRef, subcuenta: z.string().trim().min(1).max(60).describe("Su nombre: «retiro», «vivienda», «voluntarias»…"), valor: z.union([z.string(), z.number()]).describe("En pesos, lo que vale esa subcuenta. Puede ser 0."), fecha: fecha.optional().describe("El día al que corresponde."), huella, motivo, ...camposDeDinero }),
    salida: z.object({ valuacion: id, repetido: z.boolean(), subcuenta: z.string(), valor: z.string(), fecha: z.string(), desglose: z.array(z.object({ subcuenta: z.string(), valor: z.string(), fecha: z.string() })), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuenta: "Afore", subcuenta: "vivienda", valor: "100.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "valuaciones");
      const cuenta = cuentaDe(datos, e.cuenta);
      if (cuenta.d.clase !== "retiro") throw new DomainError("invalido", `«${cuenta.d.nombre}» no es una cuenta de retiro: márcala con «definir_retiro»`);
      const valor = pesosToCents(e.valor);
      if (valor === null || valor < 0) throw new DomainError("invalido", "«valor» va en pesos y no puede ser negativo (por ejemplo 1234.56)");
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const hecha = await alta(ctx.tx, datos, "valuaciones", { cuenta: cuenta.id, fecha: dia, valor, moneda: cuenta.d.moneda, subcuenta: e.subcuenta }, e.motivo, { huella: e.huella });
      const ultimas = new Map<string, { fecha: string; valor: number }>();
      for (const v of [...datos.subvalores.filter((x) => x.d.cuenta === cuenta.id).map((x) => x.d), ...(hecha.repeated ? [] : [{ subcuenta: e.subcuenta, fecha: dia, valor }])]) {
        const k = v.subcuenta!.trim();
        const previo = ultimas.get(k);
        if (!previo || v.fecha >= previo.fecha) ultimas.set(k, { fecha: v.fecha, valor: v.valor });
      }
      return { valuacion: hecha.recordId, repetido: hecha.repeated, subcuenta: e.subcuenta, valor: pesos(valor), fecha: dia, desglose: [...ultimas].sort(([x], [y]) => (x < y ? -1 : 1)).map(([subcuenta, v]) => ({ subcuenta, valor: pesos(v.valor), fecha: v.fecha })) };
    },
  }),

  defineAction({
    id: "finanzas.fijar_tope_de_retiro",
    descripcion:
      "Fija el límite deducible de un régimen de retiro desde un ejercicio fiscal: un porcentaje de los ingresos, un monto fijo y/o un número de UMA anuales; el tope es el menor de los que definas. Es un dato con vigencia por ejercicio: añade una regla, nunca edita la anterior (rige hasta que otra empiece en un ejercicio posterior). Cita el fundamento y la fuente: no hay cifras cargadas. Con una llave solo se propone: una persona lo aprueba en Nodo. Responde un «lote» que «deshacer_operacion» revierte. Estimado, no asesoría fiscal.",
    permiso: "datos",
    prueba: true,
    confirmar: comoPropuesta,
    entrada: z
      .strictObject({
        area,
        regimen: z.string().trim().min(1).max(80).describe("El régimen como lo llamas en tus cuentas: «art. 151». Si no está en la lista, se añade."),
        desde_ejercicio: ejercicio.describe("El primer ejercicio fiscal en que rige."),
        porcentaje: z.union([z.number(), z.string()]).optional().describe("Porcentaje de los ingresos, de más de 0 a 100 con a lo más 4 decimales."),
        monto: monto.optional().describe("Un monto fijo, en pesos."),
        umas: z.union([z.number(), z.string()]).optional().describe("Número de UMA anuales: 5, 2.5. Necesita el valor de la UMA del ejercicio («fijar_uma»)."),
        fundamento: z.string().trim().min(1).max(200).optional().describe("Ley y artículo, tal como lo dice la fuente."),
        fuente: z.string().trim().min(1).max(300).optional().describe("Dónde se consultó, y cuándo."),
        nota: z.string().trim().max(500).optional(),
        motivo,
        ...camposDeDinero,
      })
      .refine((e) => e.porcentaje !== undefined || e.monto !== undefined || e.umas !== undefined, "manda al menos un límite: «porcentaje», «monto» o «umas»"),
    salida: z.object({ lote: id, tope: id, version: z.number().int(), regimen: z.string(), regimen_creado: z.boolean(), desde_ejercicio: z.number().int(), porcentaje: z.number().nullable(), monto: z.string().nullable(), umas: z.number().nullable(), anterior: z.object({ desde_ejercicio: z.number().int(), porcentaje: z.number().nullable(), monto: z.string().nullable(), umas: z.number().nullable() }).nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, regimen: "Régimen de ejemplo", desde_ejercicio: 2098, porcentaje: 10, umas: 5, fundamento: "ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "topes_de_retiro");
      let porcentaje: number | null = null;
      if (e.porcentaje !== undefined) {
        try {
          porcentaje = porcientoAMillonesimas(e.porcentaje) / 10000;
        } catch (error) {
          throw new DomainError("invalido", (error as Error).message);
        }
        if (porcentaje <= 0) throw new DomainError("invalido", "el porcentaje debe ser mayor que 0");
      }
      let umas: number | null = null;
      if (e.umas !== undefined) {
        umas = Number(e.umas);
        if (!/^\d{1,4}(\.\d{1,4})?$/.test(String(e.umas).trim()) || !(umas > 0)) throw new DomainError("invalido", "«umas» es un número mayor que 0, de menos de 10 mil y con a lo más 4 decimales (por ejemplo 5)");
      }
      const montoFijo = e.monto === undefined ? null : centavosPositivos(e.monto, "monto");
      const lote = randomUUID();
      const { reg, creado } = await regimenDe(ctx, datos, e.regimen, e.motivo, lote);
      if (datos.topes_de_retiro.some((t) => t.d.regimen === reg.id && t.d.desde_ejercicio === e.desde_ejercicio)) {
        throw new DomainError("invalido", `«${reg.d.nombre}» ya tiene un tope desde ${e.desde_ejercicio}: las reglas no se pisan. Usa otro ejercicio, o deshaz esa con «deshacer_operacion»`);
      }
      const previo = datos.topes_de_retiro.filter((t) => t.d.regimen === reg.id && t.d.desde_ejercicio < e.desde_ejercicio).sort((a, b) => b.d.desde_ejercicio - a.d.desde_ejercicio)[0]?.d;
      const hecha = await alta(ctx.tx, datos, "topes_de_retiro", { regimen: reg.id, desde_ejercicio: e.desde_ejercicio, porcentaje, monto: montoFijo, umas, fundamento: e.fundamento ?? null, fuente: e.fuente ?? null, nota: e.nota ?? null }, e.motivo, { lote });
      return {
        lote,
        tope: hecha.recordId,
        version: hecha.record.version,
        regimen: reg.d.nombre,
        regimen_creado: creado,
        desde_ejercicio: e.desde_ejercicio,
        porcentaje,
        monto: montoFijo === null ? null : pesos(montoFijo),
        umas,
        anterior: previo ? { desde_ejercicio: previo.desde_ejercicio, porcentaje: previo.porcentaje, monto: previo.monto === null ? null : pesos(previo.monto), umas: previo.umas } : null,
      };
    },
  }),

  defineAction({
    id: "finanzas.fijar_uma",
    descripcion:
      "Fija el valor anual de la UMA de un ejercicio fiscal, como dato: lo usan los topes expresados en UMA. Un valor por ejercicio, que no se pisa. No hay cifras cargadas: cita la fuente. Con una llave solo se propone: una persona lo aprueba en Nodo. Responde un «lote» que «deshacer_operacion» revierte.",
    permiso: "datos",
    prueba: true,
    confirmar: comoPropuesta,
    entrada: z.strictObject({ area, ejercicio, valor_anual: monto.describe("El valor anual de la UMA, en pesos."), fuente: z.string().trim().min(1).max(300).optional().describe("Dónde se consultó, y cuándo."), nota: z.string().trim().max(500).optional(), motivo, ...camposDeDinero }),
    salida: z.object({ lote: id, uma: id, version: z.number().int(), ejercicio: z.number().int(), valor_anual: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ejercicio: 2098, valor_anual: "1000.00", fuente: "ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "umas");
      const valor = centavosPositivos(e.valor_anual, "valor_anual");
      if (datos.umas.some((u) => u.d.ejercicio === e.ejercicio)) throw new DomainError("invalido", `ya hay una UMA de ${e.ejercicio}: los valores no se pisan. Deshaz esa con «deshacer_operacion» si estaba mal`);
      const lote = randomUUID();
      const hecha = await alta(ctx.tx, datos, "umas", { ejercicio: e.ejercicio, valor_anual: valor, fuente: e.fuente ?? null, nota: e.nota ?? null }, e.motivo, { lote });
      return { lote, uma: hecha.recordId, version: hecha.record.version, ejercicio: e.ejercicio, valor_anual: pesos(valor) };
    },
  }),

  defineAction({
    id: "finanzas.retiro",
    descripcion:
      "Tus cuentas de retiro (Afore, PPR), calculado en el momento y siempre como estimado: por cuenta y en total lo aportado (propio y de terceros: obligatoria, patronal, gobierno), el valor que anotaste, el rendimiento (valor menos aportado) y su anualizado simple, el desglose por subcuenta si lo anotaste y cuánto falta para poder retirar sin penalización; y lo aportado como deducible en el ejercicio contra el tope de cada régimen, cuando el tope esté definido (si no, dice qué falta sin inventarlo). Con «cuenta», solo esa; con «ejercicio», otro año; con «ingresos», la base del porcentaje del tope. Estimado, no asesoría fiscal.",
    permiso: "leer",
    entrada: z.strictObject({ area, cuenta: cuentaRef.optional(), ejercicio: ejercicio.optional().describe("El ejercicio fiscal de lo deducible. Sin él, el de hoy."), ingresos: monto.optional().describe("Los ingresos del ejercicio, en pesos, para el porcentaje del tope; sin ellos, los de procedencia «ganado»."), hoy: fecha.optional() }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const cuenta = e.cuenta ? cuentaDe(datos, e.cuenta) : undefined;
      const ingresos = e.ingresos === undefined ? undefined : centavosPositivos(e.ingresos, "ingresos");
      const lectura = lecturaDeRetiro(datos, hoy, { ...(e.ejercicio ? { ejercicio: e.ejercicio } : {}), ...(ingresos !== undefined ? { ingresos } : {}), ...(cuenta ? { cuenta: cuenta.id } : {}) });
      const nombre = new Map(datos.regimenes_de_retiro.map((r) => [r.id, r.d.nombre]));
      const reglas = {
        regimenes: datos.regimenes_de_retiro.map((r) => ({ regimen: r.id, nombre: r.d.nombre })),
        topes: [...datos.topes_de_retiro].sort((a, b) => (a.d.regimen === b.d.regimen ? a.d.desde_ejercicio - b.d.desde_ejercicio : a.d.regimen < b.d.regimen ? -1 : 1)).map((t) => ({ tope: t.id, version: t.version, regimen: nombre.get(t.d.regimen) ?? null, desde_ejercicio: t.d.desde_ejercicio, porcentaje: t.d.porcentaje, monto: t.d.monto, umas: t.d.umas, fundamento: t.d.fundamento, fuente: t.d.fuente })),
        umas: [...datos.umas].sort((a, b) => a.d.ejercicio - b.d.ejercicio).map((u) => ({ uma: u.id, version: u.version, ejercicio: u.d.ejercicio, valor_anual: u.d.valor_anual, fuente: u.d.fuente })),
      };
      return enPesos({ ...lectura, reglas }, "", DINERO) as Record<string, unknown>;
    },
  }),
];

/** Lo aportado a una cuenta de retiro ahora: lo propio (sus movimientos, con lo que esta transacción ya escribió) más lo de terceros. */
async function aportadoDe(ctx: ActionContext, datos: Datos, cuenta: string, recienDeTerceros: number): Promise<number> {
  const terceros = datos.aportaciones_retiro.filter((a) => a.d.cuenta === cuenta && a.d.origen !== "propia").reduce((x, a) => x + a.d.monto, 0);
  return (await saldoAhora(ctx.tx, datos, cuenta)) + terceros + recienDeTerceros;
}
