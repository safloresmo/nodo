import { randomUUID } from "node:crypto";
import { DomainError, centsToPesos } from "@nodo/core";
import { type Tx, applyChange } from "@nodo/db";
import { type ActionContext, type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { estimar, perfilVigente } from "./calculos.ts";
import { type Entrada, type ItemDeRecibo, type VistaCotejo, arreglosEntre, compararCotejo, pendientesDelCotejo } from "./cotejo.ts";
import { type ReciboConLineas, coleccionesDeCotejo, deduccionesDelCotejo, leerGuardado, leerRecibosDeTrabajo } from "./cotejo-leer.ts";
import { type ComprobanteLeido, TOPES_DE_LOTE, leerLote } from "./cotejo-xml.ts";
import { area, centavos, delArea, ejercicio, fecha, id, motivo } from "./comun.ts";
import { ahora, candado } from "./contexto.ts";
import { type Datos, hoyDe, leer } from "./leer.ts";
import { AVISO } from "./resumen.ts";

// «Cotejo con el SAT»: compara lo que Nodo tiene con lo que la persona trae del SAT. Nodo no entra al SAT ni pide contraseña, CIEC ni
// e.firma: la persona baja sus archivos y aquí se leen. Solo se guardan fechas, montos y folios. Lo que se trae del SAT demuestra que
// el comprobante existe, no que siga vigente.

const prueba = camposDeDinero.prueba;
const salidaPrueba = { prueba: z.literal(true).optional() };

const requerirCotejo = async (tx: Tx, areaId: string): Promise<Record<string, string>> => {
  const cols = await coleccionesDeCotejo(tx, areaId);
  if (!cols) throw new DomainError("invalido", "esta área de Impuestos necesita ponerse al día para guardar el cotejo: quien la administra lo hace con «actualizar_impuestos»", { actualizar: true });
  return cols;
};

const rfcDeLaPersona = (datos: Datos): string | null => [...datos.perfiles].sort((a, b) => b.d.desde_ejercicio - a.d.desde_ejercicio).find((p) => p.d.rfc)?.d.rfc ?? null;

/** Todo lo que el cotejo compara de un ejercicio, leído con el permiso de quien mira. */
async function armar(tx: Tx, datos: Datos, areaId: string, cols: Record<string, string>, ej: number, hoy: string) {
  const perfil = perfilVigente(datos.perfiles, ej);
  const { area: trabajo, recibos } = await leerRecibosDeTrabajo(tx, datos, ej, perfil?.d.area_trabajo ?? null);
  const guardado = await leerGuardado(tx, cols, ej);
  const entrada: Entrada = { ejercicio: ej, hoy, recibos, comprobantes: guardado.comprobantes, cargas: guardado.cargas, deducciones: deduccionesDelCotejo(datos, ej), notas: guardado.notas };
  return { entrada, recibos, trabajo, guardado, vista: compararCotejo(entrada) };
}

const DINERO = new Set(["ganado", "retenido", "ganado_nodo", "ganado_sat", "isr_nodo", "isr_sat", "diferencia", "diferencia_retenido", "monto", "monto_sat", "importe", "neto"]);
function aPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => aPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, aPesos(v, k)]));
  return DINERO.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}

const escribe = (tx: Tx, coleccion: string, data: Record<string, unknown>, razon: string, lote: string) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data }, reason: razon, unit: "centavos", batch: lote });
const cambia = (tx: Tx, coleccion: string, registro: string, version: number, patch: Record<string, unknown>, razon: string, lote: string) => applyChange(tx, { collectionId: coleccion, recordId: registro, change: { kind: "update", patch, version }, reason: razon, unit: "centavos", batch: lote });

