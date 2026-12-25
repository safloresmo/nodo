import { randomUUID } from "node:crypto";
import { type Summaries, type Source, bloquesDelPedido, comprobarRespuesta, computeBlock, coleccionesDelTablero, mismoTablero, pedidoDeCalendario, presupuestoDeLectura, validateDashboard, ventanaDelPedido } from "@nodo/blocks";
import { DomainError, type Schema, normalizeConcept } from "@nodo/core";
import { applyChange, createArea, createCollection, createDashboard, puestoPorElModulo, updateCollection, updateDashboard } from "@nodo/db";
import { type ActionContext, type ActionDef, CON_FINANZAS, automatico, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { SERVICIOS, UNIDADES_DE, unidadPorOmision } from "./energia-calculos.ts";
import { FRECUENCIAS, MOMENTOS, OPCIONALES, colecciones as definicion } from "./esquema.ts";
import { type Pago, sumarDias, despuesDeHacer, diferenciaConElAnterior, vencimientoDeGarantia, piezasDeCantidad, elegirDeLaRotacion, estadoDeQuehacer, quienToca, repartir, siguienteVencimiento, transferencias } from "./calculos.ts";
import { alta, area, bloquear, cambia, centavos, centavosOCero, delArea, fecha, huella, id, moneda, monto, motivo, persona as personaEntrada, pesos, puedeDefinir } from "./comun.ts";
import { type Datos, type Reg, hoyDe, leer, personaDe, registroDe, nombreDe } from "./leer.ts";
import { accionesDeConversion } from "./convertir-acciones.ts";
import { accionesDeAnotaciones } from "./anotaciones.ts";
import { accionesDeInventario } from "./inventario.ts";
import { accionesDeCuartos, elegirCuarto } from "./cuartos-acciones.ts";
import { accionesDeLecturas } from "./lecturas.ts";
import { accionesDePlantas } from "./plantas.ts";
import { calcularResumen, energiaDeCasa, enPesos, gastosConPartes, menuDelRango, paraBloques, saldosDe } from "./resumen.ts";
import { SIN_QUEHACERES, hoyEnCasa, hoyEnCasaAnterior, tablerosCasa } from "./tableros.ts";
import { buscarFoto, limpiar } from "./fotos.ts";
import { VENTANA_DIAS, loDeSiempre } from "./siempre.ts";

// Las acciones de Casa. Cada una escribe por la puerta de siempre (applyChange): motivo, versión, autoría y libro. Los montos
// llegan y salen en pesos; adentro todo es centavos enteros. Lo que no puede fallar (un reparto que suma el gasto, un turno de
// alguien que tiene acceso al área) lo impone la base; aquí se arma la operación y se explica el error.

export const base = { id: "casa", version: 1, colecciones: definicion, tableros: tablerosCasa };

const FRECUENCIA_DE: Record<number, (typeof FRECUENCIAS)[number]> = { 1: "Diario", 7: "Semanal", 15: "Quincenal", 30: "Mensual" };
const texto = z.string().trim().min(1).max(200);
const sinPagos = () => new DomainError("invalido", "esta área todavía no guarda pagos: quien la administra la pone al día («actualizar_casa»)");
const sinMenu = () => new DomainError("invalido", "esta área todavía no guarda el menú: quien la administra la pone al día («actualizar_casa»)");
const sinCuarto = () => new DomainError("invalido", "esta área todavía no guarda el cuarto de los quehaceres: quien la administra la pone al día («actualizar_casa»)");
/** Luz, agua o gas se guardan solo en un pago y en un área puesta al día; devuelve la unidad (la pedida o la de siempre del servicio). */
function definirServicio(datos: { conEnergia: boolean }, servicio: (typeof SERVICIOS)[number] | undefined, unidad: string | undefined, pago: boolean | undefined): string | null {
  if (!servicio) {
    if (unidad) throw new DomainError("invalido", "la «unidad» va con un «servicio» (luz, agua o gas)");
    return null;
  }
  if (!pago) throw new DomainError("invalido", "el «servicio» es de un pago de la casa: pon «pago»: true");
  if (!datos.conEnergia) throw new DomainError("invalido", "esta área todavía no guarda luz, agua y gas: quien la administra la pone al día («actualizar_casa»)");
  if (unidad && !UNIDADES_DE[servicio].includes(unidad)) throw new DomainError("invalido", `la unidad de ${servicio.toLowerCase()} es ${UNIDADES_DE[servicio].join(" o ")}`);
  return unidad ?? unidadPorOmision(servicio);
}
const sinPrecios = () => new DomainError("invalido", "esta área todavía no guarda precios: quien la administra la pone al día («actualizar_casa»)");

/** Siembra las colecciones (del módulo, con sus reglas en la base) y los tableros de Casa en un área. */
export async function sembrar(tx: ActionContext["tx"], areaId: string, razon: string) {
  const colecciones: Record<string, string> = {};
  for (const [clave, def] of Object.entries(definicion)) {
    const schema = { campos: def.campos, orden: Object.keys(def.campos) };
    colecciones[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: razon, ownerModule: "casa", moduleWritesOnly: def.soloModulo === true, ...(def.propios ? { ownRules: def.propios } : {}) })).id;
  }
  const notas = (await tx.query("select id from collections where area_id = $1 and key = 'notas'", [areaId])).rows[0]?.id as string | undefined;
  const tableros: string[] = [];
  for (const t of tablerosCasa({ ...colecciones, ...(notas ? { notas } : {}) })) {
    tableros.push((await createDashboard(tx, { areaId, name: t.nombre, definition: validateDashboard(t.definicion), reason: razon })).id);
  }
  return { colecciones, tableros };
}

/** Las personas por las que se reparte sin que nadie diga: quienes pueden anotar gastos (datos o más). Una invitada solo entra si se la nombra. */
const quienesParticipan = (datos: Datos) => datos.personas.filter((p) => p.estado !== "invitada" && p.nivel !== "leer");

const refDePersona = personaDe;

const salidaSaldos = z.object({ cuadra: z.boolean(), mios: z.array(z.object({ moneda: z.string(), saldo: z.string(), frase: z.string(), lineas: z.array(z.string()) })) });
const saldosTuyos = (datos: Datos, hoy: string, yo: string) => {
  const r = calcularResumen(datos, hoy, yo);
  return enPesos({ cuadra: r.saldos.cuadra, mios: r.saldos.mios }) as z.output<typeof salidaSaldos>;
};

const salidaQuehacer = z.object({
  quehacer: id,
  version: z.number().int(),
  tarea: z.string(),
  proxima: z.string().nullable(),
  le_toca_a: z.string().nullable().describe("Quién sigue, por su nombre."),
});

/** El resultado de leer un área y calcular hoy para quien llama. */
async function ahora(ctx: ActionContext, areaId: string, hoyPedido?: string) {
  const datos = await leer(ctx.tx, areaId);
  const hoy = hoyPedido ?? (await hoyDe(ctx.tx));
  return { datos, hoy, ctx: { personas: datos.personas, ausencias: datos.ausencias.map((a) => a.d), hechos: datos.hechos.map((h) => h.d) } };
}

type Conmigo = { userId: string };
const yoDe = (ctx: Conmigo) => ctx.userId;

const nombreDeRegistro = (lista: Reg<{ cosa: string }>[], quien: string) => registroDe(lista, quien, (d) => d.cosa, "un producto");

/** Una cuenta que salió solo puede nombrarse para liquidar el saldo que aún conserva. */
function personaParaLiquidacion(datos: Datos, texto: string, yo: string, moneda: string) {
  try {
    return personaDe(datos, texto, yo);
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
  }
  const saldo = saldosDe(datos)[moneda] ?? {};
  const directo = datos.nombres.has(texto) ? texto : undefined;
  const candidatas = directo
    ? [[directo, datos.nombres.get(directo)!] as const]
    : [...datos.nombres].filter(([, nombre]) => normalizeConcept(nombre) === normalizeConcept(texto));
  const pendientes = candidatas.filter(([id]) => (saldo[id] ?? 0) !== 0);
  if (pendientes.length === 1) return { id: pendientes[0]![0], nombre: pendientes[0]![1] };
  if (pendientes.length > 1) throw new DomainError("invalido", `«${texto}» coincide con más de una cuenta con saldo: indica su id`);
  throw new DomainError("no_existe", `«${texto}» no tiene acceso al área ni un saldo pendiente que liquidar`);
}

/** El monto de una liquidación: el que se dice o, si no, todo lo que de debe a a según los pagos mínimos. */
async function montoDeLiquidacion(ctx: ActionContext, e: { area: string; de?: string | undefined; a: string; monto?: string | number | undefined; moneda?: "MXN" | "USD" | undefined }): Promise<number> {
  if (e.monto !== undefined) return centavosOCero(e.monto);
  const datos = await leer(ctx.tx, e.area);
  const m = e.moneda ?? "MXN";
  const de = e.de ? personaParaLiquidacion(datos, e.de, ctx.userId, m) : personaDe(datos, ctx.userId);
  const a = personaParaLiquidacion(datos, e.a, ctx.userId, m);
  return transferencias(saldosDe(datos)[m] ?? {}).find((p) => p.de === de.id && p.a === a.id)?.monto ?? 0;
}

