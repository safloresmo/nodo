import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, isHttpsUrl, normalizeConcept } from "@nodo/core";
import { createArea, createCollection, createDashboard } from "@nodo/db";
import { type ActionContext, type ActionDef, automatico, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { ponerAlDia } from "./actualizar.ts";
import { costoDeCarga, diasParaVencer, esEnchufable, intervalosDeCombustible, intervalosElectricos, kwhDeCarga, lecturasDeKm, siguienteServicio, usaCombustible, usaElectricidad } from "./calculos.ts";
import { alta, archiva, area, bloquear, cambia, centavos, delArea, fecha, huella, id, km, moneda, monto, motivo, pesos, texto } from "./comun.ts";
import { COLORES, ENERGIAS, FONDOS_DE_PLACA, FRANJAS, MOTORES, POSICIONES, QUE_GASTOS, TIPOS, TIPOS_DE_TRAMITE, colecciones as definicion } from "./esquema.ts";
import { type AutoD, type Datos, type GastoD, type Reg, type ServicioD, type TramiteD, hoyDe, leer, registroDe } from "./leer.ts";
import { type FichaDeCarga, alAnotarCarga, calcularFicha, calcularResumen, enPesos, fichaDeCarga } from "./resumen.ts";
import { verTablero } from "./tablero.ts";
import { tablerosAuto } from "./tableros.ts";
import { validarDatos } from "./validar.ts";

// Las acciones de Auto. Cada una escribe por la puerta de siempre (applyChange): motivo, versión, autoría y libro. Los montos llegan y
// salen en pesos; adentro todo es centavos enteros. Un gasto se lleva a Finanzas con la conexión de dinero (modulo.ts);
// el «gasto_sugerido» de la respuesta es para quien lo registra allá aparte. Un gasto que sale de cumplir un servicio o un trámite se escribe una sola vez, con huella.

export const base = { id: "auto", version: 1, colecciones: definicion, tableros: tablerosAuto };

const prueba = camposDeDinero.prueba;
const version = z.number().int().positive().optional().describe("La versión que leíste: si cambió, responde «conflicto». Sin ella, se toma la actual.");
const autoRef = texto.describe("El auto: su nombre (sin importar mayúsculas ni acentos) o su id.");
const salidaPrueba = { prueba: z.literal(true).optional() };
const textoOpcional = z.string().trim().min(1).max(200);
const notaTexto = z.string().trim().min(1).max(2000);
const aviso = z.array(z.string());

/** Siembra las colecciones (del módulo) y los tableros de Auto en un área. */
export async function sembrar(tx: ActionContext["tx"], areaId: string, razon: string) {
  const colecciones: Record<string, string> = {};
  for (const [clave, def] of Object.entries(definicion)) {
    const schema = { campos: def.campos, orden: Object.keys(def.campos) };
    colecciones[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: razon, ownerModule: "auto", moduleWritesOnly: def.soloModulo === true })).id;
  }
  const tableros: string[] = [];
  for (const t of tablerosAuto(colecciones)) tableros.push((await createDashboard(tx, { areaId, name: t.nombre, definition: validateDashboard(t.definicion), reason: razon })).id);
  return { colecciones, tableros };
}

async function ahora(ctx: ActionContext, areaId: string, hoyPedido?: string) {
  return { datos: await leer(ctx.tx, areaId), hoy: hoyPedido ?? (await hoyDe(ctx.tx)) };
}

const candado = (ctx: ActionContext, clave: string) => ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [clave]);

/** El auto de la entrada; sin decirlo, el único que hay. */
function autoDe(datos: Datos, quien: string | undefined): Reg<AutoD> {
  if (quien === undefined) {
    if (datos.autos.length === 1) return datos.autos[0]!;
    throw new DomainError("invalido", datos.autos.length ? `hay ${datos.autos.length} autos: di cuál (${datos.autos.map((a) => a.d.nombre).join(", ")})` : "esta área aún no tiene autos: créalo con «definir_auto»");
  }
  return registroDe(datos.autos, quien, (d) => d.nombre, "un auto");
}

const sinNada = (cambios: object) => {
  if (!Object.keys(cambios).length) throw new DomainError("invalido", "no cambias nada: manda al menos un campo");
};
const sinGasto = z.boolean().default(false).describe("true: no deja ningún gasto (porque ya lo anotaste o no cuenta como gasto del auto).");
const gastoExistente = id.optional().describe("El id de un gasto que ya anotaste: se liga en vez de crear otro, y no se cuenta dos veces.");

/** Liga un gasto que ya estaba anotado a su servicio o trámite: el mismo auto y que no sea ya de otro. */
async function ligarGasto(ctx: ActionContext, datos: Datos, gasto: string, auto: string, campo: "servicio" | "tramite", destino: string, razon: string, lote: string): Promise<Reg<GastoD>> {
  const g = datos.gastos.find((x) => x.id === gasto);
  if (!g) throw new DomainError("no_existe", "ese gasto no está en esta área");
  if (g.d.auto !== auto) throw new DomainError("invalido", "ese gasto es de otro auto");
  const otro = g.d.servicio ?? g.d.tramite;
  if (otro && otro !== destino) throw new DomainError("invalido", "ese gasto ya está ligado a otro servicio o trámite");
  if (otro !== destino) await cambia(ctx.tx, datos, "gastos", g.id, g.version, { [campo]: destino }, razon, lote);
  return g;
}

const pesosONulo = (c: number | null): string | null => (c === null ? null : pesos(c));

// ---------- reglas de una carga ----------

interface DatosDeCarga {
  energia: string;
  cantidad: number | null;
  costo: number | null;
  km: number | null;
  bateria_ini: number | null;
  bateria_fin: number | null;
  km_bateria: number | null;
}

function comprobarCarga(a: AutoD, c: DatosDeCarga): void {
  const falla = (m: string) => {
    throw new DomainError("invalido", m);
  };
  const liquida = c.energia === "Gasolina" || c.energia === "Diésel";
  if (liquida && !usaCombustible(a)) falla(`«${c.energia}» no va con un auto ${a.motor}`);
  if (c.energia === "Gasolina" && a.motor === "Diésel") falla("un auto de motor Diésel no carga «Gasolina»");
  if (c.energia === "Diésel" && a.motor !== "Diésel") falla(`«Diésel» no va con un auto ${a.motor}`);
  if (!liquida && !usaElectricidad(a)) falla(`«${c.energia}» no va con un auto ${a.motor}`);
  if (c.bateria_ini !== null && c.bateria_fin !== null && c.bateria_fin < c.bateria_ini) falla("la batería terminó con menos de la que empezó: revisa los porcentajes");
  if (c.km_bateria !== null && !esEnchufable(a)) falla("«km_bateria» solo es para híbridos enchufables");
  if ((c.bateria_ini !== null || c.bateria_fin !== null) && liquida) falla("los porcentajes de batería son de una carga eléctrica");
  const kwh = kwhDeCarga({ ...fantasma, ...c } as never, a).valor;
  if (c.cantidad === null && kwh === null) falla(liquida ? "falta cuántos litros cargaste" : "falta cuántos kWh cargaste (o la batería al empezar y al terminar, con la capacidad del auto, para calcularlos)");
  if (c.cantidad !== null && c.cantidad <= 0) falla("la cantidad debe ser mayor que cero");
  if (c.costo === null && costoDeCarga({ ...fantasma, ...c } as never, a).centavos === null) falla(c.energia === "Carga en casa" ? "falta el costo: anótalo o define la tarifa de luz del auto para calcularlo" : "falta el costo (si fue gratis, anota 0)");
}
const fantasma = { id: "", auto: "", fecha: "", lleno: false, falto: false, moneda: "MXN" };