/** Lo que se corrige en Trabajo: las deducciones del recibo con el ISR que dice el SAT (todo el ISR va en su primera línea). */
function correccionDe(r: ReciboConLineas, isrSat: number) {
  const lineas = r.deducciones.map((l) => ({ ...l }));
  const deIsr = lineas.filter((l) => l.grupo === "isr");
  if (deIsr.length) {
    const otras = deIsr.slice(1).reduce((a, l) => a + l.importe, 0);
    if (isrSat < otras) return null;
    deIsr[0]!.importe = isrSat - otras;
  } else if (isrSat > 0) lineas.push({ tipo: "002", concepto: "ISR", clave: null, grupo: "isr", importe: isrSat });
  return { recibo: r.id, version: r.version, deducciones: lineas.map((l) => ({ tipo: l.tipo, concepto: l.concepto, ...(l.clave ? { clave: l.clave } : {}), ...(l.grupo ? { grupo: l.grupo } : {}), importe: centsToPesos(l.importe) })) };
}

const REGLAS = (parametros: Datos["parametros"], ej: number) => {
  const deCorreccion = parametros.filter((p) => p.d.clase === "regla_anual" && p.d.regla === "correccion_de_recibos");
  const corregir = deCorreccion.find((p) => p.d.ejercicio === ej);
  const anterior = deCorreccion.filter((p) => p.d.ejercicio < ej).sort((x, y) => y.d.ejercicio - x.d.ejercicio)[0];
  return [
    { titulo: "Qué datos trae el visor", valor: "Acumulado por año, por patrón y por mes, y cada recibo", detalle: "PDF, Excel y XML", fuente: "SAT, guía del Visor de comprobantes de nómina del trabajador, versión 1.1" },
    { titulo: "Qué gastos de salud cuentan", valor: "Con factura y pagados con tarjeta, transferencia o cheque", detalle: "Efectivo, no", fuente: "Ley del ISR, artículo 151, fracción I" },
    { titulo: "Facturas sin clasificar", valor: "Se pueden revisar y reclasificar en la declaración", detalle: "Con sus papeles", fuente: "SAT, guía de llenado del ejercicio 2025, apartado 2.3" },
    corregir?.d.fecha
      ? { titulo: `Corregir recibos de ${ej}`, valor: `Hasta el ${corregir.d.fecha}`, detalle: corregir.d.fundamento ?? "", fuente: corregir.d.fuente ?? "Resolución Miscelánea Fiscal" }
      : { titulo: `Corregir recibos de ${ej}`, valor: "Por publicarse", detalle: anterior?.d.fecha ? `El año pasado fue el ${anterior.d.fecha}` : "Sin fecha todavía", fuente: anterior?.d.fuente ?? "Resolución Miscelánea Fiscal" },
  ];
};

export async function leerCotejoDelEjercicio(ctx: ActionContext, areaId: string, ej: number, hoyPedido?: string) {
  const { datos, hoy, origen } = await ahora(ctx, areaId, ej, hoyPedido);
  const cols = await coleccionesDeCotejo(ctx.tx, areaId);
  return { datos, hoy, origen, cols };
}