export const acciones: ActionDef[] = [
  defineAction({
    id: "casa.crear_casa",
    descripcion: "Crea un área de Casa en un espacio, con sus colecciones (súper, quehaceres, vencimientos, despensa, gastos compartidos…) y sus tableros. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Casa"), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Casa", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      return { area: nueva.id, ...(await sembrar(tx, nueva.id, e.motivo)) };
    },
  }),

  defineAction({
    id: "casa.resumen_casa",
    descripcion: "Lo que la página muestra, ya calculado y desde quien pregunta: lo que te toca hoy y esta semana, los quehaceres por urgencia, el súper, lo que vence (lo vencido primero), lo que falta en la despensa y los saldos entre personas con los pagos mínimos para quedar a mano. En «super», «con_precio» y «con_foto» dicen si el área ya puede guardar precio y foto (no si hay renglones que los tengan: eso es «renglones_con_precio» y «renglones_con_foto»). Con «campos», solo esas partes.",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      campos: z.array(z.enum(["personas", "anotaciones_sin_cuenta", "para_empezar", "armar", "cuidados", "te_toca", "toca_hoy", "quehaceres", "semana", "hechos_30_dias", "super", "vence", "vencidos", "despensa", "saldos", "gastos_recientes", "menu", "energia"])).optional().describe("Solo estas partes: cuesta menos."),
      hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha."),
      menu_dias: z.number().int().min(1).max(31).optional().describe("Con «menu» en «campos»: cuántos días del menú, desde hoy (por omisión 7)."),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area, e.hoy);
      const r = calcularResumen(datos, hoy, yoDe(ctx)) as unknown as Record<string, unknown>;
      const pedido = e.campos ? Object.fromEntries([["hoy", r.hoy], ["yo", r.yo], ...e.campos.filter((k) => k !== "menu" && k !== "energia").map((k) => [k, r[k]])]) : r;
      // la energía, como el menú, solo sale si se pide
      if (e.campos?.includes("energia")) Object.assign(pedido, { energia: energiaDeCasa(datos, hoy) });
      // el menú solo sale si se pide: así el resumen de siempre no cambia
      if (e.campos?.includes("menu")) Object.assign(pedido, { menu: datos.conMenu ? menuDelRango(datos, hoy, e.menu_dias ?? 7) : [], menu_disponible: datos.conMenu });
      return enPesos(pedido) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "casa.validar_casa",
    descripcion: "Revisa Casa y avisa de lo raro: saldos que no cuadran, un gasto sin su reparto, un quehacer sin nadie a quien le toque, algo vencido. No cambia nada.",
    permiso: "leer",
    entrada: z.strictObject({ area }),
    salida: z.object({ errores: z.array(z.object({ mensaje: z.string(), registro: id.optional() })), avisos: z.array(z.object({ mensaje: z.string(), registro: id.optional() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy, ctx: turnos } = await ahora(ctx, e.area);
      const errores: { mensaje: string; registro?: string }[] = [];
      const avisos: { mensaje: string; registro?: string }[] = [];
      const r = calcularResumen(datos, hoy, yoDe(ctx));
      if (!r.saldos.cuadra) errores.push({ mensaje: "los saldos de los gastos compartidos no suman cero: hay un gasto cuyo reparto no suma su monto" });
      for (const g of gastosConPartes(datos)) {
        if (g.partes.reduce((a, p) => a + p.monto, 0) !== g.monto) errores.push({ mensaje: `el reparto del gasto «${g.concepto}» no suma su monto`, registro: g.id });
      }
      for (const q of datos.quehaceres) {
        if (q.d.pausada || (q.d.hecho && q.d.cada_dias === null)) continue;
        const fuera = [q.d.responsable_id, ...q.d.rotacion].filter((x): x is string => x !== null && !datos.personas.some((p) => p.id === x));
        if (fuera.length) errores.push({ mensaje: `«${q.d.tarea}» tiene a alguien que ya no tiene acceso al área`, registro: q.id });
        const e2 = estadoDeQuehacer(q.d, hoy);
        if ((e2.estado === "hoy" || e2.estado === "vencido") && quienToca(q.d, hoy, turnos).persona === null) avisos.push({ mensaje: `«${q.d.tarea}» toca hoy y no hay a quién: nadie en su rotación está disponible`, registro: q.id });
        if (e2.estado === "vencido") avisos.push({ mensaje: `«${q.d.tarea}» va ${-e2.dias!} días atrasado`, registro: q.id });
      }
      for (const v of datos.vencimientos) if (!v.d.hecho && v.d.fecha < hoy) avisos.push({ mensaje: `«${v.d.concepto}» venció el ${v.d.fecha}`, registro: v.id });
      const pendientes = datos.super.filter((s) => !s.d.comprado);
      for (const s of pendientes) if (pendientes.filter((x) => normalizeConcept(x.d.cosa) === normalizeConcept(s.d.cosa)).length > 1 && pendientes.find((x) => normalizeConcept(x.d.cosa) === normalizeConcept(s.d.cosa)) === s) avisos.push({ mensaje: `«${s.d.cosa}» está dos veces en el súper`, registro: s.id });
      return { errores, avisos };
    },
  }),

  defineAction({
    id: "casa.ver_tablero_casa",
    descripcion: "Un tablero de Casa con lo que pinta cada bloque, calculado en el momento desde quien lo pide (incluye los bloques que leen el resumen y, en un área compartida, quién añadió cada cosa).",
    permiso: "leer",
    entrada: z.strictObject({ tablero: id, hoy: fecha.optional(), calendario: pedidoDeCalendario.optional() }),
    salida: z.object({ tablero: id, nombre: z.string(), version: z.number().int(), definicion: z.record(z.string(), z.unknown()), datos: z.record(z.string(), z.looseObject({ estado: z.string() })) }),
    area: async ({ tx }, e) => (await tx.query("select area_id from dashboards where id = $1", [e.tablero])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ tablero: e.tablero }),
    async ejecutar(ctx, e) {
      const { tx } = ctx;
      const t = (await tx.query("select id, area_id, name, version, definition from dashboards where id = $1", [e.tablero])).rows[0];
      const bloques = bloquesDelPedido((t.definition as { bloques: { id: string; tipo: string; opciones: Record<string, any> }[] }).bloques, e.calendario);
      const hoy = e.hoy ?? (await hoyDe(tx));
      // un área de Casa que aún no es del módulo se pinta con sus colecciones; los bloques de resumen salen como error
      let resumenes: Summaries | undefined;
      try {
        const datos = await leer(tx, t.area_id);
        resumenes = paraBloques(calcularResumen(datos, hoy, ctx.userId), datos);
      } catch (error) {
        if (!(error instanceof DomainError && error.code === "invalido")) throw error;
      }
      const pedidas = coleccionesDelTablero(bloques as never);
      const lectura = presupuestoDeLectura();
      const compartida = bloques.length > 0 && (await tx.query("select app.area_shared($1) as s", [t.area_id])).rows[0].s;
      const { rows: cols } = await tx.query("select id, schema from collections where id = any($1::uuid[]) and not archived and not (owner_module = 'casa' and key in ('cosas', 'papeles', 'arreglos'))", [pedidas]);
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
      return { tablero: t.id, nombre: t.name, version: t.version, definicion: t.definition, datos: datosDeBloques } as never;
    },
  }),

  // ---------- el súper ----------

  defineAction({
    id: "casa.anadir_al_super",
    descripcion: "Añade algo a la lista del súper; queda a tu nombre (quién lo pidió). Si ya está en la lista sin comprar, no lo repite y lo dice.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      cosa: texto.describe("Qué hace falta."),
      cantidad: z.string().trim().max(60).optional().describe("«2 litros», «1 kilo»."),
      lugar: z.string().trim().min(1).max(40).optional(),
      nota: z.string().trim().max(500).optional(),
      precio: monto.optional().describe("Lo que cuesta el renglón completo, en pesos."),
      lote: id.optional().describe("Junta varias altas para deshacerlas juntas con «deshacer_carga»."),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ registro: id, version: z.number().int(), repetido: z.boolean().describe("true si ya estaba en la lista y no se escribió nada."), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cosa: "Leche", cantidad: "2 litros", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      // dos personas que anotan lo mismo a la vez se turnan: la segunda ve lo que escribió la primera
      await ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`super:${e.area}:${normalizeConcept(e.cosa)}`]);
      const datos = await leer(ctx.tx, e.area);
      const ya = datos.super.find((s) => !s.d.comprado && normalizeConcept(s.d.cosa) === normalizeConcept(e.cosa));
      if (ya) return { registro: ya.id, version: ya.version, repetido: true };
      if (e.precio !== undefined && !datos.conPrecio) throw sinPrecios();
      const hecho = await alta(ctx.tx, datos, "super", { cosa: e.cosa, cantidad: e.cantidad ?? null, lugar: e.lugar ?? null, comprado: false, nota: e.nota ?? null, ...(datos.conPrecio ? { precio: e.precio !== undefined ? centavos(e.precio, "precio") : null } : {}) }, e.motivo, { lote: e.lote });
      return { registro: hecho.recordId, version: hecho.record.version, repetido: false };
    },
  }),

  defineAction({
    id: "casa.lo_de_siempre",
    descripcion: "Lo que la casa compra seguido y ya toca volver a comprar (máximo 8), según lo comprado en los últimos 180 días, también lo ya quitado de la lista: cosas compradas en 3 días distintos o más, a las que ya les pasó el 80 % de lo que suelen tardar entre compras. No incluye lo que ya está pendiente ni lo que se dejó de comprar. Es solo para leer.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional().describe("Ver como si hoy fuera esta fecha.") }),
    salida: z.object({ sugerencias: z.array(z.object({ cosa: z.string(), cantidad: z.string().nullable(), lugar: z.string().nullable(), dias_desde: z.number().int().describe("Días desde la última compra."), cada_dias: z.number().int().describe("Cada cuántos días suele comprarse.") })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(ctx.tx));
      const { rows } = await ctx.tx.query("select data from records where collection_id = $1 and archived and data->>'comprado' = 'true' and data->>'comprado_el' >= $2 order by data->>'comprado_el' desc limit 1000", [datos.colecciones.super, sumarDias(hoy, -VENTANA_DIAS)]);
      const texto = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
      const archivadas = rows.map((r) => ({ cosa: String(r.data.cosa ?? ""), cantidad: texto(r.data.cantidad), lugar: texto(r.data.lugar), comprado_el: String(r.data.comprado_el ?? "") }));
      const vivas = datos.super.filter((s) => s.d.comprado && s.d.comprado_el).map((s) => ({ cosa: s.d.cosa, cantidad: s.d.cantidad, lugar: s.d.lugar, comprado_el: s.d.comprado_el! }));
      return { sugerencias: loDeSiempre([...archivadas, ...vivas], datos.super.filter((s) => !s.d.comprado).map((s) => s.d.cosa), hoy) };
    },
  }),

  defineAction({
    id: "casa.marcar_comprado",
    descripcion: "Marca algo del súper como comprado, con quién lo compró y cuándo; o lo devuelve a la lista con «comprado: false». Si otra persona ya lo marcó, no lo repite y dice quién fue.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      producto: texto.describe("El producto (por su nombre) o el id de su registro."),
      comprado: z.boolean().default(true),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ registro: id, version: z.number().int(), cosa: z.string(), ya_estaba: z.boolean().describe("true si ya estaba así y no se escribió nada."), comprado_por: z.string().nullable(), comprado_el: z.string().nullable(), despensa: z.object({ producto: id, nombre: z.string(), suma: z.number().int(), cantidad: z.number().int(), registrado: z.boolean() }).nullable().describe("Si había que sumar o restar en la despensa, lo que cambió (negativo al devolverlo) y cuánto hay ahora; «registrado» dice si el renglón lo guarda para restarlo al devolver (áreas puestas al día). Si no, null."), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, producto: "Leche", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const buscado = normalizeConcept(e.producto);
      const todos = datos.super.filter((s) => s.id === e.producto || normalizeConcept(s.d.cosa) === buscado);
      if (!todos.length) nombreDeRegistro(datos.super as never, e.producto);
      const elegido = todos.find((s) => s.d.comprado !== e.comprado) ?? todos[0]!;
      await bloquear(ctx.tx, elegido.id);
      // con el candado, lo que haya hecho la otra persona ya se ve
      const fresco = (await leer(ctx.tx, e.area)).super.find((s) => s.id === elegido.id)!;
      const dice = (r: typeof fresco, ya: boolean) => ({ registro: r.id, version: r.version, cosa: r.d.cosa, ya_estaba: ya, comprado_por: r.d.comprado_por ? nombreDe(datos, r.d.comprado_por) : null, comprado_el: r.d.comprado_el, despensa: null });
      if (fresco.d.comprado === e.comprado) return dice(fresco, true);
      const hoy = await hoyDe(ctx.tx);
      // lo comprado entra a la despensa solo si el producto está ahí y la cantidad es de piezas; con otra unidad no se adivina.
      // Al devolverlo se resta lo que se sumó (si el área lo registró), sin bajar de 0.
      const piezas = e.comprado ? piezasDeCantidad(fresco.d.cantidad) : datos.conSumado ? fresco.d.en_despensa : null;
      const dePensa = piezas ? datos.despensa.find((x) => normalizeConcept(x.d.producto) === normalizeConcept(fresco.d.cosa)) : undefined;
      let despensa: { producto: string; nombre: string; suma: number; cantidad: number; registrado: boolean } | null = null;
      if (piezas && dePensa) {
        await bloquear(ctx.tx, dePensa.id);
        const x = (await leer(ctx.tx, e.area)).despensa.find((y) => y.id === dePensa.id)!;
        const cantidad = Math.max(0, (x.d.cantidad ?? 0) + (e.comprado ? piezas : -piezas));
        await cambia(ctx.tx, datos, "despensa", x.id, x.version, { cantidad }, e.motivo);
        despensa = { producto: x.id, nombre: x.d.producto, suma: cantidad - (x.d.cantidad ?? 0), cantidad, registrado: datos.conSumado };
      }
      const rastro = datos.conSumado ? { en_despensa: e.comprado && despensa ? despensa.suma : null } : {};
      const patch = e.comprado ? { comprado: true, comprado_por: ctx.userId, comprado_el: hoy, ...rastro } : { comprado: false, comprado_por: null, comprado_el: null, ...rastro };
      const hecho = await cambia(ctx.tx, datos, "super", fresco.id, fresco.version, patch, e.motivo);
      return { registro: fresco.id, version: hecho.record.version, cosa: fresco.d.cosa, ya_estaba: false, comprado_por: e.comprado ? nombreDe(datos, ctx.userId) : null, comprado_el: e.comprado ? hoy : null, despensa };
    },
  }),

  defineAction({
    id: "casa.cambiar_renglon",
    descripcion: "Cambia el lugar (por omisión «Súper», «Mercado», «Tianguis», «Farmacia» y «Otro»; la casa puede tener los suyos) o el precio de un renglón de la lista del súper; con null los quita. El precio es el total del renglón, en pesos, y solo existe en áreas puestas al día con «actualizar_casa».",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      producto: texto.describe("El producto (por su nombre) o el id de su registro."),
      lugar: z.string().trim().min(1).max(40).nullable().optional(),
      precio: monto.nullable().optional(),
      foto: z.null().optional().describe("null quita la foto del renglón y no se vuelve a buscar."),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ registro: id, version: z.number().int(), cosa: z.string(), cambios: z.array(z.string()), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, producto: "Leche", lugar: "Súper" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const patch: Record<string, unknown> = {};
      if (e.lugar !== undefined) patch.lugar = e.lugar;
      if (e.precio !== undefined) patch.precio = e.precio === null ? null : centavos(e.precio, "precio");
      if (e.foto === null) Object.assign(patch, { imagen: null, foto_buscada: true });
      if (!Object.keys(patch).length) throw new DomainError("invalido", "no cambias nada: manda «lugar», «precio» o «foto»");
      const datos = await leer(ctx.tx, e.area);
      if ("precio" in patch && !datos.conPrecio) throw sinPrecios();
      if ("imagen" in patch && !datos.conFoto) throw sinPrecios();
      const buscado = normalizeConcept(e.producto);
      const todos = datos.super.filter((s) => s.id === e.producto || normalizeConcept(s.d.cosa) === buscado);
      if (!todos.length) nombreDeRegistro(datos.super as never, e.producto);
      const elegido = todos.find((s) => !s.d.comprado) ?? todos[0]!;
      await bloquear(ctx.tx, elegido.id);
      const fresco = (await leer(ctx.tx, e.area)).super.find((s) => s.id === elegido.id)!;
      const hecho = await cambia(ctx.tx, datos, "super", fresco.id, fresco.version, patch, e.motivo);
      return { registro: fresco.id, version: hecho.record.version, cosa: fresco.d.cosa, cambios: Object.keys(patch) };
    },
  }),

  defineAction({
    id: "casa.buscar_foto",
    descripcion: "Busca la foto de un renglón del súper y la guarda en su campo «foto»: un genérico («jitomate») sale de un mapa de TheMealDB y una marca («leche lala») de Open Food Facts, solo si la marca coincide con lo escrito; sin coincidencia clara no pone ninguna. Solo sale el nombre del producto. Lo buscado y no encontrado se anota para no repetirlo. Con «otra» cambia la foto de una marca por la siguiente que sirva. Es un adorno: nunca falla la lista por ella.",
    permiso: "datos",
    agentes: false,
    prueba: true,
    // la búsqueda externa sale a la red, no a la base: tope por persona, además del de Open Food Facts de todo el servidor
    porMinuto: 20,
    entrada: z.strictObject({
      area,
      producto: texto.describe("El renglón (por su nombre) o el id de su registro."),
      otra: z.boolean().optional().describe("true: cambia la foto actual por otra que sirva."),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ registro: id, foto: z.enum(["generica", "marca", "ninguna", "ya_buscada", "reutilizada", "espera", "sin_campo"]), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, producto: "Leche", motivo: "ejemplo" }),
    fuera: {
      async preparar(ctx: ActionContext, e: { area: string; producto: string; otra?: boolean | undefined; prueba?: boolean | undefined }) {
        const datos = await leer(ctx.tx, e.area);
        const buscado = normalizeConcept(e.producto);
        const todos = datos.super.filter((s) => s.id === e.producto || normalizeConcept(s.d.cosa) === buscado);
        if (!todos.length) nombreDeRegistro(datos.super as never, e.producto);
        const fila = todos.find((s) => !s.d.comprado) ?? todos[0]!;
        if (e.prueba) return { fila: fila.id, fin: "ninguna" as const };
        if (!datos.conFoto) return { fila: fila.id, fin: "sin_campo" as const };
        if (!e.otra) {
          if (fila.d.foto_buscada || fila.d.imagen) return { fila: fila.id, fin: "ya_buscada" as const };
          // el mismo nombre ya se buscó en otro renglón (vivo o vaciado): se aprovecha, haya salido foto o no
          const igual = [...datos.super.filter((s) => s.id !== fila.id).map((s) => ({ cosa: s.d.cosa, imagen: s.d.imagen, buscada: s.d.foto_buscada })), ...datos.superArchivados.map((s) => ({ cosa: s.cosa, imagen: s.imagen, buscada: s.foto_buscada }))].filter((s) => limpiar(s.cosa) === limpiar(fila.d.cosa) && (s.imagen || s.buscada));
          if (igual.length) return { fila: fila.id, fin: "reutilizada" as const, imagen: igual.find((s) => s.imagen)?.imagen ?? null };
        }
        return { fila: fila.id, cosa: fila.d.cosa, actual: fila.d.imagen, otra: e.otra === true };
      },
      async llamar(plan: { fin?: string; cosa?: string; actual?: string | null; otra?: boolean }) {
        if (plan.fin || !plan.cosa) return plan;
        const r = await buscarFoto(plan.cosa);
        if ("espera" in r || "error" in r) return { resultado: "espera" as const };
        // «otra»: la siguiente de las que sirven que no sea la que ya tiene; un genérico no tiene alternativas
        const foto = plan.otra ? (r.otras.find((u) => u !== plan.actual) ?? null) : r.foto;
        return { resultado: "ok" as const, foto, origen: plan.otra ? (foto ? ("marca" as const) : ("ninguna" as const)) : r.origen };
      },
      async cerrar(ctx: ActionContext, plan: { fila: string; fin?: string; imagen?: string | null; otra?: boolean }, res: { fin?: string; resultado?: string; foto?: string | null; origen?: "generica" | "marca" | "ninguna"; imagen?: string | null }, e: { area: string; prueba?: boolean | undefined }) {
        const dice = (foto: "generica" | "marca" | "ninguna" | "ya_buscada" | "reutilizada" | "espera" | "sin_campo") => ({ registro: plan.fila, foto, ...(e.prueba ? { prueba: true as const } : {}) });
        if (e.prueba) return dice("ninguna");
        if (plan.fin === "sin_campo" || plan.fin === "ya_buscada") return dice(plan.fin);
        if (res.resultado === "espera") return dice("espera");
        const datos = await leer(ctx.tx, e.area);
        const fila = datos.super.find((s) => s.id === plan.fila);
        if (!fila) return dice("ninguna");
        if (plan.otra && !res.foto) return dice("ninguna");
        const imagen = plan.fin === "reutilizada" ? (plan.imagen ?? null) : (res.foto ?? null);
        // si cambió mientras se buscaba (otra persona o el mismo toque dos veces), se deja lo último
        if (imagen && fila.d.imagen === imagen) return dice("ya_buscada");
        await cambia(ctx.tx, datos, "super", fila.id, fila.version, { imagen, foto_buscada: true }, "foto del súper");
        return dice(plan.fin === "reutilizada" ? "reutilizada" : (res.origen ?? "ninguna"));
      },
    },
  }),

  defineAction({
    id: "casa.vaciar_comprados",
    descripcion: "Quita de la lista del súper todo lo ya comprado (se archiva). Responde un «lote»: con «deshacer_carga» vuelve todo.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ quitados: z.number().int(), lote: id.nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const hechos = datos.super.filter((s) => s.d.comprado);
      if (!hechos.length) return { quitados: 0, lote: null };
      const lote = randomUUID();
      for (const s of hechos) await applyChange(ctx.tx, { collectionId: datos.colecciones.super!, recordId: s.id, change: { kind: "archive", version: s.version }, reason: e.motivo, batch: lote });
      return { quitados: hechos.length, lote };
    },
  }),

  defineAction({
    id: "casa.actualizar_casa",
    descripcion: "Pone al día un área de Casa hecha con una versión anterior: crea las colecciones «pagos_hechos» (lo que se paga cada vez), «menu» (menú de la semana), las del Inventario (cosas, papeles y arreglos) y las de las plantas (plantas, cuidados y salidas) y las lecturas de la casa si faltan, añade a las colecciones los campos que faltan (precio, foto y pagos del súper y los vencimientos, cuarto de los quehaceres, servicio y consumo de luz, agua y gas) y cambia el tablero «Hoy en casa» de fábrica por el de ahora (que ya no repite lo que muestra el panel) si nadie lo editó; uno editado se conserva. No borra ni cambia datos. Solo quien administra el área; repetirla no hace nada.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area, motivo, automatico }),
    salida: z.object({ creadas: z.array(z.string()).describe("Las colecciones nuevas que se crearon («menu», «cosas», «papeles», «arreglos», «plantas», «cuidados_plantas», «salidas_plantas», «lecturas»)."), campos_anadidos: z.record(z.string(), z.array(z.string())), tableros_cambiados: z.array(z.string()).describe("Los tableros de fábrica sin editar que se reemplazaron."), tableros_editados: z.array(z.string()).describe("Los que alguien editó: se dejan como están.") }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query("select id, key, version, schema from collections where area_id = $1 and owner_module = $2 and not archived", [e.area, base.id]);
      if (rows.length === 0) throw new DomainError("invalido", "esa área no es de Casa");
      const campos_anadidos: Record<string, string[]> = {};
      const creadas: string[] = [];
      for (const [clave, def] of Object.entries(definicion)) {
        const hay = rows.find((r) => r.key === clave);
        if (!hay && OPCIONALES.includes(clave)) {
          await createCollection(tx, { areaId: e.area, key: clave, name: def.nombre, schema: { campos: def.campos, orden: Object.keys(def.campos) }, reason: e.motivo, ownerModule: base.id, moduleWritesOnly: def.soloModulo === true, ...(def.propios ? { ownRules: def.propios } : {}) });
          creadas.push(clave);
        }
        if (!hay) continue;
        const actuales = (hay.schema as Schema).campos;
        const faltan = Object.keys(def.campos).filter((k) => !(k in actuales));
        if (faltan.length === 0) continue;
        const orden = (hay.schema as Schema).orden ?? Object.keys(actuales);
        const schema = { campos: { ...actuales, ...Object.fromEntries(faltan.map((k) => [k, def.campos[k]])) }, orden: [...orden, ...faltan] };
        await updateCollection(tx, { collectionId: hay.id, version: hay.version, reason: e.motivo, schema: schema as never });
        campos_anadidos[clave] = faltan;
      }
      // «Hoy en casa» de fábrica y sin editar: pasa al de ahora; editado, se conserva
      const ids = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
      const notas = (await tx.query("select id from collections where area_id = $1 and key = 'notas' and not archived", [e.area])).rows[0]?.id as string | undefined;
      const conNotas = { ...ids, ...(notas ? { notas } : {}) };
      const tableros_cambiados: string[] = [];
      const tableros_editados: string[] = [];
      const { rows: tabs } = await tx.query("select id, name, version, factory_version, definition from dashboards where area_id = $1 and name = 'Hoy en casa' and visible order by id", [e.area]);
      for (const t of tabs) {
        const alDia = [conNotas, ids].some((i) => mismoTablero(t.definition, hoyEnCasa(i) as never));
        if (!alDia && ([conNotas, ids].some((i) => SIN_QUEHACERES.some((sin) => mismoTablero(t.definition, hoyEnCasaAnterior(i, sin) as never))) || puestoPorElModulo(t as never))) {
          await updateDashboard(tx, { dashboardId: t.id, version: t.version, reason: e.motivo, definition: validateDashboard(hoyEnCasa(conNotas)), deFabrica: true });
          tableros_cambiados.push("Hoy en casa");
        } else if (!alDia) tableros_editados.push("Hoy en casa");
      }
      return { creadas, campos_anadidos, tableros_cambiados, tableros_editados };
    },
  }),

  // ---------- quehaceres y turnos ----------

  defineAction({
    id: "casa.definir_quehacer",
    descripcion: "Crea un quehacer o cambia uno: cada cuántos días toca, entre quiénes rota y a quién le toca ahora. Es de quien define el área; quien tiene datos añade y hace quehaceres, pero no decide la rotación. Sin «quehacer» crea uno (pide «tarea»).",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({
      area,
      quehacer: texto.optional().describe("El quehacer que cambias (su nombre o su id). Sin él se crea uno nuevo."),
      tarea: texto.optional(),
      cada_dias: z.number().int().min(1).max(365).nullable().optional().describe("Cada cuántos días toca; null: se hace cuando haga falta."),
      rotacion: z.array(personaEntrada).max(12).optional().describe("Quiénes se turnan; vacía, nadie rota."),
      responsable: personaEntrada.nullable().optional().describe("A quién le toca ahora (fija el turno). null lo libera."),
      proxima: fecha.optional().describe("Cuándo toca (por omisión, hoy al crear)."),
      pausada: z.boolean().optional(),
      cuarto: z.string().trim().min(1).max(40).nullable().optional().describe("En qué cuarto se hace (uno de los de esta casa: «ver_cuartos»); null lo quita. Solo en áreas puestas al día con «actualizar_casa»."),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: salidaQuehacer.extend({ creado: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tarea: "Sacar la basura", cada_dias: 2, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, hoy, ctx: turnos } = await ahora(ctx, e.area);
      const yo = yoDe(ctx);
      const campos: Record<string, unknown> = {};
      if (e.tarea !== undefined) campos.tarea = e.tarea;
      if (e.cada_dias !== undefined) {
        campos.cada_dias = e.cada_dias;
        campos.frecuencia = e.cada_dias === null ? "Cuando haga falta" : (FRECUENCIA_DE[e.cada_dias] ?? null);
      }
      if (e.rotacion !== undefined) campos.rotacion = e.rotacion.length ? [...new Set(e.rotacion.map((p) => refDePersona(datos, p, yo).id))] : null;
      if (e.responsable !== undefined) campos.responsable_id = e.responsable === null ? null : refDePersona(datos, e.responsable, yo).id;
      if (e.proxima !== undefined) campos.proxima = e.proxima;
      if (e.pausada !== undefined) campos.pausada = e.pausada;
      if (e.cuarto !== undefined) {
        if (!datos.conCuarto) throw sinCuarto();
        campos.cuarto = e.cuarto === null ? null : await elegirCuarto(ctx.tx, e.area, e.cuarto);
      }
      if (e.quehacer === undefined) {
        if (!e.tarea) throw new DomainError("invalido", "para crear un quehacer manda «tarea»");
        const nuevo: Record<string, unknown> = { cada_dias: null, rotacion: null, responsable_id: null, proxima: hoy, hecho: false, pausada: false, ...campos };
        // si rota y nadie tiene el turno, empieza quien menos ha hecho (todos empatan: el primero de la lista)
        if (!nuevo.responsable_id && Array.isArray(nuevo.rotacion)) nuevo.responsable_id = elegirDeLaRotacion(nuevo.rotacion as string[], nuevo.rotacion as string[], [], datos.personas);
        const hecho = await alta(ctx.tx, datos, "quehaceres", nuevo, e.motivo);
        return { quehacer: hecho.recordId, version: hecho.record.version, tarea: e.tarea, proxima: (nuevo.proxima as string) ?? null, le_toca_a: nuevo.responsable_id ? nombreDe(datos, nuevo.responsable_id as string) : null, creado: true };
      }
      const q = registroDe(datos.quehaceres, e.quehacer, (d) => d.tarea, "un quehacer");
      await bloquear(ctx.tx, q.id);
      const fresco = (await leer(ctx.tx, e.area)).quehaceres.find((x) => x.id === q.id)!;
      if (!Object.keys(campos).length) throw new DomainError("invalido", "no mandaste nada que cambiar: «tarea», «cada_dias», «rotacion», «responsable», «proxima», «pausada» o «cuarto»");
      const hecho = await cambia(ctx.tx, datos, "quehaceres", q.id, fresco.version, campos, e.motivo);
      const d = hecho.record.data as Record<string, unknown>;
      const toca = quienToca({ ...fresco.d, rotacion: (d.rotacion as string[] | null) ?? [], responsable_id: (d.responsable_id as string | null) ?? null, proxima: (d.proxima as string | null) ?? null, cada_dias: (d.cada_dias as number | null) ?? null }, hoy, turnos);
      return { quehacer: q.id, version: hecho.record.version, tarea: String(d.tarea), proxima: (d.proxima as string | null) ?? null, le_toca_a: toca.persona ? nombreDe(datos, toca.persona) : null, creado: false };
    },
  }),

  defineAction({
    id: "casa.hacer_quehacer",
    descripcion: "Marca un quehacer como hecho: queda quién lo hizo y cuándo, la próxima fecha es hecha más «cada cuántos días» y el turno pasa a quien menos ha hecho. Si ya se hizo hoy (otra persona acaba de marcarlo), no lo repite y lo dice. Con «por» lo registras a nombre de otra persona.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      quehacer: texto.describe("El quehacer (su nombre o su id)."),
      por: personaEntrada.optional().describe("Quién lo hizo, si no fuiste tú."),
      fecha: fecha.optional().describe("El día en que se hizo; por omisión, hoy."),
      version: z.number().int().optional().describe("La versión que leíste: si ya cambió, la respuesta es «conflicto»."),
      adelantado: z.boolean().default(false).describe("true: hacerlo de nuevo aunque ya se haya hecho hoy."),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: salidaQuehacer.extend({ ya_hecho: z.boolean().describe("true si ya estaba hecho hoy y no se escribió nada."), hecho: id.nullable().describe("El registro de «quehaceres hechos»."), lote: id.nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, quehacer: "Sacar la basura", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pre = await leer(ctx.tx, e.area);
      const elegido = registroDe(pre.quehaceres, e.quehacer, (d) => d.tarea, "un quehacer");
      await bloquear(ctx.tx, elegido.id);
      const { datos, hoy, ctx: turnos } = await ahora(ctx, e.area);
      const q = datos.quehaceres.find((x) => x.id === elegido.id)!;
      const quien = e.por ? refDePersona(datos, e.por, yoDe(ctx)) : personaDe(datos, yoDe(ctx));
      const dia = e.fecha ?? hoy;
      if (e.version !== undefined && e.version !== q.version) throw new DomainError("conflicto", `el quehacer va en la versión ${q.version} y mandaste la ${e.version}: alguien lo cambió, vuelve a leerlo`, { version: q.version });
      const respuesta = (v: typeof q, ya: boolean, hecho: string | null, lote: string | null) => ({ quehacer: v.id, version: v.version, tarea: v.d.tarea, proxima: v.d.proxima, le_toca_a: v.d.responsable_id ? nombreDe(datos, v.d.responsable_id) : null, ya_hecho: ya, hecho, lote });
      if (q.d.hecho && q.d.cada_dias === null) return respuesta(q, true, null, null);
      if (!e.adelantado && q.d.ultima_vez === dia && q.d.proxima !== null && q.d.proxima > dia) return respuesta(q, true, null, null);
      const toco = quienToca(q.d, dia, turnos);
      const lote = randomUUID();
      const registro = await alta(ctx.tx, datos, "hechos", { quehacer: q.id, persona: quien.id, fecha: dia, para: toco.persona }, e.motivo, { lote });
      const despues = despuesDeHacer(q.d, dia, quien.id, turnos);
      const patch: Record<string, unknown> = { ultima_vez: dia, ultimo_por: quien.id, proxima: despues.proxima, hecho: despues.hecho };
      if (q.d.cada_dias) patch.responsable_id = despues.siguiente;
      const cambiado = await cambia(ctx.tx, datos, "quehaceres", q.id, q.version, patch, e.motivo, lote);
      return { quehacer: q.id, version: cambiado.record.version, tarea: q.d.tarea, proxima: despues.proxima, le_toca_a: despues.siguiente ? nombreDe(datos, despues.siguiente) : null, ya_hecho: false, hecho: registro.recordId, lote };
    },
  }),

  defineAction({
    id: "casa.pasar_turno",
    descripcion: "Pasa el turno de un quehacer a otra persona: a la que tú digas o, si no, a quien menos ha hecho de la rotación. Lo pasa quien tiene el turno o quien define el área.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, quehacer: texto.describe("El quehacer (su nombre o su id)."), a: personaEntrada.optional().describe("A quién se lo pasas; sin ella, a quien menos ha hecho."), motivo, prueba: camposDeDinero.prueba }),
    salida: salidaQuehacer.extend({ antes: z.string().nullable().describe("A quién le tocaba."), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, quehacer: "Sacar la basura", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pre = await leer(ctx.tx, e.area);
      const elegido = registroDe(pre.quehaceres, e.quehacer, (d) => d.tarea, "un quehacer");
      await bloquear(ctx.tx, elegido.id);
      const { datos, hoy, ctx: turnos } = await ahora(ctx, e.area);
      const q = datos.quehaceres.find((x) => x.id === elegido.id)!;
      const dia = q.d.proxima && q.d.proxima > hoy ? q.d.proxima : hoy;
      const actual = quienToca(q.d, dia, turnos).persona;
      const yo = yoDe(ctx);
      if (actual !== yo && !(await puedeDefinir(ctx.tx, e.area))) throw new DomainError("sin_permiso", `el turno de «${q.d.tarea}» ${actual ? `es de ${nombreDe(datos, actual)}` : "no es de nadie"}: lo pasa quien lo tiene o quien define el área`);
      let destino: string | null;
      if (e.a) destino = refDePersona(datos, e.a, yo).id;
      else {
        const base = q.d.rotacion.length ? q.d.rotacion : datos.personas.filter((p) => p.estado !== "invitada" && p.nivel !== "leer").map((p) => p.id);
        const posibles = base.filter((p) => p !== actual && datos.personas.some((x) => x.id === p) && !turnos.ausencias.some((a) => a.persona === p && a.desde <= dia && dia <= a.hasta));
        destino = elegirDeLaRotacion(posibles, base, turnos.hechos.filter((h) => h.quehacer === q.id), datos.personas);
      }
      if (!destino) throw new DomainError("invalido", "no hay a quién pasarle el turno: nadie más está disponible");
      if (destino === actual) throw new DomainError("invalido", "ese turno ya es de esa persona");
      const hecho = await cambia(ctx.tx, datos, "quehaceres", q.id, q.version, { responsable_id: destino }, e.motivo);
      return { quehacer: q.id, version: hecho.record.version, tarea: q.d.tarea, proxima: q.d.proxima, le_toca_a: nombreDe(datos, destino), antes: actual ? nombreDe(datos, actual) : null };
    },
  }),

  defineAction({
    id: "casa.registrar_ausencia",
    descripcion: "Anota que alguien no está (viaje, guardia…): sus turnos se saltan esos días y vuelve a la rotación cuando regresa. Cada quien anota la suya; quien define el área, la de cualquiera.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, persona: personaEntrada.optional().describe("Quién no está; por omisión, tú."), desde: fecha, hasta: fecha, nota: z.string().trim().max(200).optional(), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ ausencia: id, persona: z.string(), desde: z.string(), hasta: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, desde: "2026-12-20", hasta: "2026-12-27", nota: "Viaje", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const yo = yoDe(ctx);
      const quien = e.persona ? refDePersona(datos, e.persona, yo) : personaDe(datos, yo);
      if (quien.id !== yo && !(await puedeDefinir(ctx.tx, e.area))) throw new DomainError("sin_permiso", "cada quien anota su ausencia; la de otra persona la anota quien define el área");
      if (e.desde > e.hasta) throw new DomainError("invalido", "«hasta» no puede ser antes que «desde»");
      const hecho = await alta(ctx.tx, datos, "ausencias", { persona: quien.id, desde: e.desde, hasta: e.hasta, motivo: e.nota ?? null }, e.motivo);
      return { ausencia: hecho.recordId, persona: quien.nombre, desde: e.desde, hasta: e.hasta };
    },
  }),

  // ---------- vencimientos y despensa ----------

  defineAction({
    id: "casa.registrar_vencimiento",
    descripcion: "Anota algo que vence: un servicio, una garantía, una revisión, un seguro. Con «cada_meses» se repite al cumplirlo; «avisar_con_dias» dice con cuánta anticipación sale como «pronto» (7 por omisión).",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      concepto: texto,
      fecha: fecha.optional().describe("Cuándo vence. Sin ella, con «compra_el» y «garantia_meses» se calcula."),
      compra_el: fecha.optional().describe("Fecha de compra de un aparato (con «garantia_meses» calcula cuándo vence la garantía)."),
      garantia_meses: z.number().int().min(1).max(240).optional(),
      tipo: z.enum(["Mantenimiento", "Servicio", "Seguro", "Garantía", "Contrato", "Trámite"]).optional(),
      costo: monto.optional().describe("Lo que costará, en pesos (estimado)."),
      cada_meses: z.number().int().min(1).max(120).optional(),
      avisar_con_dias: z.number().int().min(0).max(365).optional(),
      pago: z.boolean().optional().describe("true: es un pago de la casa (luz, agua, renta…): al cumplirlo se pide lo que costó y se compara con el anterior."),
      servicio: z.enum(SERVICIOS).optional().describe("Luz, Agua o Gas: un pago de ese servicio guarda además su consumo y alimenta el panel «Energía». Pide «pago»: true."),
      unidad: z.enum(["kWh", "m³", "litros"]).optional().describe("La unidad del consumo: kWh (luz), m³ (agua) y litros o m³ (gas). Sin ella, la de siempre del servicio."),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ vencimiento: id, version: z.number().int(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, concepto: "Servicio del boiler", fecha: "2027-01-20", tipo: "Mantenimiento" as const, costo: "800.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      if (e.pago && !datos.conPagos) throw sinPagos();
      const unidad = definirServicio(datos, e.servicio, e.unidad, e.pago);
      if ((e.compra_el || e.garantia_meses) && !datos.conGarantias) throw new DomainError("invalido", "esta área todavía no guarda garantías: quien la administra la pone al día («actualizar_casa»)");
      if ((e.compra_el === undefined) !== (e.garantia_meses === undefined)) throw new DomainError("invalido", "una garantía lleva «compra_el» y «garantia_meses», las dos");
      const vence = e.fecha ?? (e.compra_el && e.garantia_meses ? vencimientoDeGarantia(e.compra_el, e.garantia_meses) : undefined);
      if (!vence) throw new DomainError("invalido", "falta «fecha» (o «compra_el» y «garantia_meses» para calcularla)");
      const hecho = await alta(ctx.tx, datos, "vencimientos", { concepto: e.concepto, fecha: vence, tipo: e.tipo ?? (e.garantia_meses ? "Garantía" : null), costo: e.costo !== undefined ? centavos(e.costo, "costo") : null, hecho: false, cada_meses: e.cada_meses ?? null, aviso_dias: e.avisar_con_dias ?? null, ...(datos.conPagos ? { pago: e.pago === true } : {}), ...(e.servicio ? { servicio: e.servicio, unidad } : {}), ...(e.compra_el ? { compra_el: e.compra_el, garantia_meses: e.garantia_meses } : {}) }, e.motivo);
      return { vencimiento: hecho.recordId, version: hecho.record.version };
    },
  }),

  defineAction({
    id: "casa.cumplir_vencimiento",
    descripcion: "Marca un vencimiento como hecho. Si se repite («cada_meses»), no se cierra: pasa a su siguiente fecha. Si ya estaba hecho, no lo repite. Con «monto» guarda el pago. " + CON_FINANZAS,
    permiso: "datos",
    prueba: true,
    dinero: true,
    entrada: z.strictObject({ area, vencimiento: texto.describe("El vencimiento (por su nombre) o su id."), fecha: fecha.optional().describe("El día en que se hizo; por omisión, hoy."), monto: monto.optional().describe("Lo que costó de verdad, en pesos (un pago de la casa): se guarda y se compara con el anterior."), consumo: z.number().positive().max(1_000_000).optional().describe("Lo que se consumió en el periodo, en la unidad del servicio (kWh, m³, litros). Solo con «monto» y en un pago de luz, agua o gas."),
      servicio: z.enum(SERVICIOS).optional().describe("Marca este pago como luz, agua o gas si aún no lo es; un pago que ya tiene servicio no lo cambia."),
      unidad: z.enum(["kWh", "m³", "litros"]).optional().describe("La unidad del consumo, si no es la de siempre del servicio (el gas puede ser litros o m³)."),
      vence: fecha.optional().describe("La fecha de vencimiento que se veía al tocar «Pagado» o «Hecho». Si ya no es la del registro (otra persona lo cumplió antes, o la pantalla estaba vieja), no escribe nada y responde «ya_estaba»."), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ vencimiento: id, version: z.number().int(), concepto: z.string(), ya_estaba: z.boolean(), siguiente: z.string().nullable().describe("La nueva fecha si se repite."), lote: id.nullable().describe("Con él, «deshacer_carga» regresa la fecha y los pagos como estaban."), pago: id.nullable().optional().describe("El pago que quedó guardado, si se dijo cuánto fue."), pagado: z.string().nullable(), anterior: z.string().nullable(), diferencia: z.string().nullable().describe("Cuánto más (positivo) o menos (negativo) que el pago anterior, en pesos."), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, vencimiento: "Servicio del boiler", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pre = await leer(ctx.tx, e.area);
      const elegido = registroDe(pre.vencimientos, e.vencimiento, (d) => d.concepto, "un vencimiento");
      await bloquear(ctx.tx, elegido.id);
      const datos = await leer(ctx.tx, e.area);
      const v = datos.vencimientos.find((x) => x.id === elegido.id)!;
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      if (v.d.hecho) return { vencimiento: v.id, version: v.version, concepto: v.d.concepto, ya_estaba: true, siguiente: null, lote: null, pagado: null, anterior: null, diferencia: null };
      // con el candado ya se ve lo que hizo la otra persona: si la fecha cambió, quien toca ve una pantalla vieja y no se avanza dos veces
      if (e.vence !== undefined && e.vence !== v.d.fecha) return { vencimiento: v.id, version: v.version, concepto: v.d.concepto, ya_estaba: true, siguiente: null, lote: null, pagado: null, anterior: null, diferencia: null };
      if (e.monto !== undefined && !datos.conPagos) throw sinPagos();
      const servicio = v.d.servicio ?? e.servicio ?? null;
      if (e.consumo !== undefined && (e.monto === undefined || !servicio)) throw new DomainError("invalido", "el consumo va con el «monto» de un pago de luz, agua o gas (elige el «servicio»)");
      const unidad = servicio ? definirServicio(datos, servicio, e.unidad ?? v.d.unidad ?? undefined, true) : null;
      const real = e.monto !== undefined ? centavos(e.monto) : null;
      const siguiente = v.d.cada_meses ? siguienteVencimiento(v.d.fecha, v.d.cada_meses, dia) : null;
      const base = siguiente ? { fecha: siguiente, hecho: false, hecho_el: dia } : { hecho: true, hecho_el: dia };
      // el pago de ahora pasa a «último» y el que era último, a «anterior»: con eso se compara el siguiente recibo
      const marca = !v.d.servicio && servicio ? { servicio, unidad } : {};
      const patch = real === null ? { ...base, ...marca } : { ...base, ...marca, ultimo_pago: real, pago_anterior: v.d.ultimo_pago ?? null };
      const lote = randomUUID();
      const hecho = await cambia(ctx.tx, datos, "vencimientos", v.id, v.version, patch, e.motivo, lote);
      const pago = real !== null && datos.colecciones.pagos_hechos ? await alta(ctx.tx, datos, "pagos_hechos", { concepto: v.d.concepto, fecha: dia, monto: real, moneda: "MXN", vencimiento: v.id, ...(servicio && datos.conEnergia ? { servicio, unidad, consumo: e.consumo ?? null } : {}) }, e.motivo, { lote }) : null;
      const dif = real === null ? null : diferenciaConElAnterior(real, v.d.ultimo_pago);
      return { vencimiento: v.id, version: hecho.record.version, concepto: v.d.concepto, ya_estaba: false, siguiente, lote, pago: pago?.recordId ?? null, pagado: real === null ? null : pesos(real), anterior: v.d.ultimo_pago == null ? null : pesos(v.d.ultimo_pago), diferencia: dif === null ? null : pesos(dif) };
    },
  }),

  defineAction({
    id: "casa.anotar_pago",
    descripcion: `Anota algo que se pagó para la casa y que no se reparte ni es un vencimiento: el súper, el plomero, un foco. Para cumplir un pago que vence, «cumplir_vencimiento»; para repartirlo entre personas, «registrar_gasto». ${CON_FINANZAS}`,
    permiso: "datos",
    prueba: true,
    dinero: true,
    entrada: z.strictObject({ area, concepto: texto, monto, moneda: moneda.default("MXN"), fecha: fecha.optional(), huella, motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ pago: id, version: z.number().int(), repetido: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, concepto: "Plomero", monto: "650.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      if (!datos.colecciones.pagos_hechos) throw sinPagos();
      const hecho = await alta(ctx.tx, datos, "pagos_hechos", { concepto: e.concepto, fecha: e.fecha ?? (await hoyDe(ctx.tx)), monto: centavos(e.monto), moneda: e.moneda, vencimiento: null }, e.motivo, { huella: e.huella ? `pago|${e.huella}` : undefined });
      return { pago: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated };
    },
  }),

  defineAction({
    id: "casa.ajustar_despensa",
    descripcion: "Cambia lo que hay en la despensa: fija la «cantidad» o suma o resta con «cambio». Si el producto no existe, lo crea (con su «minimo» para avisar).",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      producto: texto,
      cantidad: z.number().int().min(0).optional().describe("Lo que hay ahora."),
      cambio: z.number().int().optional().describe("Lo que se suma o resta (negativo)."),
      minimo: z.number().int().min(0).optional().describe("Con cuánto se avisa que falta."),
      caduca: fecha.optional(),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ producto: id, version: z.number().int(), nombre: z.string(), cantidad: z.number().int(), falta: z.boolean(), creado: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, producto: "Arroz", cantidad: 2, minimo: 1, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      if ((e.cantidad === undefined) === (e.cambio === undefined)) throw new DomainError("invalido", "manda «cantidad» (lo que hay) o «cambio» (lo que se suma o resta), una de las dos");
      const pre = await leer(ctx.tx, e.area);
      const buscado = normalizeConcept(e.producto);
      const hallado = pre.despensa.find((x) => x.id === e.producto || normalizeConcept(x.d.producto) === buscado);
      if (!hallado) {
        if (e.cantidad === undefined) throw new DomainError("no_existe", `«${e.producto}» no está en la despensa: para crearlo manda «cantidad»`);
        const hecho = await alta(ctx.tx, pre, "despensa", { producto: e.producto, cantidad: e.cantidad, minimo: e.minimo ?? null, lugar: null, caduca: e.caduca ?? null }, e.motivo);
        return { producto: hecho.recordId, version: hecho.record.version, nombre: e.producto, cantidad: e.cantidad, falta: e.minimo !== undefined && e.cantidad <= e.minimo, creado: true };
      }
      await bloquear(ctx.tx, hallado.id);
      const datos = await leer(ctx.tx, e.area);
      const x = datos.despensa.find((y) => y.id === hallado.id)!;
      const cantidad = e.cantidad ?? Math.max(0, (x.d.cantidad ?? 0) + e.cambio!);
      const patch: Record<string, unknown> = { cantidad };
      if (e.minimo !== undefined) patch.minimo = e.minimo;
      if (e.caduca !== undefined) patch.caduca = e.caduca;
      const hecho = await cambia(ctx.tx, datos, "despensa", x.id, x.version, patch, e.motivo);
      const minimo = e.minimo ?? x.d.minimo;
      return { producto: x.id, version: hecho.record.version, nombre: x.d.producto, cantidad, falta: minimo !== null && cantidad <= minimo, creado: false };
    },
  }),

  defineAction({
    id: "casa.pasar_a_super",
    descripcion: "Pone en la lista del súper lo que falta en la despensa (lo que está en su mínimo o por debajo) y aún no está en la lista. Sin «productos», todo lo que falta.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, productos: z.array(texto).max(50).optional().describe("Solo estos de la despensa (por su nombre)."), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ anadidos: z.array(z.string()), ya_estaban: z.array(z.string()), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const piden = e.productos?.map(normalizeConcept);
      const faltan = datos.despensa.filter((x) => x.d.minimo !== null && (x.d.cantidad ?? 0) <= x.d.minimo && (!piden || piden.includes(normalizeConcept(x.d.producto))));
      const anadidos: string[] = [];
      const ya: string[] = [];
      for (const x of faltan) {
        if (datos.super.some((s) => !s.d.comprado && normalizeConcept(s.d.cosa) === normalizeConcept(x.d.producto))) {
          ya.push(x.d.producto);
          continue;
        }
        await alta(ctx.tx, datos, "super", { cosa: x.d.producto, cantidad: null, lugar: null, comprado: false, nota: "Falta en la despensa" }, e.motivo);
        anadidos.push(x.d.producto);
      }
      return { anadidos, ya_estaban: ya };
    },
  }),

  // ---------- dinero entre personas ----------

  defineAction({
    id: "casa.registrar_gasto",
    descripcion:
      "Registra un gasto compartido de la casa y lo reparte entre personas: quién pagó y cuánto le toca a cada una. Sin «reparto», en partes iguales entre quienes pueden anotar gastos en el área; con «entre», iguales entre ellas; con «proporciones», por peso (2 y 1: dos tercios y un tercio); con «partes», montos exactos que deben sumar el total. El centavo que sobra lo absorbe quien pagó. Responde cómo quedan tus saldos. Los saldos no se guardan: se calculan. En Finanzas va lo que pagaste, no tu parte. " + CON_FINANZAS,
    permiso: "datos",
    prueba: true,
    dinero: true,
    confirmar: {
      monto: (e) => centavosOCero(e.monto),
      estado: async (ctx, e) => saldosDe(await leer(ctx.tx, e.area)),
      mensaje: (m, e) => `este gasto de ${pesos(m)} («${e.concepto.slice(0, 60)}») lo pagó ${e.pago ?? "quien lo registra"}`,
    },
    entrada: z.strictObject({
      area,
      concepto: texto,
      monto,
      moneda: moneda.default("MXN"),
      pago: personaEntrada.optional().describe("Quién pagó; por omisión, tú. A nombre de otra persona solo lo registra quien define el área."),
      fecha: fecha.optional(),
      reparto: z
        .strictObject({
          entre: z.array(personaEntrada).min(1).max(12).optional().describe("Partes iguales entre estas personas."),
          proporciones: z.array(z.strictObject({ persona: personaEntrada, peso: z.number().int().min(1).max(1000) })).min(1).max(12).optional().describe("Por peso: 2 y 1 son dos tercios y un tercio."),
          partes: z.array(z.strictObject({ persona: personaEntrada, monto })).min(1).max(12).optional().describe("Lo que le toca a cada una, en pesos; deben sumar el total."),
        })
        .optional(),
      nota: z.string().trim().max(500).optional(),
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({
      gasto: id,
      version: z.number().int(),
      repetido: z.boolean(),
      monto: z.string(),
      partes: z.array(z.object({ persona: z.string(), monto: z.string() })),
      saldos: salidaSaldos,
      lote: id.nullable().describe("Con él, «deshacer_carga» quita el gasto y su reparto juntos."),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, concepto: "Súper del sábado", monto: "900.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const yo = yoDe(ctx);
      const total = centavos(e.monto);
      const quien = e.pago ? refDePersona(datos, e.pago, yo) : personaDe(datos, yo);
      if (quien.id !== yo && !(await puedeDefinir(ctx.tx, e.area))) throw new DomainError("sin_permiso", "quién pagó lo anota cada quien: el gasto que pagó otra persona lo registra ella misma o quien define el área");
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const dados = [e.reparto?.entre, e.reparto?.proporciones, e.reparto?.partes].filter((x) => x !== undefined).length;
      if (dados > 1) throw new DomainError("invalido", "el reparto es «entre», «proporciones» o «partes», uno solo");
      let partes: { persona: string; monto: number }[];
      const unicas = (ids: string[]) => {
        if (new Set(ids).size !== ids.length) throw new DomainError("invalido", "una persona aparece dos veces en el reparto");
      };
      if (e.reparto?.partes) {
        const ps = e.reparto.partes.map((p) => ({ persona: refDePersona(datos, p.persona, yo).id, monto: centavos(p.monto, "monto de una parte") }));
        unicas(ps.map((p) => p.persona));
        const suma = ps.reduce((a, p) => a + p.monto, 0);
        if (suma !== total) throw new DomainError("invalido", `las partes suman ${pesos(suma)} y el gasto es de ${pesos(total)}: tienen que sumar lo mismo`);
        partes = ps;
      } else {
        const gente = e.reparto?.proporciones
          ? e.reparto.proporciones.map((p) => ({ id: refDePersona(datos, p.persona, yo).id, peso: p.peso }))
          : (e.reparto?.entre ? e.reparto.entre.map((p) => refDePersona(datos, p, yo)) : quienesParticipan(datos)).map((p) => ({ id: p.id, peso: 1 }));
        unicas(gente.map((g) => g.id));
        const cuotas = repartir(total, gente.map((g) => g.peso), gente.findIndex((g) => g.id === quien.id));
        partes = gente.map((g, i) => ({ persona: g.id, monto: cuotas[i]! })).filter((p) => p.monto > 0);
      }
      const lote = randomUUID();
      const gasto = await alta(ctx.tx, datos, "gastos", { fecha: dia, concepto: e.concepto, monto: total, moneda: e.moneda, pago: quien.id, nota: e.nota ?? null }, e.motivo, { huella: e.huella ? `gasto|${e.huella}` : undefined, lote });
      if (gasto.repeated) return { gasto: gasto.recordId, version: gasto.record.version, repetido: true, monto: pesos(total), partes: [], saldos: saldosTuyos(datos, dia, yo), lote: null };
      for (const p of partes) await alta(ctx.tx, datos, "partes", { gasto: gasto.recordId, persona: p.persona, monto: p.monto, moneda: e.moneda }, e.motivo, { lote });
      const despues = await leer(ctx.tx, e.area);
      return {
        gasto: gasto.recordId,
        version: gasto.record.version,
        repetido: false,
        monto: pesos(total),
        partes: partes.map((p) => ({ persona: nombreDe(despues, p.persona), monto: pesos(p.monto) })),
        saldos: saldosTuyos(despues, dia, yo),
        lote,
      };
    },
  }),

  defineAction({
    id: "casa.liquidar",
    descripcion:
      "Registra que una persona le pagó a otra para saldar lo que le debe: entra a la misma cuenta que los gastos y baja el saldo de las dos. Sin «monto», liquida todo lo que «de» le debe a «a» según los pagos mínimos. Lo registra quien paga o quien recibe (o quien define el área).",
    permiso: "datos",
    prueba: true,
    confirmar: {
      monto: (e, ctx) => montoDeLiquidacion(ctx, e),
      estado: async (ctx, e) => saldosDe(await leer(ctx.tx, e.area)),
      mensaje: (m, e) => `esta liquidación pasa ${pesos(m)} de ${(e.de ?? "quien la registra").slice(0, 60)} a ${e.a.slice(0, 60)}`,
    },
    entrada: z.strictObject({
      area,
      de: personaEntrada.optional().describe("Quién pagó; por omisión, tú."),
      a: personaEntrada.describe("Quién recibió."),
      monto: monto.optional().describe("Sin él, todo lo que «de» le debe a «a»."),
      moneda: moneda.default("MXN"),
      fecha: fecha.optional(),
      nota: z.string().trim().max(500).optional(),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ liquidacion: id, version: z.number().int(), monto: z.string(), saldos: salidaSaldos, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, a: "Ana", monto: "300.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      // Dos liquidaciones simultáneas no deben aprobar ambas el mismo saldo leído.
      await ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`liquidaciones:${e.area}`]);
      const datos = await leer(ctx.tx, e.area);
      const yo = yoDe(ctx);
      const de = e.de ? personaParaLiquidacion(datos, e.de, yo, e.moneda) : personaDe(datos, yo);
      const a = personaParaLiquidacion(datos, e.a, yo, e.moneda);
      if (de.id === a.id) throw new DomainError("invalido", "una liquidación es de una persona a otra, no a sí misma");
      if (yo !== de.id && yo !== a.id && !(await puedeDefinir(ctx.tx, e.area))) throw new DomainError("sin_permiso", "una liquidación la registra quien paga o quien recibe (o quien define el área)");
      let centavosPagados: number;
      if (e.monto !== undefined) centavosPagados = centavos(e.monto);
      else {
        centavosPagados = transferencias(saldosDe(datos)[e.moneda] ?? {}).find((p: Pago) => p.de === de.id && p.a === a.id)?.monto ?? 0;
        if (!centavosPagados) throw new DomainError("invalido", `${de.nombre} no le debe nada a ${a.nombre} en ${e.moneda}: manda «monto» si quieres registrar un pago de todos modos`);
      }
      const saldo = saldosDe(datos)[e.moneda] ?? {};
      const deuda = Math.min(Math.max(0, -(saldo[de.id] ?? 0)), Math.max(0, saldo[a.id] ?? 0));
      if (centavosPagados > deuda) throw new DomainError("invalido", `el saldo actual permite liquidar hasta ${pesos(deuda)} de ${de.nombre} a ${a.nombre}; vuelve a leer los saldos`);
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const hecho = await alta(ctx.tx, datos, "liquidaciones", { fecha: dia, de: de.id, a: a.id, monto: centavosPagados, moneda: e.moneda, nota: e.nota ?? null }, e.motivo);
      const despues = await leer(ctx.tx, e.area);
      return { liquidacion: hecho.recordId, version: hecho.record.version, monto: pesos(centavosPagados), saldos: saldosTuyos(despues, dia, yo) };
    },
  }),

  // ---------- menú de la semana ----------

  defineAction({
    id: "casa.poner_en_menu",
    descripcion: "Pone en el menú de la casa lo que se cocina un día: una receta del Recetario (manda su id en «receta» y su nombre en «nombre») o texto libre como «Sobras». Si ese mismo platillo ya está ese día y momento, no lo repite y lo dice. Solo en áreas con la colección «menu» (quien administra la crea con «actualizar_casa»). No agrega nada al súper: para eso está «receta_al_super» del Recetario.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      fecha: fecha.describe("El día, AAAA-MM-DD."),
      momento: z.enum(MOMENTOS).default("comida"),
      nombre: texto.describe("Qué se cocina: el nombre de la receta o texto libre."),
      receta: z.string().trim().min(1).max(100).optional().describe("El id de la receta del Recetario, si es una."),
      porciones: z.number().int().min(1).max(100).optional(),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({ registro: id, version: z.number().int(), repetido: z.boolean().describe("true si ya estaba y no se escribió nada."), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, fecha: "2026-12-21", momento: "cena" as const, nombre: "Sopa de lentejas", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`menu:${e.area}:${e.fecha}`]);
      const datos = await leer(ctx.tx, e.area);
      if (!datos.conMenu) throw sinMenu();
      const ya = datos.menu.find((m) => m.d.fecha === e.fecha && m.d.momento === e.momento && normalizeConcept(m.d.nombre) === normalizeConcept(e.nombre));
      if (ya) return { registro: ya.id, version: ya.version, repetido: true };
      const hecho = await alta(ctx.tx, datos, "menu", { fecha: e.fecha, momento: e.momento, nombre: e.nombre, receta: e.receta ?? null, porciones: e.porciones ?? null }, e.motivo);
      return { registro: hecho.recordId, version: hecho.record.version, repetido: false };
    },
  }),

  defineAction({
    id: "casa.quitar_del_menu",
    descripcion: "Quita un platillo del menú (se archiva, no se borra; «deshacer» lo devuelve). Manda su «registro» y la «version» que leíste en «resumen_casa» con «menu»; si cambió, responde «conflicto».",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, registro: id.describe("El renglón del menú."), version: z.number().int().min(1), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ registro: id, nombre: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, registro: "00000000-0000-4000-8000-000000000000", version: 1, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      if (!datos.conMenu) throw sinMenu();
      const m = datos.menu.find((x) => x.id === e.registro);
      if (!m) throw new DomainError("no_existe", "ese platillo no está en el menú de esta área");
      await applyChange(ctx.tx, { collectionId: datos.colecciones.menu!, recordId: m.id, change: { kind: "archive", version: e.version }, reason: e.motivo });
      return { registro: m.id, nombre: m.d.nombre };
    },
  }),

  ...accionesDeConversion,
  ...accionesDeAnotaciones,
  ...accionesDeInventario,
  ...accionesDeCuartos,
  ...accionesDeLecturas,
  ...accionesDePlantas,
];