const camposDeCarga = {
  energia: z.enum(ENERGIAS),
  cantidad: z.number().positive().max(5000).describe("Litros (gasolina o diésel) o kWh (carga eléctrica), con decimales."),
  costo: monto.describe("Lo que costó en total, en pesos. 0 si fue gratis. En casa, sin costo se calcula con la tarifa de luz del auto."),
  km: km.describe("Lo que marca el tablero, en kilómetros."),
  lleno: z.boolean().describe("Llenaste el tanque. El rendimiento solo se calcula entre dos tanques llenos."),
  bateria_ini: z.number().int().min(0).max(100).describe("% de batería al empezar."),
  bateria_fin: z.number().int().min(0).max(100).describe("% de batería al terminar."),
  lugar: textoOpcional,
  minutos: z.number().int().min(1).max(1440),
  falto: z.boolean().describe("Me faltó anotar una carga antes: rompe el intervalo para el rendimiento."),
  km_bateria: z.number().min(0).max(5000).describe("Solo enchufables: km hechos con batería desde la carga anterior."),
  nota: notaTexto,
};

const salidaCarga = z.object({
  carga: id,
  version: z.number().int(),
  repetido: z.boolean(),
  auto: id,
  auto_nombre: z.string(),
  fecha: z.string(),
  energia: z.string(),
  cantidad: z.number().nullable(),
  costo: z.string().nullable(),
  costo_estimado: z.boolean().describe("true si el costo salió de kWh × tarifa de luz y no de lo anotado."),
  kwh_estimados: z.boolean(),
  moneda: z.string(),
  rinde: z.object({ km: z.number(), km_por_l: z.number().nullable(), kwh_100km: z.number().nullable(), por_km: z.string().nullable() }).nullable().describe("Lo que rindió el intervalo que cierra esta carga; null si no cierra uno."),
  porque: z.string().nullable().describe("Por qué no hay rendimiento, en una frase."),
  alcance: z.object({ km: z.number(), por_km: z.string().nullable() }).nullable().describe("Carga eléctrica con gasto de referencia: kilómetros que alcanza (estimado) y lo que cuesta cada uno."),
  gasto_sugerido: z.object({ concepto: z.string(), monto: z.string(), moneda: z.string(), fecha: z.string(), huella: z.string() }).nullable(),
  avisos: aviso,
  ...salidaPrueba,
});

async function respuestaDeCarga(ctx: ActionContext, areaId: string, auto: string, cargaId: string, repetido: boolean, hoy: string) {
  const datos = await leer(ctx.tx, areaId);
  const a = datos.autos.find((x) => x.id === auto)!;
  const c = datos.cargas.find((x) => x.id === cargaId)!;
  const f: FichaDeCarga = fichaDeCarga(datos, a, cargaId);
  const { rinde, ignorado, alcance } = alAnotarCarga(datos, a, cargaId);
  const propias = datos.cargas.map((x) => x.d).filter((x) => x.auto === auto);
  const raras = [...(usaCombustible(a.d) ? intervalosDeCombustible(propias, a.d).anomalias : []), ...(usaElectricidad(a.d) ? intervalosElectricos(propias, a.d).anomalias : [])].filter((x) => x.carga === cargaId);
  const avisos: string[] = [];
  for (const r of raras) avisos.push(`el kilometraje (${r.km}) ${r.tipo === "baja" ? "es menor que" : "es igual a"} el de la carga anterior (${r.antes}): ese intervalo no cuenta`);
  if (c.d.fecha > hoy) avisos.push("la fecha todavía no llega");
  let porque: string | null = null;
  if (!rinde) {
    const liquida = c.d.energia === "Gasolina" || c.d.energia === "Diésel";
    if (ignorado) porque = ignorado;
    else if (c.d.km === null) porque = "falta el kilometraje del tablero";
    else if (esEnchufable(a.d) && !liquida) porque = "en un enchufable, la electricidad se cuenta con los km con batería de cada carga";
    else if (liquida && !c.d.lleno) porque = "el rendimiento se calcula entre dos tanques llenos: marca «lleno» cuando llenes el tanque";
    else porque = liquida ? "es el primer tanque lleno con kilómetros: el rendimiento sale desde el siguiente" : "es la primera carga con kilómetros: el rendimiento sale desde la siguiente";
  }
  const sugerido = f.costo === null ? null : { concepto: `${c.d.energia}, ${a.d.nombre}`, monto: pesos(f.costo), moneda: c.d.moneda, fecha: c.d.fecha, huella: `auto|carga|${cargaId}` };
  return enPesos({ carga: cargaId, version: c.version, repetido, auto, auto_nombre: a.d.nombre, fecha: c.d.fecha, energia: c.d.energia, cantidad: c.d.cantidad, costo: f.costo, costo_estimado: f.costo_estimado, kwh_estimados: f.kwh_estimados, moneda: c.d.moneda, rinde, porque, alcance, gasto_sugerido: sugerido, avisos }) as z.input<typeof salidaCarga>;
}

