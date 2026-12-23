import { randomUUID } from "node:crypto";
import { DomainError, celdaCsv, centsToPesos, normalizeConcept } from "@nodo/core";
import { applyChange } from "@nodo/db";
import type { Tx } from "@nodo/db";
import { type ActionContext, type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { vencimientoDeGarantia } from "./calculos.ts";
import { alta, area, bloquear, cambia, centavos, delArea, fecha, id, monto, motivo } from "./comun.ts";
import { ESTADOS_DE_COSA, TIPOS_DE_COSA, TIPOS_DE_PAPEL } from "./esquema.ts";
import { type Arreglo, type Cosa, type Garantia, type Papel, buscarEnInventario, costoPorMes, estadoDeGarantia, gastadoEn, proponerLigas, terminaEn, tiempoDeUso, tipoDe, totales } from "./inventario-calculos.ts";
import { type Datos, coleccionesDe, hoyDe } from "./leer.ts";
import { type Cuartos, elegirCuarto, leerCuartos } from "./cuartos-acciones.ts";
import { sugerirTipo } from "./cuartos.ts";

// El Inventario de Casa: lo que hay en la casa, por cuarto. Reutiliza lo que Casa ya tiene: los cuartos de los quehaceres, los
// vencimientos (la garantía de una cosa ES un vencimiento ligado, nunca una copia: así no se avisa dos veces) y los quehaceres
// (el mantenimiento de un aparato). Nada mueve datos por su cuenta: ligar una garantía que ya existe lo decide la persona.

const texto = z.string().trim().min(1).max(200);
const largo = z.string().trim().min(1).max(2000);
const sinInventario = () => new DomainError("invalido", "esta área todavía no guarda el inventario: quien la administra la pone al día («actualizar_casa»)");
const sinGarantias = () => new DomainError("invalido", "esta área todavía no guarda garantías: quien la administra la pone al día («actualizar_casa»)");
const p = (c: number | null): string | null => (c === null ? null : centsToPesos(c));
const t = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Quehacer {
  id: string;
  version: number;
  tarea: string;
  cada_dias: number | null;
  proxima: string | null;
  ultima_vez: string | null;
  cuarto: string | null;
  cosa: string | null;
  pausada: boolean;
}
interface Inv {
  area: string;
  colecciones: Record<string, string>;
  cosas: Cosa[];
  papeles: Papel[];
  arreglos: Arreglo[];
  vencimientos: (Garantia & { tipo: string | null; version: number })[];
  quehaceres: Quehacer[];
  /** Los registros (cosas y papeles) que tienen foto. */
  fotos: Set<string>;
  conGarantias: boolean;
  conLigaDeQuehaceres: boolean;
  cuartos: Cuartos;
}

/** Lo vivo del Inventario y de lo que reutiliza, en una lectura. Sin la colección «cosas», el área aún no es del Inventario. */
export async function leerInventario(tx: Tx, areaId: string): Promise<Inv> {
  const colecciones = await coleccionesDe(tx, areaId);
  if (!colecciones.cosas || !colecciones.papeles || !colecciones.arreglos) throw sinInventario();
  const ids = ["cosas", "papeles", "arreglos", "vencimientos", "quehaceres"].map((k) => colecciones[k]!);
  const { rows } = await tx.query("select id, collection_id, version, data from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) order by id", [areaId, ids]);
  const clave = new Map(Object.entries(colecciones).map(([k, v]) => [v, k]));
  const inv: Inv = { area: areaId, colecciones, cosas: [], papeles: [], arreglos: [], vencimientos: [], quehaceres: [], fotos: new Set(), conGarantias: false, conLigaDeQuehaceres: false, cuartos: await leerCuartos(tx, areaId) };
  for (const r of rows) {
    const d = r.data as Record<string, unknown>;
    switch (clave.get(r.collection_id)) {
      case "cosas":
        inv.cosas.push({ id: r.id, version: r.version, nombre: String(d.nombre ?? ""), cuarto: t(d.cuarto), tipo: t(d.tipo), costo: n(d.costo), compra_el: t(d.compra_el), tienda: t(d.tienda), modelo: t(d.modelo), serie: t(d.serie), garantia: t(d.garantia), estado: (t(d.estado) as Cosa["estado"]) ?? "Tengo", salio_el: t(d.salio_el), vendida_en: n(d.vendida_en), deseado: t(d.deseado), nota: t(d.nota) });
        break;
      case "papeles":
        inv.papeles.push({ id: r.id, version: r.version, cosa: String(d.cosa ?? ""), tipo: String(d.tipo ?? "Otro"), fecha: t(d.fecha), texto: t(d.texto), enlace: t(d.enlace) });
        break;
      case "arreglos":
        inv.arreglos.push({ id: r.id, cosa: String(d.cosa ?? ""), fecha: String(d.fecha ?? ""), que: String(d.que ?? ""), costo: n(d.costo), quehacer: t(d.quehacer) });
        break;
      case "vencimientos":
        inv.vencimientos.push({ id: r.id, version: r.version, concepto: String(d.concepto ?? ""), fecha: String(d.fecha ?? ""), hecho: d.hecho === true, compra_el: t(d.compra_el), garantia_meses: n(d.garantia_meses), aviso_dias: n(d.aviso_dias), tipo: t(d.tipo) });
        break;
      case "quehaceres":
        inv.quehaceres.push({ id: r.id, version: r.version, tarea: String(d.tarea ?? ""), cada_dias: n(d.cada_dias), proxima: t(d.proxima), ultima_vez: t(d.ultima_vez), cuarto: t(d.cuarto), cosa: t(d.cosa), pausada: d.pausada === true });
        break;
    }
  }
  const campos = (await tx.query("select (select schema->'campos' ? 'compra_el' from collections where id = $1) as g, (select schema->'campos' ? 'cosa' from collections where id = $2) as q", [colecciones.vencimientos, colecciones.quehaceres])).rows[0];
  inv.conGarantias = campos?.g === true;
  inv.conLigaDeQuehaceres = campos?.q === true;
  inv.fotos = new Set((await tx.query("select app.fotos_de_inventario($1) as id", [areaId])).rows.map((r) => r.id as string));
  return inv;
}

/** Una cosa por su id o por su nombre; dos con el mismo nombre no se adivinan. */
function cosaDe(inv: Inv, textoBuscado: string, soloLasQueHay = false): Cosa {
  const lista = soloLasQueHay ? inv.cosas.filter((c) => c.estado === "Tengo") : inv.cosas;
  if (UUID.test(textoBuscado)) {
    const por = lista.find((c) => c.id === textoBuscado);
    if (por) return por;
  }
  const buscado = normalizeConcept(textoBuscado);
  const hallados = lista.filter((c) => normalizeConcept(c.nombre) === buscado);
  if (hallados.length === 1) return hallados[0]!;
  if (hallados.length > 1) throw new DomainError("invalido", `hay ${hallados.length} cosas que se llaman «${textoBuscado}»: manda su id`);
  throw new DomainError("no_existe", `no hay una cosa «${textoBuscado}» en el inventario; las que hay: ${lista.slice(0, 20).map((c) => c.nombre).join(", ") || "ninguna"}`);
}
const datosMin = (inv: Inv) => ({ colecciones: inv.colecciones }) as unknown as Datos;


const garantiaDe = (inv: Inv, c: Cosa, hoy: string) => {
  const v = c.garantia ? inv.vencimientos.find((x) => x.id === c.garantia) : undefined;
  return { ...estadoDeGarantia(v, c.compra_el, hoy), vencimiento: v?.id ?? null };
};
const papelesDe = (inv: Inv, c: Cosa) => inv.papeles.filter((x) => x.cosa === c.id);
const ORDEN = (inv: Inv) => (c: string) => { const i = inv.cuartos.cuartos.findIndex((x) => x.nombre === c); return i === -1 ? 98 : i; };
const SIN_CUARTO = "Sin cuarto";

/** Los cuartos que usa la casa: los de sus cosas y los de sus quehaceres (uno con quehaceres y sin cosas sale con cero). */
const cuartosUsados = (inv: Inv) => [...new Set(inv.quehaceres.map((q) => q.cuarto).filter((x): x is string => x !== null))];

function fichaCorta(inv: Inv, c: Cosa, hoy: string) {
  const g = garantiaDe(inv, c, hoy);
  const ps = papelesDe(inv, c);
  return {
    cosa: c.id,
    version: c.version,
    nombre: c.nombre,
    cuarto: c.cuarto,
    dibujo: tipoDe(c.nombre, c.tipo),
    costo: p(c.costo),
    compra_el: c.compra_el,
    estado: c.estado,
    garantia: { estado: g.estado, hasta: g.hasta, dias: g.dias, meses: g.meses },
    con_foto: inv.fotos.has(c.id),
    con_recibo: ps.some((x) => x.tipo === "Recibo"),
    con_manual: ps.some((x) => x.tipo === "Manual"),
  };
}

/** Lo que muestra la portada del Inventario, calculado desde quien pregunta. */
export function resumenDeInventario(inv: Inv, hoy: string) {
  const tengo = inv.cosas.filter((c) => c.estado === "Tengo");
  const tot = totales(inv.cosas, [...(inv.cuartos.configurado ? inv.cuartos.cuartos.map((c) => c.nombre) : []), ...cuartosUsados(inv)]);
  const tipoDe_ = (cuarto: string) => inv.cuartos.cuartos.find((c) => c.nombre === cuarto)?.tipo ?? sugerirTipo(cuarto);
  const ordenadas = [...tengo].sort((a, b) => (b.costo ?? -1) - (a.costo ?? -1) || a.nombre.localeCompare(b.nombre, "es"));
  const porTerminar = tengo
    .map((c) => ({ c, g: garantiaDe(inv, c, hoy) }))
    .filter((x) => x.g.estado === "vigente")
    .sort((a, b) => a.g.dias! - b.g.dias!)
    .slice(0, 5)
    .map(({ c, g }) => {
      const ps = papelesDe(inv, c);
      return { cosa: c.id, nombre: c.nombre, cuarto: c.cuarto, hasta: g.hasta, dias: g.dias, con_recibo: ps.some((x) => x.tipo === "Recibo"), con_manual: ps.some((x) => x.tipo === "Manual") };
    });
  const sin = (f: (c: Cosa) => boolean) => tengo.filter(f).map((c) => ({ cosa: c.id, nombre: c.nombre }));
  return {
    hoy,
    moneda: "MXN",
    total: p(tot.total),
    cosas: tot.cosas,
    sin_precio: tot.sin_precio,
    nota_del_total: "Es lo que costó cada cosa, no lo que vale hoy. Lo que no tiene precio no suma.",
    cuartos: tot.cuartos.map((f) => ({ cuarto: f.cuarto, tipo: tipoDe_(f.cuarto), cosas: f.cosas, total: p(f.total), sin_precio: f.sin_precio })).sort((a, b) => ORDEN(inv)(a.cuarto) - ORDEN(inv)(b.cuarto)),
    lista_de_cuartos: inv.cuartos.cuartos.map((c) => ({ nombre: c.nombre, tipo: c.tipo })),
    cuartos_configurados: inv.cuartos.configurado,
    lista: ordenadas.map((c) => fichaCorta(inv, c, hoy)),
    salieron: inv.cosas.filter((c) => c.estado !== "Tengo").map((c) => ({ cosa: c.id, version: c.version, nombre: c.nombre, estado: c.estado, salio_el: c.salio_el, vendida_en: p(c.vendida_en), dibujo: tipoDe(c.nombre, c.tipo), con_foto: inv.fotos.has(c.id) })),
    garantias_por_terminar: porTerminar,
    por_completar: {
      sin_recibo: sin((c) => !papelesDe(inv, c).some((x) => x.tipo === "Recibo")),
      sin_foto: sin((c) => !inv.fotos.has(c.id)),
      sin_manual: sin((c) => !papelesDe(inv, c).some((x) => x.tipo === "Manual")),
    },
    ligas_propuestas: proponerLigas(inv.cosas, inv.vencimientos),
    con_garantias: inv.conGarantias,
    con_liga_de_quehaceres: inv.conLigaDeQuehaceres,
  };
}

/** Una cosa con todo lo suyo: garantía, papeles, lo que se le ha hecho y lo que ha costado. */
export function fichaDeCosa(inv: Inv, c: Cosa, hoy: string, compartida: boolean) {
  const g = garantiaDe(inv, c, hoy);
  const mios = inv.arreglos.filter((a) => a.cosa === c.id);
  const gasto = gastadoEn(c, mios);
  const uso = tiempoDeUso(c.compra_el, hoy);
  const ligados = inv.quehaceres.filter((q) => q.cosa === c.id);
  const deArreglos = mios.map((a) => {
    const q = a.quehacer ? inv.quehaceres.find((x) => x.id === a.quehacer) : undefined;
    return { arreglo: a.id as string | null, que: a.que, fecha: a.fecha, costo: p(a.costo), cada_dias: q?.cada_dias ?? null, sigue: q?.proxima ?? null };
  });
  const cubiertos = new Set(mios.map((a) => a.quehacer).filter(Boolean));
  const deQuehaceres = ligados.filter((q) => q.ultima_vez && !cubiertos.has(q.id)).map((q) => ({ arreglo: null as string | null, que: q.tarea, fecha: q.ultima_vez!, costo: null as string | null, cada_dias: q.cada_dias, sigue: q.pausada ? null : q.proxima }));
  const recibo = papelesDe(inv, c).find((x) => x.tipo === "Recibo");
  return {
    hoy,
    cosa: { cosa: c.id, version: c.version, nombre: c.nombre, cuarto: c.cuarto, tipo: c.tipo, dibujo: tipoDe(c.nombre, c.tipo), costo: p(c.costo), compra_el: c.compra_el, tienda: c.tienda, modelo: c.modelo, serie: c.serie, serie_termina_en: terminaEn(c.serie), estado: c.estado, salio_el: c.salio_el, vendida_en: p(c.vendida_en), nota: c.nota, de_deseados: c.deseado !== null, con_foto: inv.fotos.has(c.id) },
    lista_de_cuartos: inv.cuartos.cuartos.map((x) => ({ nombre: x.nombre, tipo: x.tipo })),
    uso,
    garantia: g,
    para_usar_la_garantia: { tienda: c.tienda, compra_el: c.compra_el, serie: c.serie, recibo: recibo ? { papel: recibo.id, con_foto: inv.fotos.has(recibo.id), fecha: recibo.fecha, texto: recibo.texto } : null },
    papeles: papelesDe(inv, c).map((x) => ({ papel: x.id, version: x.version, tipo: x.tipo, fecha: x.fecha, texto: x.texto, enlace: x.enlace, con_foto: inv.fotos.has(x.id) })),
    mantenimiento: [...deArreglos, ...deQuehaceres].sort((a, b) => (a.fecha < b.fecha ? 1 : -1)),
    quehaceres_ligados: ligados.map((q) => ({ quehacer: q.id, tarea: q.tarea, cada_dias: q.cada_dias, proxima: q.proxima })),
    quehaceres_sueltos: inv.conLigaDeQuehaceres ? inv.quehaceres.filter((q) => !q.cosa).map((q) => ({ quehacer: q.id, tarea: q.tarea })) : [],
    gastado: { total: p(gasto.total), compra: p(gasto.compra), arreglos: p(gasto.arreglos), sin_precio: gasto.sin_precio },
    por_mes: p(costoPorMes(gasto.total, uso?.meses ?? null)),
    ligas_propuestas: proponerLigas([c], inv.vencimientos),
    compartida,
    con_garantias: inv.conGarantias,
    con_liga_de_quehaceres: inv.conLigaDeQuehaceres,
  };
}

/** El CSV del inventario completo: con BOM para Excel, importes con punto decimal y nunca una fórmula. */
export function csvDeInventario(inv: Inv, hoy: string): string {
  const cols = ["Cosa", "Cuarto", "Tipo", "Costo", "Moneda", "Comprada el", "Tienda", "Modelo", "Número de serie", "Garantía hasta", "Tiene recibo", "Gastado en mantenimiento", "Estado", "Salió el", "Nota"];
  const lineas = [cols.map((x) => celdaCsv(x)).join(",")];
  const orden = [...inv.cosas].sort((a, b) => ORDEN(inv)(a.cuarto ?? "") - ORDEN(inv)(b.cuarto ?? "") || a.nombre.localeCompare(b.nombre, "es"));
  for (const c of orden) {
    const g = garantiaDe(inv, c, hoy);
    const gasto = gastadoEn(c, inv.arreglos.filter((a) => a.cosa === c.id));
    const fila = [celdaCsv(c.nombre), celdaCsv(c.cuarto ?? SIN_CUARTO), celdaCsv(tipoDe(c.nombre, c.tipo)), celdaCsv(p(c.costo), false), "MXN", celdaCsv(c.compra_el), celdaCsv(c.tienda), celdaCsv(c.modelo), celdaCsv(c.serie), celdaCsv(g.hasta), papelesDe(inv, c).some((x) => x.tipo === "Recibo") ? "Sí" : "No", celdaCsv(p(gasto.arreglos), false), celdaCsv(c.estado), celdaCsv(c.salio_el), celdaCsv(c.nota)];
    lineas.push(fila.join(","));
  }
  return `﻿${lineas.join("\r\n")}\r\n`;
}

/** Crea el vencimiento de la garantía de una cosa con lo mismo que «registrar_vencimiento»: así avisa como cualquier otro, una vez por etapa. */
async function crearGarantia(tx: Tx, inv: Inv, c: { nombre: string; compra_el: string | null }, g: { meses?: number | undefined; hasta?: string | undefined }, razon: string, lote: string): Promise<string> {
  if (!inv.conGarantias) throw sinGarantias();
  if (g.meses !== undefined && g.hasta !== undefined) throw new DomainError("invalido", "la garantía va por meses o por fecha, no las dos");
  if (g.meses !== undefined && !c.compra_el) throw new DomainError("invalido", "para una garantía por meses hace falta la fecha de compra");
  const vence = g.hasta ?? vencimientoDeGarantia(c.compra_el!, g.meses!);
  const hecho = await alta(tx, datosMin(inv), "vencimientos", { concepto: `Garantía: ${c.nombre}`, fecha: vence, tipo: "Garantía", costo: null, hecho: false, cada_meses: null, aviso_dias: 30, pago: false, ...(g.meses !== undefined ? { compra_el: c.compra_el, garantia_meses: g.meses } : {}) }, razon, { lote });
  return hecho.recordId;
}

const salidaEscritura = z.object({ cosa: id, version: z.number().int(), prueba: z.literal(true).optional() });
const marca = { prueba: camposDeDinero.prueba };
const CUARTO = z.string().trim().min(1).max(40).describe("En qué cuarto está: uno de los de esta casa («ver_cuartos» los lista).");
const campoDeCosa = {
  tipo: z.enum(TIPOS_DE_COSA).nullable().optional().describe("Qué tipo de cosa es; da su dibujo mientras no tiene foto."),
  costo: monto.nullable().optional().describe("Lo que costó, en pesos. null: no se sabe (esa cosa no suma al total)."),
  compra_el: fecha.nullable().optional().describe("Cuándo se compró."),
  tienda: z.string().trim().min(1).max(120).nullable().optional(),
  modelo: z.string().trim().min(1).max(120).nullable().optional(),
  serie: z.string().trim().min(1).max(120).nullable().optional().describe("Número de serie. Lo ve quien ve esta Casa."),
  nota: z.string().trim().min(1).max(500).nullable().optional(),
};

export const accionesDeInventario: ActionDef[] = [
  defineAction({
    id: "casa.resumen_inventario",
    descripcion: "La portada del Inventario de Casa: lo que hay en la casa por cuarto, con su número de cosas y lo que COSTARON (no lo que valen hoy; lo que no tiene precio no suma y se dice cuántas faltan), las garantías por terminar, lo que falta por completar (recibo, foto, manual), lo que salió (dado o vendido) y las garantías que ya existen como vencimiento y podrían ligarse a una cosa. Solo lee.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional().describe("Ver el inventario como si hoy fuera esta fecha.") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const compartida = (await tx.query("select app.area_shared($1) as s", [e.area])).rows[0].s as boolean;
      return { ...resumenDeInventario(await leerInventario(tx, e.area), e.hoy ?? (await hoyDe(tx))), compartida };
    },
  }),

  defineAction({
    id: "casa.ver_cosa",
    descripcion: "Una cosa del inventario con todo lo suyo: costo, fecha y tienda de compra, serie, su garantía (el vencimiento ligado), sus papeles (recibo, manual), el mantenimiento que se le ha hecho y lo que ha costado en total. «para_usar_la_garantia» junta los datos a la mano (tienda, fecha, serie, recibo); no contacta a nadie. Solo lee.",
    permiso: "leer",
    entrada: z.strictObject({ area, cosa: texto.describe("La cosa (su nombre) o su id."), hoy: fecha.optional() }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cosa: "Refrigerador" }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      const compartida = (await tx.query("select app.area_shared($1) as s", [e.area])).rows[0].s as boolean;
      return fichaDeCosa(inv, cosaDe(inv, e.cosa), e.hoy ?? (await hoyDe(tx)), compartida);
    },
  }),

  defineAction({
    id: "casa.buscar_inventario",
    descripcion: "Busca en el inventario por cosa, recibo o manual: el nombre, el tipo, el cuarto, la tienda, el modelo, la serie y lo que dice cada papel. Sin importar mayúsculas ni acentos; cada palabra debe aparecer. Solo lee.",
    permiso: "leer",
    entrada: z.strictObject({ area, texto: z.string().trim().min(1).max(100) }),
    salida: z.object({ hallazgos: z.array(z.object({ tipo: z.enum(["cosa", "papel"]), cosa: id, papel: id.nullable(), titulo: z.string(), detalle: z.string().nullable() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, texto: "refrigerador" }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      return { hallazgos: buscarEnInventario(e.texto, inv.cosas, inv.papeles) };
    },
  }),

  defineAction({
    id: "casa.exportar_inventario",
    descripcion: "La lista del inventario para llevarla a un seguro: un CSV (con BOM para Excel, importes en pesos con punto decimal y ningún texto que se ejecute como fórmula) con cada cosa, su cuarto, lo que costó, cuándo y dónde se compró, modelo, serie, garantía y si tiene recibo. Incluye lo dado y lo vendido, con su estado. Solo lee.",
    permiso: "leer",
    entrada: z.strictObject({ area }),
    salida: z.object({ archivo: z.string(), cosas: z.number().int(), csv: z.string() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      const hoy = await hoyDe(tx);
      return { archivo: `inventario-${hoy}.csv`, cosas: inv.cosas.length, csv: csvDeInventario(inv, hoy) };
    },
  }),

  defineAction({
    id: "casa.anadir_cosa",
    descripcion: "Añade una cosa al inventario. Lo mínimo es el nombre y el cuarto; lo demás se completa después. «garantia_meses» (con «compra_el») o «garantia_hasta» crean su garantía como un vencimiento de Casa ligado a la cosa, que avisa como cualquier otro. La serie la ve quien ve esta Casa.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      nombre: texto,
      cuarto: CUARTO,
      ...campoDeCosa,
      garantia_meses: z.number().int().min(1).max(240).optional().describe("Meses de garantía contados desde «compra_el»."),
      garantia_hasta: fecha.optional().describe("O la fecha en que termina la garantía."),
      motivo,
      ...marca,
    }),
    salida: salidaEscritura.extend({ garantia: id.nullable().describe("El vencimiento creado para la garantía.") }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Refrigerador", cuarto: "Cocina" as const, costo: "16000", compra_el: "2025-03-10", garantia_meses: 24, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      const lote = randomUUID();
      const garantia = e.garantia_meses !== undefined || e.garantia_hasta !== undefined ? await crearGarantia(tx, inv, { nombre: e.nombre, compra_el: e.compra_el ?? null }, { meses: e.garantia_meses, hasta: e.garantia_hasta }, e.motivo, lote) : null;
      const hecho = await alta(tx, datosMin(inv), "cosas", { nombre: e.nombre, cuarto: await elegirCuarto(tx, e.area, e.cuarto), tipo: e.tipo ?? (tipoDe(e.nombre, null) === "Otro" ? null : tipoDe(e.nombre, null)), costo: e.costo ? centavos(e.costo, "costo") : null, compra_el: e.compra_el ?? null, tienda: e.tienda ?? null, modelo: e.modelo ?? null, serie: e.serie ?? null, garantia, estado: "Tengo", salio_el: null, vendida_en: null, deseado: null, nota: e.nota ?? null }, e.motivo, { lote });
      return { cosa: hecho.recordId, version: hecho.record.version, garantia };
    },
  }),

  defineAction({
    id: "casa.cambiar_cosa",
    descripcion: "Cambia los datos de una cosa o la mueve de cuarto. Manda solo lo que cambia; con null borras un dato. Con «garantia_meses» o «garantia_hasta» pone o corrige su garantía (si ya tenía un vencimiento ligado, cambia su fecha; si no, crea uno).",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      cosa: texto.describe("La cosa (su nombre) o su id."),
      version: z.number().int().describe("La versión que leíste."),
      nombre: texto.optional(),
      cuarto: CUARTO.optional(),
      ...campoDeCosa,
      garantia_meses: z.number().int().min(1).max(240).optional(),
      garantia_hasta: fecha.optional(),
      motivo,
      ...marca,
    }),
    salida: salidaEscritura,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cosa: e.registro, version: e.version, cuarto: "Sala" as const, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const pre = await leerInventario(tx, e.area);
      const elegida = cosaDe(pre, e.cosa);
      await bloquear(tx, elegida.id);
      const inv = await leerInventario(tx, e.area);
      const c = inv.cosas.find((x) => x.id === elegida.id)!;
      const lote = randomUUID();
      const patch: Record<string, unknown> = {};
      for (const k of ["nombre", "tipo", "compra_el", "tienda", "modelo", "serie", "nota"] as const) if (e[k] !== undefined) patch[k] = e[k];
      if (e.cuarto !== undefined) patch.cuarto = await elegirCuarto(tx, e.area, e.cuarto);
      if (e.costo !== undefined) patch.costo = e.costo === null ? null : centavos(e.costo, "costo");
      if (e.garantia_meses !== undefined || e.garantia_hasta !== undefined) {
        if (e.garantia_meses !== undefined && e.garantia_hasta !== undefined) throw new DomainError("invalido", "la garantía va por meses o por fecha, no las dos");
        const compra = e.compra_el !== undefined ? e.compra_el : c.compra_el;
        const v = c.garantia ? inv.vencimientos.find((x) => x.id === c.garantia) : undefined;
        if (v) {
          if (e.garantia_meses !== undefined && !compra) throw new DomainError("invalido", "para una garantía por meses hace falta la fecha de compra");
          const fechaNueva = e.garantia_hasta ?? vencimientoDeGarantia(compra!, e.garantia_meses!);
          await cambia(tx, datosMin(inv), "vencimientos", v.id, v.version, { fecha: fechaNueva, hecho: false, ...(e.garantia_meses !== undefined ? { compra_el: compra, garantia_meses: e.garantia_meses } : { compra_el: null, garantia_meses: null }) }, e.motivo, lote);
        } else patch.garantia = await crearGarantia(tx, inv, { nombre: e.nombre ?? c.nombre, compra_el: compra }, { meses: e.garantia_meses, hasta: e.garantia_hasta }, e.motivo, lote);
      }
      const hecho = Object.keys(patch).length ? await cambia(tx, datosMin(inv), "cosas", c.id, e.version, patch, e.motivo, lote) : null;
      return { cosa: c.id, version: hecho?.record.version ?? c.version };
    },
  }),

  defineAction({
    id: "casa.sacar_cosa",
    descripcion: "Marca una cosa como dada o vendida (sale de lo que hay y del total, pero no se borra: queda en «salieron» con su fecha) o la devuelve a «la_tengo». Con «vendida» puedes decir en cuánto, en pesos.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, cosa: texto, version: z.number().int(), como: z.enum(["dada", "vendida", "la_tengo"]), fecha: fecha.optional().describe("Cuándo salió; por omisión, hoy."), precio: monto.optional().describe("En cuánto se vendió, en pesos."), motivo, ...marca }),
    salida: salidaEscritura.extend({ estado: z.enum(ESTADOS_DE_COSA) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cosa: e.registro, version: e.version, como: "dada" as const, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      const c = cosaDe(inv, e.cosa);
      const estado = (e.como === "dada" ? "Dada" : e.como === "vendida" ? "Vendida" : "Tengo") as (typeof ESTADOS_DE_COSA)[number];
      if (e.precio !== undefined && e.como !== "vendida") throw new DomainError("invalido", "el precio solo va si se vendió");
      const patch = estado === "Tengo" ? { estado, salio_el: null, vendida_en: null } : { estado, salio_el: e.fecha ?? (await hoyDe(tx)), vendida_en: e.precio !== undefined ? centavos(e.precio, "precio") : null };
      const hecho = await cambia(tx, datosMin(inv), "cosas", c.id, e.version, patch, e.motivo);
      return { cosa: c.id, version: hecho.record.version, estado };
    },
  }),

  defineAction({
    id: "casa.quitar_cosa",
    descripcion: "Quita una cosa que se anotó por error: la archiva junto con sus papeles y su mantenimiento, en un lote. Suelta la garantía y el quehacer que tenía ligados sin borrarlos. Se deshace con «deshacer_carga» y el «lote». Si la cosa sí existió y ya no está, usa «sacar_cosa».",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, cosa: texto, version: z.number().int(), motivo, ...marca }),
    salida: z.object({ cosa: id, lote: id, papeles: z.number().int(), arreglos: z.number().int(), quehaceres_sueltos: z.number().int(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cosa: e.registro, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const pre = await leerInventario(tx, e.area);
      const elegida = cosaDe(pre, e.cosa);
      await bloquear(tx, elegida.id);
      const inv = await leerInventario(tx, e.area);
      const c = inv.cosas.find((x) => x.id === elegida.id)!;
      const lote = randomUUID();
      const archivar = (coleccion: string, registro: string, version: number) => applyChange(tx, { collectionId: inv.colecciones[coleccion]!, recordId: registro, change: { kind: "archive", version }, reason: e.motivo, batch: lote });
      const ligados = inv.quehaceres.filter((q) => q.cosa === c.id);
      for (const q of ligados) await cambia(tx, datosMin(inv), "quehaceres", q.id, q.version, { cosa: null }, e.motivo, lote);
      const ps = await tx.query("select id, version from records where collection_id = $1 and not archived and data->>'cosa' = $2", [inv.colecciones.papeles, c.id]);
      for (const r of ps.rows) await archivar("papeles", r.id, r.version);
      const as = await tx.query("select id, version from records where collection_id = $1 and not archived and data->>'cosa' = $2", [inv.colecciones.arreglos, c.id]);
      for (const r of as.rows) await archivar("arreglos", r.id, r.version);
      await archivar("cosas", c.id, e.version);
      return { cosa: c.id, lote, papeles: ps.rows.length, arreglos: as.rows.length, quehaceres_sueltos: ligados.length };
    },
  }),

  defineAction({
    id: "casa.anadir_papel",
    descripcion: "Añade un papel a una cosa: recibo, manual, garantía u otro. Lleva lo que dice (para buscarlo después) y, si es un manual en línea, su enlace. La foto del papel se sube aparte, desde la web, por el camino de las fotos; cada papel es su propio registro con su foto. Lo ve quien ve esta Casa. Por ahora solo fotos, no PDF.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, cosa: texto, tipo: z.enum(TIPOS_DE_PAPEL), fecha: fecha.optional().describe("La fecha del papel (la del recibo, por ejemplo)."), texto: largo.optional().describe("Lo que dice, para encontrarlo al buscar: «cafetera de filtro, 22 de junio»."), enlace: z.string().trim().max(1900).regex(/^https?:\/\/\S+$/, "debe empezar con http:// o https://").optional(), motivo, ...marca }),
    salida: z.object({ papel: id, version: z.number().int(), cosa: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cosa: e.registro, tipo: "Recibo" as const, texto: "ejemplo", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      const c = cosaDe(inv, e.cosa);
      const hecho = await alta(tx, datosMin(inv), "papeles", { cosa: c.id, tipo: e.tipo, fecha: e.fecha ?? null, texto: e.texto ?? null, enlace: e.enlace ?? null }, e.motivo);
      return { papel: hecho.recordId, version: hecho.record.version, cosa: c.id };
    },
  }),

  defineAction({
    id: "casa.quitar_papel",
    descripcion: "Quita un papel de una cosa (se archiva, no se borra; «deshacer» lo regresa). Su foto deja de verse.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, papel: id, version: z.number().int(), motivo, ...marca }),
    salida: z.object({ papel: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, papel: e.registro, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      if (!inv.papeles.some((x) => x.id === e.papel)) throw new DomainError("no_existe", "ese papel no está en el inventario");
      await applyChange(tx, { collectionId: inv.colecciones.papeles!, recordId: e.papel, change: { kind: "archive", version: e.version }, reason: e.motivo });
      return { papel: e.papel };
    },
  }),

  defineAction({
    id: "casa.anotar_arreglo",
    descripcion: "Anota un mantenimiento o arreglo que se le hizo a una cosa, con lo que costó. Cuenta en «lo que te ha costado». Con «quehacer» lo relaciona con el quehacer de Casa que lo repite.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, cosa: texto, que: texto.describe("Qué se hizo: «Cambiar el filtro de agua»."), fecha: fecha.optional().describe("Cuándo; por omisión, hoy."), costo: monto.optional().describe("Lo que costó, en pesos."), quehacer: texto.optional().describe("El quehacer de Casa que lo repite (su nombre o id)."), motivo, ...marca }),
    salida: z.object({ arreglo: id, version: z.number().int(), cosa: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cosa: e.registro, que: "Cambiar el filtro de agua", costo: "500", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      const c = cosaDe(inv, e.cosa);
      let q: string | null = null;
      if (e.quehacer) {
        const hallado = UUID.test(e.quehacer) ? inv.quehaceres.find((x) => x.id === e.quehacer) : inv.quehaceres.find((x) => normalizeConcept(x.tarea) === normalizeConcept(e.quehacer!));
        if (!hallado) throw new DomainError("no_existe", `no hay un quehacer «${e.quehacer}»`);
        q = hallado.id;
      }
      const hecho = await alta(tx, datosMin(inv), "arreglos", { cosa: c.id, fecha: e.fecha ?? (await hoyDe(tx)), que: e.que, costo: e.costo ? centavos(e.costo, "costo") : null, quehacer: q }, e.motivo);
      return { arreglo: hecho.recordId, version: hecho.record.version, cosa: c.id };
    },
  }),

  defineAction({
    id: "casa.ligar_garantia",
    descripcion: "Liga a una cosa una garantía que ya existe como vencimiento de Casa, o la suelta con «vencimiento»: null. No copia ni cambia nada del vencimiento: la cosa solo lo señala, así la garantía no se duplica ni avisa dos veces. Una garantía ya ligada a otra cosa no se puede ligar a esta. «resumen_inventario» propone las que parecen de cada cosa; liga solo la persona.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, cosa: texto, version: z.number().int(), vencimiento: id.nullable().describe("El vencimiento de la garantía; null la suelta."), motivo, ...marca }),
    salida: salidaEscritura,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cosa: e.registro, version: e.version, vencimiento: null, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      const c = cosaDe(inv, e.cosa);
      if (e.vencimiento) {
        if (!inv.vencimientos.some((v) => v.id === e.vencimiento)) throw new DomainError("no_existe", "ese vencimiento no está en esta Casa");
        const otra = inv.cosas.find((x) => x.garantia === e.vencimiento && x.id !== c.id);
        if (otra) throw new DomainError("repetido", `esa garantía ya es de «${otra.nombre}»`);
      }
      const hecho = await cambia(tx, datosMin(inv), "cosas", c.id, e.version, { garantia: e.vencimiento }, e.motivo);
      return { cosa: c.id, version: hecho.record.version };
    },
  }),

  defineAction({
    id: "casa.ligar_quehacer",
    descripcion: "Liga un quehacer de Casa (limpiar, cambiar el filtro…) a una cosa, para ver su mantenimiento en la ficha de la cosa; con «soltar»: true lo desliga. No cambia a quién le toca ni cuándo.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, cosa: texto, quehacer: texto.describe("El quehacer (su nombre) o su id."), soltar: z.boolean().optional(), motivo, ...marca }),
    salida: z.object({ quehacer: id, cosa: id.nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cosa: e.registro, quehacer: "Sacar la basura", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      if (!inv.conLigaDeQuehaceres) throw sinInventario();
      const c = cosaDe(inv, e.cosa);
      const q = UUID.test(e.quehacer) ? inv.quehaceres.find((x) => x.id === e.quehacer) : inv.quehaceres.find((x) => normalizeConcept(x.tarea) === normalizeConcept(e.quehacer));
      if (!q) throw new DomainError("no_existe", `no hay un quehacer «${e.quehacer}»`);
      await cambia(tx, datosMin(inv), "quehaceres", q.id, q.version, { cosa: e.soltar ? null : c.id }, e.motivo);
      return { quehacer: q.id, cosa: e.soltar ? null : c.id };
    },
  }),

  defineAction({
    id: "casa.deseados_por_traer",
    descripcion: "Lo que se compró en tus listas de «Por comprar» (marcado como comprado) y todavía no está en el inventario, con sus datos: nombre, lo que se pagó, la fecha y la tienda. Solo lee lo que puedes ver.",
    permiso: "leer",
    entrada: z.strictObject({ area }),
    salida: z.object({ deseados: z.array(z.object({ deseado: id, cosa: z.string(), costo: z.string().nullable(), comprado_el: z.string().nullable(), tienda: z.string().nullable() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      return { deseados: (await deseadosComprados(tx, inv)).map((d) => ({ deseado: d.id, cosa: d.cosa, costo: p(d.costo), comprado_el: d.comprado_el, tienda: d.tienda })) };
    },
  }),

  defineAction({
    id: "casa.traer_deseado",
    descripcion: "Trae al inventario algo que ya compraste en «Por comprar» (marcado como comprado), con su nombre, lo que se pagó, la fecha y la tienda. No lo duplica (cada deseo entra una vez) y no cambia nada en «Por comprar». Solo en pesos.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, deseado: id, cuarto: CUARTO, motivo, ...marca }),
    salida: salidaEscritura,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, deseado: e.registro, cuarto: "Sala" as const, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const inv = await leerInventario(tx, e.area);
      const d = (await deseadosComprados(tx, inv)).find((x) => x.id === e.deseado);
      if (!d) throw new DomainError("no_existe", "ese deseo no está comprado, ya está en el inventario, no se puede ver o no está en pesos");
      const hecho = await alta(tx, datosMin(inv), "cosas", { nombre: d.cosa, cuarto: await elegirCuarto(tx, e.area, e.cuarto), tipo: null, costo: d.costo, compra_el: d.comprado_el, tienda: d.tienda, modelo: null, serie: null, garantia: null, estado: "Tengo", salio_el: null, vendida_en: null, deseado: d.id, nota: null }, e.motivo);
      return { cosa: hecho.recordId, version: hecho.record.version };
    },
  }),
];

/** Los deseados comprados que la persona puede ver y que aún no entraron al inventario. La base decide qué ve (RLS); aquí solo se lee. */
async function deseadosComprados(tx: Tx, inv: Inv) {
  const { rows } = await tx.query(
    "select r.id, r.data from records r join collections c on c.id = r.collection_id where c.owner_module = 'deseados' and c.key = 'deseados' and not c.archived and not r.archived and (r.data->>'estado' = 'Comprado' or r.data->>'comprado' = 'true') and coalesce(r.data->>'moneda', 'MXN') = 'MXN' order by r.id desc limit 200",
  );
  const traidos = new Set(inv.cosas.map((c) => c.deseado).filter(Boolean));
  return rows
    .filter((r) => !traidos.has(r.id as string))
    .map((r) => ({ id: r.id as string, cosa: String(r.data.cosa ?? ""), costo: n(r.data.precio_pagado) ?? n(r.data.precio), comprado_el: t(r.data.comprado_el), tienda: t(r.data.tienda) }))
    .filter((d) => d.cosa !== "");
}

export type { ActionContext };