export const accionesDeCotejo: ActionDef[] = [
  defineAction({
    id: "impuestos.cotejo",
    descripcion:
      "La pantalla «Cotejo» de un ejercicio, ya armada y como ESTIMADO (no asesoría fiscal): compara los recibos de nómina de Trabajo y las deducciones de Impuestos con lo que la persona trajo del SAT (comprobantes en XML o los totales del visor escritos a mano). Cada recibo sale «cuadra», «falta_en_sat», «no_dicen_lo_mismo», «falta_en_nodo», «aun» (todavía no se paga o es posterior al corte del SAT) o «sin_emparejar» (hay varios iguales y sin folio no se adivina); cada factura, «cuadra», «sin_clasificar», «efectivo» (la ley pide otro medio en gastos de salud), «falta_en_nodo», «falta_en_sat», «no_dicen_lo_mismo» o «nota_de_credito». No decide qué es deducible: explica. En un recibo que no dice lo mismo trae el efecto en el saldo estimado y la corrección lista para «trabajo.corregir_recibo». Nodo no entra al SAT ni pide contraseña o e.firma. Sin «ejercicio», el de hoy.",
    permiso: "leer",
    entrada: z.strictObject({ area, ejercicio: ejercicio.optional(), hoy: fecha.optional() }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const ej = e.ejercicio ?? Number((e.hoy ?? (await hoyDe(ctx.tx))).slice(0, 4));
      const { datos, hoy, origen, cols } = await leerCotejoDelEjercicio(ctx, e.area, ej, e.hoy);
      const perfil = perfilVigente(datos.perfiles, ej);
      const reglas = REGLAS(datos.parametros, ej);
      if (!cols) return { aviso: AVISO, hoy, ejercicio: ej, al_dia: false, reglas };
      const { vista, recibos, trabajo } = await armar(ctx.tx, datos, e.area, cols, ej, hoy);
      const entradaDeEstimar = { ejercicio: ej, datos, retiro: origen.retiro, umaDeFinanzas: origen.uma_de_finanzas, faltanDelOrigen: origen.faltan, avisosDelOrigen: origen.avisos };
      const base = estimar({ ...entradaDeEstimar, lineas: origen.lineas });
      const sentido = (x: typeof base) => (x.saldo ? { sentido: x.saldo.sentido, neto: x.saldo.neto } : null);
      const conEfecto = vista.recibos.map((i: ItemDeRecibo) => {
        if (i.estado !== "no_dicen_lo_mismo" || !i.recibo || i.isr_sat === null || i.isr_nodo === null || !i.difiere.includes("retenido")) return { ...i, efecto: null, correccion: null };
        const r = recibos.find((x) => x.id === i.recibo);
        const correccion = r ? correccionDe(r, i.isr_sat) : null;
        const delta = i.isr_sat - i.isr_nodo;
        const nuevo = estimar({ ...entradaDeEstimar, lineas: origen.lineas.map((l) => (r?.fuente && l.fuente === r.fuente ? { ...l, retenido: l.retenido + delta } : l)) });
        const efecto = r?.fuente && base.saldo && nuevo.saldo ? { antes: sentido(base), despues: sentido(nuevo) } : null;
        return { ...i, efecto, correccion };
      });
      const { firmeza, pendientes } = pendientesDelCotejo(vista);
      const ejercicios = (await ctx.tx.query("select distinct (data->>'ejercicio')::int as e from records where not archived and collection_id = any($1::uuid[]) order by 1", [[cols.cotejo_comprobantes, cols.cotejo_cargas]])).rows.map((r) => r.e as number);
      return aPesos({
        aviso: AVISO,
        al_dia: true,
        ...vista,
        recibos: conEfecto,
        firmeza,
        pendientes,
        ejercicios,
        area_trabajo: trabajo?.area ?? null,
        nombre_trabajo: trabajo?.nombre ?? null,
        rfc_en_perfil: rfcDeLaPersona(datos) !== null,
        perfil: perfil ? { regimenes: perfil.d.regimenes } : null,
        reglas,
      }) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "impuestos.traer_cotejo_xml",
    descripcion:
      "Trae al cotejo comprobantes del SAT en XML (CFDI), varios a la vez: recibos de nómina (tipo N), facturas recibidas (I) y notas de crédito (E). Se guarda solo el folio fiscal, la fecha, el tipo, el monto, el gravado, el exento, el ISR retenido, el uso del CFDI, la forma de pago y un nombre corto del emisor: ni el archivo, ni el RFC, ni la CURP, ni el NSS. Si tu perfil trae RFC, un comprobante de otro receptor se rechaza. Un archivo malo no tira a los demás: la respuesta dice cuál y por qué. El mismo folio no se guarda dos veces. Hasta 100 archivos y 850 KB por lote. «corte» es la fecha en que bajaste los archivos (por omisión hoy): lo posterior a ella en Nodo todavía no aparece en el SAT. Solo muestra que el comprobante existe, no que siga vigente. Responde un «lote» que «deshacer_impuestos» revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      archivos: z.array(z.strictObject({ nombre: z.string().trim().max(120).default("archivo.xml"), xml: z.string().max(1_000_000) })).min(1).max(TOPES_DE_LOTE.archivos),
      corte: fecha.optional().describe("Hasta qué día tiene datos lo que bajaste; por omisión hoy."),
      hoy: fecha.optional(),
      motivo,
      prueba,
    }),
    salida: z.object({
      lote: id.nullable(),
      guardados: z.number().int(),
      repetidos: z.number().int(),
      rechazados: z.array(z.object({ archivo: z.string(), motivo: z.string() })),
      ejercicios: z.array(z.number().int()),
      arreglados: z.number().int(),
      ...salidaPrueba,
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, archivos: [{ nombre: "ejemplo.xml", xml: "<x/>" }], motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const cols = await requerirCotejo(ctx.tx, e.area);
      const datos = await leer(ctx.tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(ctx.tx));
      const corte = e.corte ?? hoy;
      if (corte > hoy) throw new DomainError("invalido", "la fecha de corte no puede ser futura");
      const { leidos, rechazados } = leerLote(e.archivos, rfcDeLaPersona(datos));
      const unicos = [...new Map(leidos.map((c) => [c.uuid, c])).values()];
      const porEjercicio = new Map<number, ComprobanteLeido[]>();
      for (const c of unicos) porEjercicio.set(Number(c.fecha.slice(0, 4)), [...(porEjercicio.get(Number(c.fecha.slice(0, 4))) ?? []), c]);
      const lote = randomUUID();
      let guardados = 0;
      let repetidos = leidos.length - unicos.length;
      let arreglados = 0;
      for (const [ej, comps] of porEjercicio) {
        const antes = await armar(ctx.tx, datos, e.area, cols, ej, hoy);
        const ya = new Set(antes.guardado.comprobantes.map((c) => c.uuid));
        for (const c of comps) {
          if (ya.has(c.uuid)) {
            repetidos++;
            continue;
          }
          await escribe(ctx.tx, cols.cotejo_comprobantes!, { ...c, ejercicio: ej }, e.motivo, lote);
          guardados++;
        }
        // «Traer otra vez» no borra lo anterior: actualiza la carga del ejercicio
        const carga = antes.guardado.cargas.find((x) => x.via === "xml");
        const datosCarga = { ejercicio: ej, via: "xml", corte: carga && carga.corte > corte ? carga.corte : corte, traido: hoy };
        if (carga) await cambia(ctx.tx, cols.cotejo_cargas!, carga.id, carga.version, { corte: datosCarga.corte, traido: hoy }, e.motivo, lote);
        else await escribe(ctx.tx, cols.cotejo_cargas!, datosCarga, e.motivo, lote);
        const despues = await armar(ctx.tx, datos, e.area, cols, ej, hoy);
        for (const a of arreglosEntre(antes.vista, despues.vista)) {
          if (antes.guardado.notas.some((n) => n.estado === "arreglado" && n.clave === a.clave && n.fecha === hoy)) continue;
          await escribe(ctx.tx, cols.cotejo_notas!, { ejercicio: ej, clave: a.clave, estado: "arreglado", en_estado: null, fecha: hoy, etiqueta: a.etiqueta, detalle: a.detalle, monto: a.monto }, e.motivo, lote);
          for (const viva of antes.guardado.notas.filter((n) => n.clave === a.clave && n.estado !== "arreglado")) await applyChange(ctx.tx, { collectionId: cols.cotejo_notas!, recordId: viva.id, change: { kind: "archive", version: viva.version }, reason: e.motivo, batch: lote });
          arreglados++;
        }
      }
      return { lote: guardados || arreglados || porEjercicio.size ? lote : null, guardados, repetidos, rechazados, ejercicios: [...porEjercicio.keys()].sort(), arreglados };
    },
  }),

  defineAction({
    id: "impuestos.traer_cotejo_totales",
    descripcion:
      "Anota a mano los totales que dice el visor de nómina del SAT de un ejercicio: cuántos recibos, lo ganado, lo retenido y la fecha de corte del visor. Con eso el cotejo compara totales (no recibo por recibo). Si ya había totales de ese ejercicio los actualiza; lo anterior queda en el libro. Nodo no entra al SAT: los escribe la persona. Responde un «lote» que «deshacer_impuestos» revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      ejercicio,
      recibos: z.number().int().min(0).max(100_000).describe("Cuántos recibos dice el visor."),
      ganado: z.union([z.string(), z.number()]).describe("Lo ganado que dice el visor, en pesos."),
      retenido: z.union([z.string(), z.number()]).describe("El ISR retenido que dice el visor, en pesos (puede ser 0)."),
      corte: fecha.describe("La fecha de corte que muestra el visor."),
      hoy: fecha.optional(),
      motivo,
      prueba,
    }),
    salida: z.object({ lote: id, carga: id, actualizada: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ejercicio: 2020, recibos: 24, ganado: "1000.00", retenido: "100.00", corte: "2020-12-01", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const cols = await requerirCotejo(ctx.tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(ctx.tx));
      if (e.corte > hoy) throw new DomainError("invalido", "la fecha de corte no puede ser futura");
      if (e.corte < `${e.ejercicio}-01-01`) throw new DomainError("invalido", "la fecha de corte es anterior al ejercicio");
      const datosCarga = { ejercicio: e.ejercicio, via: "totales", corte: e.corte, recibos: e.recibos, ganado: centavos(e.ganado, "ganado", true), retenido: centavos(e.retenido, "retenido", true), traido: hoy };
      const previa = (await leerGuardado(ctx.tx, cols, e.ejercicio)).cargas.find((c) => c.via === "totales");
      const lote = randomUUID();
      const hecho = previa ? await cambia(ctx.tx, cols.cotejo_cargas!, previa.id, previa.version, datosCarga, e.motivo, lote) : await escribe(ctx.tx, cols.cotejo_cargas!, datosCarga, e.motivo, lote);
      return { lote, carga: hecho.recordId, actualizada: previa !== undefined };
    },
  }),

  defineAction({
    id: "impuestos.anotar_cotejo",
    descripcion:
      "Anota qué hizo la persona con un renglón del cotejo, con su fecha: «confirmado» (un recibo que no está entre los archivos traídos: ya lo buscó en el visor del SAT y tampoco está; solo entonces se puede decir que falta en el SAT), «pedido» (ya se lo pidió al patrón o al emisor), «entendido» (lo vio y lo deja así) o «arreglado» (ya cuadra; por ejemplo tras corregir el recibo en Trabajo). El renglón se identifica con su «clave» (la que da «cotejo»); Nodo comprueba que exista y toma de ahí su estado, su nombre y su monto. «pedido» y «entendido» valen mientras el renglón siga igual. Responde un «lote» que «deshacer_impuestos» revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      ejercicio,
      clave: z.string().regex(/^[rsfd]:[0-9a-f-]{36}$/, "la clave es la que da «cotejo»"),
      estado: z.enum(["pedido", "entendido", "arreglado", "confirmado"]),
      detalle: z.string().trim().min(1).max(120).optional().describe("Con «arreglado»: cómo quedó, por ejemplo «Corregiste tu recibo»."),
      hoy: fecha.optional(),
      motivo,
      prueba,
    }),
    salida: z.object({ lote: id, nota: id, ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ejercicio: 2098, clave: `r:${e.registro}`, estado: "entendido" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const cols = await requerirCotejo(ctx.tx, e.area);
      const datos = await leer(ctx.tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(ctx.tx));
      const { vista, guardado } = await armar(ctx.tx, datos, e.area, cols, e.ejercicio, hoy);
      const item = [...vista.recibos, ...vista.facturas].find((i) => i.clave === e.clave);
      if (!item) throw new DomainError("no_existe", "ese renglón ya no está en el cotejo: vuelve a abrirlo");
      const etiqueta = "concepto" in item ? item.concepto : `Recibo del ${item.fecha}`;
      const monto = "concepto" in item ? item.monto : (item.isr_nodo ?? item.isr_sat);
      const lote = randomUUID();
      if (e.estado === "arreglado") {
        if (item.estado !== "cuadra") throw new DomainError("invalido", "ese renglón todavía no cuadra");
        const hecho = await escribe(ctx.tx, cols.cotejo_notas!, { ejercicio: e.ejercicio, clave: e.clave, estado: "arreglado", en_estado: null, fecha: hoy, etiqueta, detalle: e.detalle ?? "Ya cuadra", monto: monto === null || monto < 0 ? null : monto }, e.motivo, lote);
        return { lote, nota: hecho.recordId };
      }
      if (item.estado === "cuadra") throw new DomainError("invalido", "ese renglón ya cuadra: no hay nada que anotar");
      const dinero = monto === null || monto < 0 ? null : monto;
      if (e.estado === "confirmado") {
        if (item.estado !== "falta_en_sat" || !e.clave.startsWith("r:")) throw new DomainError("invalido", "solo un recibo que no está entre lo traído del SAT se confirma como ausente del visor");
        const ya = guardado.notas.find((n) => n.clave === e.clave && n.estado === "confirmado");
        if (ya) return { lote, nota: ya.id };
        const hecho = await escribe(ctx.tx, cols.cotejo_notas!, { ejercicio: e.ejercicio, clave: e.clave, estado: "confirmado", en_estado: item.estado, fecha: hoy, etiqueta, detalle: "Tampoco está en el visor", monto: dinero }, e.motivo, lote);
        return { lote, nota: hecho.recordId };
      }
      const data = { ejercicio: e.ejercicio, clave: e.clave, estado: e.estado, en_estado: item.estado, fecha: hoy, etiqueta, detalle: null, monto: dinero };
      const viva = guardado.notas.find((n) => n.clave === e.clave && (n.estado === "pedido" || n.estado === "entendido"));
      const hecho = viva ? await cambia(ctx.tx, cols.cotejo_notas!, viva.id, viva.version, data, e.motivo, lote) : await escribe(ctx.tx, cols.cotejo_notas!, data, e.motivo, lote);
      return { lote, nota: hecho.recordId };
    },
  }),
];

/**
 * Los pendientes del cotejo de un ejercicio para el paso «Antes de enviarla» y «Qué tan firme es» de la Declaración. Lista para
 * conectar: la pantalla de Declaración la llama con su transacción y su área.
 */
export async function pendientesDeCotejoDe(ctx: ActionContext, datos: Datos, areaId: string, ej: number, hoy: string) {
  const sin = { firmeza: "sin_cotejo" as const, pendientes: [{ clave: "sin_cotejo", titulo: "Todavía no comparas con el SAT", detalle: "Trae tus recibos en XML o los totales del visor para ver si coinciden.", tipo: "info" as const }] };
  const cols = await coleccionesDeCotejo(ctx.tx, areaId);
  if (!cols) return sin;
  // sin nada traído no hay qué comparar: dos consultas y nada más
  const { rows } = await ctx.tx.query("select 1 from records where collection_id = any($1::uuid[]) and not archived and data->>'ejercicio' = $2 limit 1", [[cols.cotejo_comprobantes, cols.cotejo_cargas], String(ej)]);
  if (!rows.length) return sin;
  return pendientesDelCotejo((await armar(ctx.tx, datos, areaId, cols, ej, hoy)).vista);
}
export type { VistaCotejo };