export const acciones: ActionDef[] = [
  defineAction({
    id: "auto.crear_auto",
    descripcion: "Crea un área de Auto en un espacio, con sus colecciones (autos, placas, cargas, gastos, servicios y trámites) y sus tableros. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Auto"), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Auto", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      return { area: nueva.id, ...(await sembrar(tx, nueva.id, e.motivo)) };
    },
  }),

  defineAction({
    id: "auto.actualizar_auto",
    descripcion: "Pone al día los tableros de un área de Auto con los de la versión actual: los que nadie editó se reemplazan, los editados se conservan y el nuevo se añade aparte como «(nuevo)», y los que faltan se crean. No toca datos.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area, motivo, automatico }),
    salida: z.object({ reemplazados: z.array(z.string()), anadidos: z.array(z.string()), conservados: z.array(z.string()) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    ejecutar: async ({ tx }, e) => ponerAlDia(tx, e.area, e.motivo, e.automatico),
  }),

  defineAction({
    id: "auto.resumen_auto",
    descripcion:
      "La portada de todos los autos del área, ya calculada: por auto, su kilometraje, lo del mes (kilómetros, lo gastado por concepto, costo por km y de solo energía) y cuánto rinde (km/L, kWh cada 100 km, y en un enchufable cuántos km fueron con gasolina y cuántos con batería), y de todos, lo que sigue (servicios y trámites por fecha o por kilómetros) y el total del mes por moneda. Lo que no se puede calcular viene null con su «porque». Con una llave no trae la placa: está en «ficha_auto».",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      campos: z.array(z.enum(["autos", "lo_que_sigue", "mes_total"])).optional().describe("Solo estas partes: cuesta menos."),
      hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha."),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area, e.hoy);
      const r = calcularResumen(datos, hoy, ctx.keyId === undefined) as unknown as Record<string, unknown>;
      const pedido = e.campos ? Object.fromEntries([["hoy", r.hoy], ["mes", r.mes], ["moneda_principal", r.moneda_principal], ...e.campos.map((k) => [k, r[k]])]) : r;
      return { ...(enPesos(pedido) as Record<string, unknown>), placas_visibles: ctx.keyId === undefined };
    },
  }),

  defineAction({
    id: "auto.ficha_auto",
    descripcion:
      "Todo de un auto: sus datos (con la placa, que es un dato personal: pídela solo si hace falta), su kilometraje, el mes y el mes pasado, cuánto rinde, sus servicios con lo que sigue de cada uno, sus trámites (pendientes, los que no le tocan y el último pagado) con los días que faltan, y sus últimas cargas con el rendimiento de cada una y sus últimos gastos.",
    permiso: "leer",
    entrada: z.strictObject({ area, auto: autoRef.optional().describe("Sin él, el único auto del área."), recientes: z.number().int().min(1).max(200).default(20).describe("Cuántas cargas y gastos recientes."), hoy: fecha.optional() }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, auto: "Norvia Alba" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area, e.hoy);
      return enPesos(calcularFicha(datos, autoDe(datos, e.auto), hoy, e.recientes)) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "auto.validar_auto",
    descripcion: "Revisa Auto y avisa de lo raro sin cambiar nada: kilometrajes que bajan o se repiten, intervalos de rendimiento que no cuentan y por qué, cargas sin costo, energía que el motor no usa, servicios sin última vez, trámites sin fecha o vencidos, falta de capacidad de batería o de gasto de referencia.",
    permiso: "leer",
    entrada: z.strictObject({ area }),
    salida: z.object({ errores: z.array(z.object({ mensaje: z.string(), registro: id.optional() })), avisos: z.array(z.object({ mensaje: z.string(), registro: id.optional() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area);
      return validarDatos(datos, hoy);
    },
  }),

  defineAction({
    id: "auto.ver_tablero_auto",
    descripcion: "Un tablero de Auto con lo que pinta cada bloque, calculado en el momento desde quien lo pide (incluye los bloques que leen el resumen). Nunca trae la placa.",
    permiso: "leer",
    entrada: z.strictObject({ tablero: id, hoy: fecha.optional() }),
    salida: z.object({ tablero: id, nombre: z.string(), version: z.number().int(), definicion: z.record(z.string(), z.unknown()), datos: z.record(z.string(), z.looseObject({ estado: z.string() })) }),
    area: async ({ tx }, e) => (await tx.query("select area_id from dashboards where id = $1", [e.tablero])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ tablero: e.tablero }),
    ejecutar: async ({ tx }, e) => (await verTablero(tx, e.tablero, e.hoy)) as never,
  }),

  // ---------- los autos ----------

  defineAction({
    id: "auto.definir_auto",
    descripcion:
      "Crea un auto o cambia uno: nombre o apodo, marca, modelo, versión, año, tipo, motor, color, foto (https), capacidad del tanque (L) y de la batería (kWh), gasto de referencia (kWh cada 100 km, para estimar), tarifa de luz en casa, desde cuándo lo tienes, moneda (MXN o USD) y su placa (número, texto de la franja, fondo, color de la franja y posición). Sin «auto» crea uno (pide nombre y motor; si ya hay uno con ese nombre, no lo repite). Con «auto» cambia solo lo que mandas; con null quitas lo que no necesita; «placa: null» quita la placa. La placa es un dato personal: se guarda aparte y solo la devuelve «ficha_auto». La moneda no se cambia si el auto ya tiene gastos.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      auto: autoRef.optional().describe("El auto a cambiar; sin él, se crea uno."),
      nombre: texto.optional(),
      marca: textoOpcional.nullable().optional(),
      modelo: textoOpcional.nullable().optional(),
      variante: textoOpcional.nullable().optional().describe("La versión: «Confort 2.0»."),
      anio: z.number().int().min(1950).max(2100).nullable().optional(),
      tipo: z.enum(TIPOS).nullable().optional(),
      motor: z.enum(MOTORES).optional(),
      color: z.enum(COLORES).nullable().optional(),
      foto: z.string().trim().max(2000).nullable().optional().describe("La dirección https de la imagen misma; Nodo la baja una vez. null la quita."),
      tanque_l: z.number().positive().max(500).nullable().optional(),
      bateria_kwh: z.number().positive().max(500).nullable().optional(),
      consumo_ref: z.number().positive().max(100).nullable().optional().describe("kWh cada 100 km que la persona espera del auto: solo para estimar km con batería y lo que alcanza una carga."),
      tarifa_luz: monto.nullable().optional().describe("Lo que paga por kWh en casa, en pesos (3.00)."),
      desde: fecha.nullable().optional(),
      moneda: moneda.optional(),
      nota: notaTexto.nullable().optional(),
      placa: z
        .strictObject({
          numero: z.string().trim().min(1).max(20).optional(),
          franja: z.string().trim().min(1).max(30).nullable().optional(),
          fondo: z.enum(FONDOS_DE_PLACA).nullable().optional(),
          color_franja: z.enum(FRANJAS).nullable().optional(),
          posicion: z.enum(POSICIONES).nullable().optional(),
        })
        .nullable()
        .optional(),
      version,
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ auto: id, version: z.number().int(), creado: z.boolean(), repetido: z.boolean(), cambios: z.array(z.string()), con_placa: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Norvia Alba", motor: "Gasolina" as const, moneda: "MXN" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      if (e.foto != null && !isHttpsUrl(e.foto)) throw new DomainError("invalido", "«foto» es la dirección https de la imagen, completa y sin espacios");
      const campos: Record<string, unknown> = {};
      for (const k of ["nombre", "marca", "modelo", "variante", "anio", "tipo", "motor", "color", "foto", "tanque_l", "bateria_kwh", "consumo_ref", "desde", "moneda", "nota"] as const) if (e[k] !== undefined) campos[k] = e[k];
      if (e.tarifa_luz !== undefined) campos.tarifa_luz = e.tarifa_luz === null ? null : centavos(e.tarifa_luz, "tarifa_luz");
      let datos: Datos;
      let reg: Reg<AutoD> | undefined;
      let creado = false;
      let repetido = false;
      let version_ = 0;
      if (e.auto === undefined) {
        await candado(ctx, `auto:definir:${e.area}:${normalizeConcept(e.nombre ?? "")}`);
        datos = await leer(ctx.tx, e.area);
        if (e.nombre === undefined || e.motor === undefined) throw new DomainError("invalido", "para crear un auto manda «nombre» y «motor»");
        reg = datos.autos.find((a) => normalizeConcept(a.d.nombre) === normalizeConcept(e.nombre!));
        if (reg) repetido = true;
        else {
          const hecho = await alta(ctx.tx, datos, "autos", { moneda: "MXN", ...campos }, e.motivo, { huella: e.huella });
          creado = !hecho.repeated;
          repetido = hecho.repeated;
          version_ = hecho.record.version;
          reg = { id: hecho.recordId, version: version_, d: undefined as never };
        }
      } else {
        const previo = autoDe(await leer(ctx.tx, e.area), e.auto);
        await bloquear(ctx.tx, previo.id);
        datos = await leer(ctx.tx, e.area);
        reg = datos.autos.find((a) => a.id === previo.id)!;
        if (e.moneda !== undefined && e.moneda !== reg.d.moneda && (datos.cargas.some((c) => c.d.auto === reg!.id && c.d.costo !== null) || datos.gastos.some((g) => g.d.auto === reg!.id) || datos.tramites.some((t) => t.d.auto === reg!.id && t.d.costo !== null))) throw new DomainError("invalido", "el auto ya tiene gastos en su moneda: no se cambia (se mezclarían monedas)");
        if (e.nombre !== undefined && normalizeConcept(e.nombre) !== normalizeConcept(reg.d.nombre) && datos.autos.some((a) => a.id !== reg!.id && normalizeConcept(a.d.nombre) === normalizeConcept(e.nombre!))) throw new DomainError("invalido", `ya hay otro auto que se llama «${e.nombre}»`);
        if (Object.keys(campos).length) {
          const hecho = await cambia(ctx.tx, datos, "autos", reg.id, e.version ?? reg.version, campos, e.motivo);
          version_ = hecho.record.version;
        } else {
          if (e.placa === undefined) sinNada({});
          version_ = reg.version;
        }
      }
      const cambios = Object.keys(campos);
      let conPlaca = false;
      // un auto que ya estaba no se toca: ni sus datos ni su placa
      if (e.placa !== undefined && reg && !repetido) {
        const fresco = await leer(ctx.tx, e.area);
        const previa = fresco.placas.find((p) => p.d.auto === reg!.id);
        if (e.placa === null) {
          if (previa) await archiva(ctx.tx, fresco, "placas", previa.id, previa.version, e.motivo, randomUUID());
          cambios.push("placa");
        } else {
          const parte: Record<string, unknown> = {};
          for (const k of ["numero", "franja", "fondo", "color_franja", "posicion"] as const) if (e.placa[k] !== undefined) parte[k] = e.placa[k];
          if (previa) {
            if (Object.keys(parte).length) await cambia(ctx.tx, fresco, "placas", previa.id, previa.version, parte, e.motivo);
          } else {
            if (typeof parte.numero !== "string") throw new DomainError("invalido", "para guardar la placa manda su «numero»");
            await alta(ctx.tx, fresco, "placas", { auto: reg.id, ...parte }, e.motivo);
          }
          cambios.push("placa");
          conPlaca = true;
        }
      } else if (reg) conPlaca = (await leer(ctx.tx, e.area)).placas.some((p) => p.d.auto === reg!.id);
      return { auto: reg!.id, version: version_ || reg!.version, creado, repetido, cambios, con_placa: conPlaca };
    },
  }),

  defineAction({
    id: "auto.archivar_auto",
    descripcion: "Archiva un auto con todo lo suyo (placa, cargas, gastos, servicios y trámites) en una sola operación, con un «lote» que «deshacer_carga» devuelve entero. Nada se borra.",
    permiso: "datos",
    dinero: true,
    prueba: true,
    entrada: z.strictObject({ area, auto: autoRef, motivo, prueba }),
    salida: z.object({ auto: id, lote: id, archivados: z.record(z.string(), z.number().int()), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, auto: "Norvia Alba", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const previo = autoDe(await leer(ctx.tx, e.area), e.auto);
      await bloquear(ctx.tx, previo.id);
      const datos = await leer(ctx.tx, e.area);
      const reg = datos.autos.find((a) => a.id === previo.id)!;
      const lote = randomUUID();
      const archivados: Record<string, number> = {};
      // lo que cuelga del auto primero: la base no deja un auto archivado con cosas vivas apuntándole
      for (const [clave, lista] of [["gastos", datos.gastos], ["cargas", datos.cargas], ["servicios", datos.servicios], ["tramites", datos.tramites], ["placas", datos.placas]] as const) {
        const suyos = (lista as Reg<{ auto: string }>[]).filter((r) => r.d.auto === reg.id);
        for (const r of suyos) await archiva(ctx.tx, datos, clave, r.id, r.version, e.motivo, lote);
        archivados[clave] = suyos.length;
      }
      await archiva(ctx.tx, datos, "autos", reg.id, reg.version, e.motivo, lote);
      return { auto: reg.id, lote, archivados };
    },
  }),

  // ---------- las cargas ----------

  defineAction({
    id: "auto.anotar_carga",
    descripcion:
      "Anota una carga de gasolina, diésel, de electricidad en casa o pública, con la cantidad (litros o kWh con decimales), lo que costó, los kilómetros del tablero y si llenaste el tanque. En casa, con la batería al empezar y al terminar (y la capacidad del auto) los kWh se calculan solos (estimados) y, sin costo, se calcula con la tarifa de luz del auto (estimado). Responde lo que rindió el intervalo que cierra esta carga (km/L o kWh cada 100 km, y lo que costó cada km), o por qué no hay, lo que alcanza una carga eléctrica (con el gasto de referencia) y un «gasto_sugerido»; con «finanzas» lo lleva a Finanzas, conectado. «falto: true» (me faltó anotar una carga antes) rompe el intervalo. Un kilometraje que baja o se repite se guarda pero ese intervalo no cuenta, y se avisa.",
    permiso: "datos",
    dinero: true,
    prueba: true,
    entrada: z.strictObject({
      area,
      auto: autoRef.optional().describe("Sin él, el único auto del área."),
      fecha: fecha.optional(),
      energia: camposDeCarga.energia,
      cantidad: camposDeCarga.cantidad.optional(),
      costo: camposDeCarga.costo.optional(),
      km: camposDeCarga.km.optional(),
      lleno: camposDeCarga.lleno.default(false),
      bateria_ini: camposDeCarga.bateria_ini.optional(),
      bateria_fin: camposDeCarga.bateria_fin.optional(),
      lugar: camposDeCarga.lugar.optional(),
      minutos: camposDeCarga.minutos.optional(),
      falto: camposDeCarga.falto.default(false),
      km_bateria: camposDeCarga.km_bateria.optional(),
      nota: camposDeCarga.nota.optional(),
      huella,
      motivo,
      prueba,
    }),
    salida: salidaCarga,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, auto: "Norvia Alba", energia: "Gasolina" as const, cantidad: 25, costo: "600.00", km: 31650, lleno: true, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area);
      const a = autoDe(datos, e.auto);
      const c: DatosDeCarga = { energia: e.energia, cantidad: e.cantidad ?? null, costo: e.costo !== undefined ? centavos(e.costo, "costo", true) : null, km: e.km ?? null, bateria_ini: e.bateria_ini ?? null, bateria_fin: e.bateria_fin ?? null, km_bateria: e.km_bateria ?? null };
      comprobarCarga(a.d, c);
      const liquida = e.energia === "Gasolina" || e.energia === "Diésel";
      const data: Record<string, unknown> = { auto: a.id, fecha: e.fecha ?? hoy, energia: e.energia, lleno: liquida ? e.lleno : false, falto: e.falto, moneda: a.d.moneda };
      for (const [k, v] of Object.entries({ cantidad: c.cantidad, costo: c.costo, km: c.km, bateria_ini: c.bateria_ini, bateria_fin: c.bateria_fin, km_bateria: c.km_bateria, lugar: e.lugar, minutos: e.minutos, nota: e.nota })) if (v !== null && v !== undefined) data[k] = v;
      const hecho = await alta(ctx.tx, datos, "cargas", data, e.motivo, { huella: e.huella });
      return respuestaDeCarga(ctx, e.area, a.id, hecho.recordId, hecho.repeated, hoy);
    },
  }),

  defineAction({
    id: "auto.corregir_carga",
    descripcion: "Corrige una carga ya anotada: solo cambia lo que mandas; con null quitas lo que no necesita. Se vuelven a comprobar las reglas de una carga y responde lo mismo que «anotar_carga», con el rendimiento ya recalculado.",
    permiso: "datos",
    dinero: true,
    prueba: true,
    entrada: z.strictObject({
      area,
      carga: id.describe("La carga que se corrige (su id)."),
      fecha: fecha.optional(),
      energia: camposDeCarga.energia.optional(),
      cantidad: camposDeCarga.cantidad.nullable().optional(),
      costo: camposDeCarga.costo.nullable().optional(),
      km: camposDeCarga.km.nullable().optional(),
      lleno: camposDeCarga.lleno.optional(),
      bateria_ini: camposDeCarga.bateria_ini.nullable().optional(),
      bateria_fin: camposDeCarga.bateria_fin.nullable().optional(),
      lugar: camposDeCarga.lugar.nullable().optional(),
      minutos: camposDeCarga.minutos.nullable().optional(),
      falto: camposDeCarga.falto.optional(),
      km_bateria: camposDeCarga.km_bateria.nullable().optional(),
      nota: camposDeCarga.nota.nullable().optional(),
      version,
      motivo,
      prueba,
    }),
    salida: salidaCarga,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, carga: e.registro, km: 31660, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const previa = (await leer(ctx.tx, e.area)).cargas.find((c) => c.id === e.carga);
      if (!previa) throw new DomainError("no_existe", "esa carga no está en esta área");
      await bloquear(ctx.tx, previa.id);
      const datos = await leer(ctx.tx, e.area);
      const r = datos.cargas.find((c) => c.id === e.carga)!;
      const a = datos.autos.find((x) => x.id === r.d.auto);
      if (!a) throw new DomainError("no_existe", "el auto de esa carga ya no está");
      const patch: Record<string, unknown> = {};
      for (const k of ["fecha", "energia", "cantidad", "km", "lleno", "bateria_ini", "bateria_fin", "lugar", "minutos", "falto", "km_bateria", "nota"] as const) if (e[k] !== undefined) patch[k] = e[k];
      if (e.costo !== undefined) patch.costo = e.costo === null ? null : centavos(e.costo, "costo", true);
      sinNada(patch);
      const unida = { ...r.d, ...patch } as typeof r.d;
      comprobarCarga(a.d, unida);
      const hecho = await cambia(ctx.tx, datos, "cargas", r.id, e.version ?? r.version, patch, e.motivo);
      return respuestaDeCarga(ctx, e.area, a.id, r.id, false, await hoyDe(ctx.tx)).then((x) => ({ ...x, version: hecho.record.version }));
    },
  }),

  // ---------- gastos, servicios y trámites ----------

  defineAction({
    id: "auto.anotar_gasto_auto",
    descripcion: "Anota un gasto del auto que no es una carga: lavado, estacionamiento, casetas, reparación, servicio, seguro, verificación, tenencia, multa u otro, con su costo, la fecha y, si la sabes, el kilometraje. Responde un «gasto_sugerido» y, con «finanzas», lo lleva allá conectado. Un servicio o un trámite que se cumple con «hacer_servicio» o «cumplir_tramite» ya deja su gasto: no lo anotes también aquí.",
    permiso: "datos",
    dinero: true,
    prueba: true,
    entrada: z.strictObject({ area, auto: autoRef.optional(), fecha: fecha.optional(), que: z.enum(QUE_GASTOS), costo: monto, km: km.optional(), nota: notaTexto.optional(), huella, motivo, prueba }),
    salida: z.object({
      gasto: id,
      version: z.number().int(),
      repetido: z.boolean(),
      auto: id,
      auto_nombre: z.string(),
      fecha: z.string(),
      que: z.string(),
      costo: z.string(),
      moneda: z.string(),
      gasto_sugerido: z.object({ concepto: z.string(), monto: z.string(), moneda: z.string(), fecha: z.string(), huella: z.string() }),
      avisos: aviso,
      ...salidaPrueba,
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, auto: "Norvia Alba", que: "Lavado" as const, costo: "120.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area);
      const a = autoDe(datos, e.auto);
      const dia = e.fecha ?? hoy;
      const c = centavos(e.costo, "costo");
      const data: Record<string, unknown> = { auto: a.id, fecha: dia, que: e.que, costo: c, moneda: a.d.moneda, ...(e.km !== undefined ? { km: e.km } : {}), ...(e.nota ? { nota: e.nota } : {}) };
      const hecho = await alta(ctx.tx, datos, "gastos", data, e.motivo, { huella: e.huella });
      const avisos: string[] = [];
      const antes = lecturasDeKm(a.id, datos.cargas.map((x) => x.d), datos.gastos.map((x) => x.d), datos.servicios.map((x) => x.d)).filter((l) => l.fecha < dia).at(-1);
      if (e.km !== undefined && antes && e.km < antes.km) avisos.push(`el kilometraje (${e.km}) es menor que el del ${antes.fecha} (${antes.km}): no cuenta para los kilómetros del mes`);
      if (dia > hoy) avisos.push("la fecha todavía no llega");
      return { gasto: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated, auto: a.id, auto_nombre: a.d.nombre, fecha: dia, que: e.que, costo: pesos(c), moneda: a.d.moneda, gasto_sugerido: { concepto: `${e.que}, ${a.d.nombre}`, monto: pesos(c), moneda: a.d.moneda, fecha: dia, huella: `auto|gasto|${hecho.recordId}` }, avisos };
    },
  }),

  defineAction({
    id: "auto.definir_servicio",
    descripcion:
      "Crea o cambia un servicio de un auto (cambio de aceite, rotar llantas, líquido de frenos…): cada cuántos km y/o cada cuántos meses, y cuándo y con cuántos km se hizo la última vez. Sin «servicio» crea uno (pide «auto», «que» y al menos «cada_km» o «cada_meses»; si ya hay uno activo con ese nombre en ese auto, no lo repite). Con «servicio» (su nombre o su id) cambia solo lo que mandas; «activo: false» lo apaga. Responde lo que sigue: por kilómetros o por fecha, lo que ocurra primero; si la fecha sale del ritmo de los últimos 90 días, es estimada.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      auto: autoRef.optional().describe("De qué auto. Para crear es obligatorio salvo que el área tenga uno solo; al cambiar sirve para distinguir servicios con el mismo nombre."),
      servicio: texto.optional().describe("El servicio a cambiar (su nombre o su id); sin él, se crea uno."),
      que: texto.optional(),
      cada_km: z.number().int().min(1).max(1_000_000).nullable().optional(),
      cada_meses: z.number().int().min(1).max(240).nullable().optional(),
      ultimo_fecha: fecha.nullable().optional(),
      ultimo_km: km.nullable().optional(),
      activo: z.boolean().optional(),
      nota: notaTexto.nullable().optional(),
      version,
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ servicio: id, version: z.number().int(), creado: z.boolean(), repetido: z.boolean(), cambios: z.array(z.string()), siguiente: z.record(z.string(), z.unknown()).nullable(), porque: z.string().nullable(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, auto: "Norvia Alba", que: "Cambio de aceite", cada_km: 10000, cada_meses: 12, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const campos: Record<string, unknown> = {};
      for (const k of ["que", "cada_km", "cada_meses", "ultimo_fecha", "ultimo_km", "activo", "nota"] as const) if (e[k] !== undefined) campos[k] = e[k];
      let id_: string;
      let version_: number;
      let creado = false;
      let repetido = false;
      if (e.servicio === undefined) {
        const datos0 = await leer(ctx.tx, e.area);
        const a = autoDe(datos0, e.auto);
        await candado(ctx, `auto:servicio:${a.id}:${normalizeConcept(e.que ?? "")}`);
        const datos = await leer(ctx.tx, e.area);
        if (e.que === undefined) throw new DomainError("invalido", "para crear un servicio manda «que»");
        if ((e.cada_km ?? null) === null && (e.cada_meses ?? null) === null) throw new DomainError("invalido", "un servicio dice cada cuántos km o cada cuántos meses toca: manda «cada_km» o «cada_meses»");
        const ya = datos.servicios.find((s) => s.d.auto === a.id && s.d.activo && normalizeConcept(s.d.que) === normalizeConcept(e.que!));
        if (ya) {
          id_ = ya.id;
          version_ = ya.version;
          repetido = true;
        } else {
          const hecho = await alta(ctx.tx, datos, "servicios", { activo: true, ...campos, auto: a.id }, e.motivo, { huella: e.huella });
          id_ = hecho.recordId;
          version_ = hecho.record.version;
          creado = !hecho.repeated;
          repetido = hecho.repeated;
        }
      } else {
        const datos0 = await leer(ctx.tx, e.area);
        const lista = e.auto === undefined ? datos0.servicios : datos0.servicios.filter((s) => s.d.auto === autoDe(datos0, e.auto).id);
        const previo = registroDe(lista, e.servicio, (d) => d.que, "un servicio");
        await bloquear(ctx.tx, previo.id);
        const datos = await leer(ctx.tx, e.area);
        const s = datos.servicios.find((x) => x.id === previo.id)!;
        sinNada(campos);
        const unido = { ...s.d, ...campos } as ServicioD;
        if (unido.cada_km === null && unido.cada_meses === null) throw new DomainError("invalido", "un servicio no puede quedarse sin «cada_km» ni «cada_meses»");
        const hecho = await cambia(ctx.tx, datos, "servicios", s.id, e.version ?? s.version, campos, e.motivo);
        id_ = s.id;
        version_ = hecho.record.version;
      }
      const datos = await leer(ctx.tx, e.area);
      const s = datos.servicios.find((x) => x.id === id_)!;
      const lecturas = lecturasDeKm(s.d.auto, datos.cargas.map((x) => x.d), datos.gastos.map((x) => x.d), datos.servicios.map((x) => x.d));
      const { siguiente, porque } = siguienteServicio(s.d, lecturas, await hoyDe(ctx.tx));
      return { servicio: id_, version: version_, creado, repetido, cambios: Object.keys(campos), siguiente: siguiente as Record<string, unknown> | null, porque };
    },
  }),

  defineAction({
    id: "auto.hacer_servicio",
    descripcion:
      "Marca un servicio como hecho: deja como última vez la fecha (por omisión hoy) y el kilometraje (por omisión la última lectura del auto) y responde cuándo toca el siguiente. Con «costo» deja también el gasto del servicio en los gastos del auto, una sola vez (con huella por servicio y fecha), y no hay que anotarlo otra vez con «anotar_gasto_auto»; si ya lo anotaste, manda su id en «gasto» (se liga, no se duplica) o «sin_gasto: true». Si ya estaba hecho ese día con esos km, no escribe nada. Responde un «gasto_sugerido» y, con «finanzas», lo lleva allá conectado.",
    permiso: "datos",
    dinero: true,
    prueba: true,
    entrada: z.strictObject({ area, servicio: texto.describe("El servicio: su nombre o su id."), auto: autoRef.optional().describe("Para distinguir servicios con el mismo nombre."), fecha: fecha.optional(), km: km.optional().describe("Los km del tablero al hacerlo; sin ellos, la última lectura del auto."), costo: monto.optional().describe("Lo que costó. Deja también el gasto."), gasto: gastoExistente, sin_gasto: sinGasto, nota: notaTexto.optional(), motivo, prueba }),
    salida: z.object({
      servicio: id,
      version: z.number().int(),
      que: z.string(),
      ya_estaba: z.boolean(),
      ultimo_fecha: z.string(),
      ultimo_km: z.number().nullable(),
      km_de: z.enum(["tablero", "ultima_lectura", "sin_dato"]),
      gasto: id.nullable(),
      gasto_sugerido: z.object({ concepto: z.string(), monto: z.string(), moneda: z.string(), fecha: z.string(), huella: z.string() }).nullable(),
      siguiente: z.record(z.string(), z.unknown()).nullable(),
      porque: z.string().nullable(),
      lote: id.nullable(),
      ...salidaPrueba,
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, servicio: "Cambio de aceite", auto: "Norvia Alba", costo: "1500.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos0 = await leer(ctx.tx, e.area);
      const lista = e.auto === undefined ? datos0.servicios : datos0.servicios.filter((s) => s.d.auto === autoDe(datos0, e.auto).id);
      const previo = registroDe(lista, e.servicio, (d) => d.que, "un servicio");
      await bloquear(ctx.tx, previo.id);
      const datos = await leer(ctx.tx, e.area);
      const s = datos.servicios.find((x) => x.id === previo.id)!;
      const a = datos.autos.find((x) => x.id === s.d.auto);
      if (!a) throw new DomainError("no_existe", "el auto de ese servicio ya no está");
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const lecturas = lecturasDeKm(a.id, datos.cargas.map((x) => x.d), datos.gastos.map((x) => x.d), datos.servicios.map((x) => x.d));
      const kmDe = e.km !== undefined ? "tablero" : lecturas.length ? "ultima_lectura" : "sin_dato";
      const kmHecho = e.km ?? lecturas.at(-1)?.km ?? null;
      if (e.gasto && e.sin_gasto) throw new DomainError("invalido", "«gasto» y «sin_gasto» se contradicen: manda uno");
      if ((e.gasto || e.sin_gasto) && e.costo !== undefined) throw new DomainError("invalido", "con «gasto» o «sin_gasto» no mandes «costo»: el gasto ya tiene el suyo");
      const costo = e.costo !== undefined ? centavos(e.costo, "costo") : null;
      const ya = s.d.ultimo_fecha === dia && s.d.ultimo_km === kmHecho && (costo === null || datos.gastos.some((g) => g.d.servicio === s.id && g.d.fecha === dia)) && (!e.gasto || datos.gastos.find((g) => g.id === e.gasto)?.d.servicio === s.id);
      const lote = randomUUID();
      let gastoId: string | null = datos.gastos.find((g) => g.d.servicio === s.id && g.d.fecha === dia)?.id ?? null;
      let version_ = s.version;
      if (!ya) {
        const hecho = await cambia(ctx.tx, datos, "servicios", s.id, s.version, { ultimo_fecha: dia, ultimo_km: kmHecho, ...(e.nota ? { nota: e.nota } : {}) }, e.motivo, lote);
        version_ = hecho.record.version;
        if (e.gasto) gastoId = (await ligarGasto(ctx, datos, e.gasto, a.id, "servicio", s.id, e.motivo, lote)).id;
        else if (costo !== null && !gastoId) gastoId = (await alta(ctx.tx, datos, "gastos", { auto: a.id, fecha: dia, que: "Servicio", costo, moneda: a.d.moneda, servicio: s.id, nota: s.d.que, ...(kmHecho !== null ? { km: kmHecho } : {}) }, e.motivo, { huella: `auto|servicio|${s.id}|${dia}`, lote })).recordId;
      }
      const fresco = await leer(ctx.tx, e.area);
      const nuevo = fresco.servicios.find((x) => x.id === s.id)!;
      const { siguiente, porque } = siguienteServicio(nuevo.d, lecturasDeKm(a.id, fresco.cargas.map((x) => x.d), fresco.gastos.map((x) => x.d), fresco.servicios.map((x) => x.d)), dia);
      const g = gastoId && !e.gasto ? fresco.gastos.find((x) => x.id === gastoId) : null;
      return enPesos({ servicio: s.id, version: version_, que: s.d.que, ya_estaba: ya, ultimo_fecha: dia, ultimo_km: kmHecho, km_de: kmDe, gasto: gastoId, gasto_sugerido: g ? { concepto: `${s.d.que}, ${a.d.nombre}`, monto: pesos(g.d.costo), moneda: a.d.moneda, fecha: g.d.fecha, huella: `auto|gasto|${g.id}` } : null, siguiente, porque, lote: ya ? null : lote }) as never;
    },
  }),

  defineAction({
    id: "auto.definir_tramite",
    descripcion:
      "Crea o cambia un trámite de un auto (seguro, verificación, tenencia, licencia u otro): cuándo vence, cuánto cuesta, quién (la aseguradora o la dependencia) y una nota. Solo lo que la persona anota: Nodo no trae calendarios ni reglas oficiales de ningún estado. «estado» es «Pendiente» o «No le toca» (con «vence» se anota hasta cuándo no le toca); lo pagado se marca con «cumplir_tramite». Sin «tramite» crea uno (pide «auto» y «tipo»); con «tramite» (su id, o su tipo con «auto») cambia solo lo que mandas.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      auto: autoRef.optional().describe("De qué auto. Para crear es obligatorio salvo que el área tenga uno solo."),
      tramite: texto.optional().describe("El trámite a cambiar: su id, o su tipo («Seguro») con «auto». Sin él, se crea uno."),
      tipo: z.enum(TIPOS_DE_TRAMITE).optional(),
      nombre: textoOpcional.nullable().optional().describe("Cómo se llama si es «Otro» o «Licencia»."),
      vence: fecha.nullable().optional(),
      costo: monto.nullable().optional().describe("Lo que cuesta o costó, en pesos. Solo informa: lo gastado vive en los gastos del auto."),
      quien: textoOpcional.nullable().optional(),
      nota: notaTexto.nullable().optional(),
      estado: z.enum(["Pendiente", "No le toca"]).optional(),
      version,
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ tramite: id, version: z.number().int(), creado: z.boolean(), repetido: z.boolean(), cambios: z.array(z.string()), vence: z.string().nullable(), dias: z.number().int().nullable(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, auto: "Norvia Alba", tipo: "Seguro" as const, vence: "2027-01-15", quien: "Seguros Ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const campos: Record<string, unknown> = {};
      for (const k of ["tipo", "nombre", "vence", "quien", "nota", "estado"] as const) if (e[k] !== undefined) campos[k] = e[k];
      if (e.costo !== undefined) campos.costo = e.costo === null ? null : centavos(e.costo, "costo", true);
      let id_: string;
      let version_: number;
      let creado = false;
      let repetido = false;
      if (e.tramite === undefined) {
        const datos0 = await leer(ctx.tx, e.area);
        const a = autoDe(datos0, e.auto);
        await candado(ctx, `auto:tramite:${a.id}:${e.tipo}:${e.vence ?? ""}`);
        const datos = await leer(ctx.tx, e.area);
        if (e.tipo === undefined) throw new DomainError("invalido", "para crear un trámite manda «tipo»");
        const ya = datos.tramites.find((t) => t.d.auto === a.id && t.d.estado !== "Pagado" && t.d.tipo === e.tipo && (t.d.nombre ?? "") === (e.nombre ?? "") && t.d.vence === (e.vence ?? null));
        if (ya) {
          id_ = ya.id;
          version_ = ya.version;
          repetido = true;
        } else {
          const hecho = await alta(ctx.tx, datos, "tramites", { estado: "Pendiente", ...campos, auto: a.id, moneda: a.d.moneda }, e.motivo, { huella: e.huella });
          id_ = hecho.recordId;
          version_ = hecho.record.version;
          creado = !hecho.repeated;
          repetido = hecho.repeated;
        }
      } else {
        const previo = tramiteDe(await leer(ctx.tx, e.area), e.tramite, e.auto);
        await bloquear(ctx.tx, previo.id);
        const datos = await leer(ctx.tx, e.area);
        const t = datos.tramites.find((x) => x.id === previo.id)!;
        sinNada(campos);
        if (t.d.estado === "Pagado") throw new DomainError("invalido", "ese trámite ya está pagado: anota el siguiente como uno nuevo");
        const hecho = await cambia(ctx.tx, datos, "tramites", t.id, e.version ?? t.version, campos, e.motivo);
        id_ = t.id;
        version_ = hecho.record.version;
      }
      const t = (await leer(ctx.tx, e.area)).tramites.find((x) => x.id === id_)!;
      return { tramite: id_, version: version_, creado, repetido, cambios: Object.keys(campos), vence: t.d.vence, dias: diasParaVencer(t.d, await hoyDe(ctx.tx)) };
    },
  }),

  defineAction({
    id: "auto.cumplir_tramite",
    descripcion:
      "Marca un trámite como pagado o hecho (la fecha, por omisión hoy, y lo que costó) y, si dices cuándo vence el siguiente («siguiente_vence»), deja ese siguiente como pendiente con la fecha que diga la persona: Nodo no la calcula. Con «costo» deja también el gasto en los gastos del auto, una sola vez (con huella por trámite), y no hay que anotarlo otra vez con «anotar_gasto_auto»; si ya lo anotaste, manda su id en «gasto» (se liga, no se duplica) o «sin_gasto: true». El costo del trámite solo informa y nunca se suma dos veces. Si ya estaba pagado, no escribe nada. Responde un «gasto_sugerido» y, con «finanzas», lo lleva allá conectado.",
    permiso: "datos",
    dinero: true,
    prueba: true,
    entrada: z.strictObject({
      area,
      tramite: texto.describe("El trámite: su id, o su tipo («Seguro») con «auto»."),
      auto: autoRef.optional().describe("Para distinguir trámites del mismo tipo."),
      fecha: fecha.optional().describe("El día en que se hizo; por omisión, hoy."),
      costo: monto.optional().describe("Lo que costó; por omisión, el costo que el trámite ya traía. Deja también el gasto."),
      gasto: gastoExistente,
      sin_gasto: sinGasto,
      siguiente_vence: fecha.optional().describe("Cuándo vence el siguiente (la fecha que diga la persona); sin ella, no se deja siguiente."),
      siguiente_costo: monto.optional().describe("Lo que costó o se espera; solo informa."),
      nota: notaTexto.optional(),
      motivo,
      prueba,
    }),
    salida: z.object({
      tramite: id,
      version: z.number().int(),
      tipo: z.string(),
      ya_estaba: z.boolean(),
      cumplido_el: z.string().nullable(),
      costo: z.string().nullable(),
      gasto: id.nullable(),
      gasto_sugerido: z.object({ concepto: z.string(), monto: z.string(), moneda: z.string(), fecha: z.string(), huella: z.string() }).nullable(),
      siguiente: z.object({ tramite: id, vence: z.string(), dias: z.number().int() }).nullable(),
      lote: id.nullable(),
      ...salidaPrueba,
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tramite: "Seguro", auto: "Norvia Alba", costo: "12000.00", siguiente_vence: "2028-01-15", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const previo = tramiteDe(await leer(ctx.tx, e.area), e.tramite, e.auto);
      await bloquear(ctx.tx, previo.id);
      const datos = await leer(ctx.tx, e.area);
      const t = datos.tramites.find((x) => x.id === previo.id)!;
      const a = datos.autos.find((x) => x.id === t.d.auto);
      if (!a) throw new DomainError("no_existe", "el auto de ese trámite ya no está");
      const hoy = await hoyDe(ctx.tx);
      const dia = e.fecha ?? hoy;
      if (t.d.estado === "Pagado") {
        const g = datos.gastos.find((x) => x.d.tramite === t.id);
        return { tramite: t.id, version: t.version, tipo: t.d.tipo, ya_estaba: true, cumplido_el: t.d.cumplido_el, costo: pesosONulo(t.d.costo), gasto: g?.id ?? null, gasto_sugerido: null, siguiente: null, lote: null } as never;
      }
      if (t.d.estado === "No le toca") throw new DomainError("invalido", `«${t.d.nombre ?? t.d.tipo}» está como «No le toca»: no hay nada que cumplir; cámbialo con «definir_tramite»`);
      if (e.gasto && e.sin_gasto) throw new DomainError("invalido", "«gasto» y «sin_gasto» se contradicen: manda uno");
      const ligado = e.gasto ? datos.gastos.find((g) => g.id === e.gasto) : undefined;
      const costo = e.costo !== undefined ? centavos(e.costo, "costo", true) : (ligado && t.d.costo === null ? ligado.d.costo : t.d.costo);
      if (e.siguiente_vence !== undefined && e.siguiente_vence <= dia) throw new DomainError("invalido", "el siguiente debe vencer después de la fecha en que se cumplió este");
      const lote = randomUUID();
      const hecho = await cambia(ctx.tx, datos, "tramites", t.id, t.version, { estado: "Pagado", cumplido_el: dia, ...(costo !== null ? { costo } : {}), ...(e.nota ? { nota: e.nota } : {}) }, e.motivo, lote);
      let gasto: string | null = null;
      let sugerido: Record<string, string> | null = null;
      if (e.gasto) {
        gasto = (await ligarGasto(ctx, datos, e.gasto, a.id, "tramite", t.id, e.motivo, lote)).id;
      } else if (costo !== null && costo > 0 && !e.sin_gasto) {
        const que = (QUE_GASTOS as readonly string[]).includes(t.d.tipo) ? t.d.tipo : "Otro";
        const g = await alta(ctx.tx, datos, "gastos", { auto: a.id, fecha: dia, que, costo, moneda: a.d.moneda, tramite: t.id, nota: t.d.nombre ?? t.d.tipo }, e.motivo, { huella: `auto|tramite|${t.id}`, lote });
        gasto = g.recordId;
        sugerido = { concepto: `${t.d.nombre ?? t.d.tipo}, ${a.d.nombre}`, monto: pesos(costo), moneda: a.d.moneda, fecha: dia, huella: `auto|gasto|${g.recordId}` };
      }
      let siguiente: { tramite: string; vence: string; dias: number } | null = null;
      if (e.siguiente_vence !== undefined) {
        const s = await alta(ctx.tx, datos, "tramites", { auto: a.id, tipo: t.d.tipo, estado: "Pendiente", vence: e.siguiente_vence, moneda: a.d.moneda, ...(t.d.nombre ? { nombre: t.d.nombre } : {}), ...(t.d.quien ? { quien: t.d.quien } : {}), ...(e.siguiente_costo !== undefined ? { costo: centavos(e.siguiente_costo, "siguiente_costo", true) } : {}) }, e.motivo, { huella: `auto|tramite|${t.id}|siguiente`, lote });
        siguiente = { tramite: s.recordId, vence: e.siguiente_vence, dias: diasParaVencer({ vence: e.siguiente_vence }, hoy)! };
      }
      return { tramite: t.id, version: hecho.record.version, tipo: t.d.tipo, ya_estaba: false, cumplido_el: dia, costo: pesosONulo(costo), gasto, gasto_sugerido: sugerido, siguiente, lote } as never;
    },
  }),
];

/** Un trámite por su id o por su tipo (o nombre) dentro de un auto; entre varios del mismo tipo, el que sigue pendiente. */
function tramiteDe(datos: Datos, quien: string, auto: string | undefined): Reg<TramiteD> {
  const delAuto = auto === undefined ? datos.tramites : datos.tramites.filter((t) => t.d.auto === autoDe(datos, auto).id);
  const poId = delAuto.find((t) => t.id === quien);
  if (poId) return poId;
  const buscado = normalizeConcept(quien);
  const hallados = delAuto.filter((t) => normalizeConcept(t.d.nombre ?? t.d.tipo) === buscado || normalizeConcept(t.d.tipo) === buscado);
  const vivos = hallados.filter((t) => t.d.estado !== "Pagado");
  const lista = vivos.length ? vivos : hallados;
  if (lista.length === 1) return lista[0]!;
  if (lista.length > 1) throw new DomainError("invalido", `hay ${lista.length} trámites «${quien}»: manda su id o di de qué auto`);
  throw new DomainError("no_existe", `no hay un trámite «${quien}» en esta área; los que hay: ${delAuto.slice(0, 20).map((t) => t.d.nombre ?? t.d.tipo).join(", ") || "ninguno"}`);
}
