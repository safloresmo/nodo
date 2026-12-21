import { randomUUID } from "node:crypto";
import { DomainError } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { ActionContext } from "@nodo/plugin-sdk";
import { aInstante, alta, zonaDe } from "./comun.ts";
import { TIPOS_DE_AGENDA, TIPOS_DE_ENTRENO } from "./esquema.ts";
import { hoyDe, leer } from "./leer.ts";

// Venir desde lo importado: convierte un área genérica (la que dejó la importación de «yo», o la de la plantilla de Salud)
// en lo del módulo, dentro de un área de Salud. No toca el origen. Cada registro conserva su huella de origen (la que ya
// traía: `yo|registros|<id>`, `hevy|<id>`, `withings|<id>`…), así que repetirla no duplica nada y una sincronización que
// conozca esas huellas las reconoce. Un registro que la base rechaza (un peso de otra unidad, dos pesajes del mismo
// instante) no frena a los demás: se cuenta y se dice por qué. Todo cae en un solo lote que `deshacer_carga` archiva.

interface Fila {
  id: string;
  data: Record<string, unknown>;
  fingerprint: string | null;
}
type Hecho = { coleccion: string; datos: Record<string, unknown>; huella?: string | null; despues?: (id: string) => void };
type Omitido = { omitir: string };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const txt = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const fechaDe = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const entero = (v: unknown): number | null => (num(v) === null ? null : Math.round(num(v)!));
const utc = (v: unknown): string | null => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
};
const enRango = (v: number | null, minimo: number, maximo: number): number | null => (v !== null && v >= minimo && v <= maximo ? v : null);

/** De dónde viene el dato: lo dice su huella (la de un servicio) o, si no, el texto de su «fuente». */
function origenDe(huella: string | null, fuente: unknown): "withings" | "apple_salud" | "hevy" | "fatsecret" | "manual" {
  const f = `${huella ?? ""} ${typeof fuente === "string" ? fuente : ""}`.toLowerCase();
  if (/(^|\s)withings/.test(f)) return "withings";
  if (/(^|\s)hevy/.test(f)) return "hevy";
  if (/(^|\s)fatsecret/.test(f)) return "fatsecret";
  if (/(^|\s)apple/.test(f)) return "apple_salud";
  return "manual";
}
const TIPO_DE_YO: Record<string, string> = { Cinta: "Cardio", "Elíptica": "Cardio" };
const tipoDeEntreno = (t: unknown): string | null => (typeof t !== "string" ? null : (TIPO_DE_YO[t] ?? ((TIPOS_DE_ENTRENO as readonly string[]).includes(t) ? t : "Otro")));

/** Las colecciones de un área genérica, con sus registros vivos, por clave. */
async function leerOrigen(tx: Tx, origen: string): Promise<Map<string, Fila[]>> {
  const { rows } = await tx.query(
    "select c.key, r.id, r.data, r.fingerprint from records r join collections c on c.id = r.collection_id where c.area_id = $1 and not c.archived and not r.archived and c.owner_module is null order by r.id limit 50001",
    [origen],
  );
  if (rows.length > 50_000) throw new DomainError("limite", "el área de origen tiene más de 50 000 registros: tráela por partes");
  const por = new Map<string, Fila[]>();
  for (const r of rows) (por.get(r.key) ?? por.set(r.key, []).get(r.key)!).push({ id: r.id, data: r.data, fingerprint: r.fingerprint });
  return por;
}

export async function trasladarDeArea(ctx: ActionContext, e: { area: string; origen: string; zona?: string | undefined; motivo: string }) {
  const { tx } = ctx;
  if (e.origen === e.area) throw new DomainError("invalido", "el origen y el destino son la misma área");
  if (!(await tx.query("select app.can($1, 'read') as ok", [e.origen])).rows[0]?.ok) throw new DomainError("no_existe", "esa área de origen no existe o no la puedes ver");
  if ((await tx.query("select 1 from collections where area_id = $1 and owner_module = 'salud' limit 1", [e.origen])).rowCount) throw new DomainError("invalido", "el origen ya es un área de Salud: no hay nada que convertir");
  const zonaPorOmision = e.zona ?? (await zonaDe(tx));
  // un instante, o solo la hora local («07:15») que «yo» guardaba con su zona
  const instante = (dia: string, v: unknown, tz: unknown) => utc(v) ?? (typeof v === "string" && /^\d{2}:\d{2}$/.test(v) ? aInstante(dia, v, txt(tz) ?? zonaPorOmision) : null);
  const hoy = await hoyDe(tx);
  const destino = await leer(tx, e.area, hoy, []);
  const origen = await leerOrigen(tx, e.origen);
  const lote = randomUUID();

  const traidos: Record<string, { nuevos: number; repetidos: number }> = {};
  const omitidos = new Map<string, number>();
  const avisos: string[] = [];
  const omitir = (coleccion: string, motivo: string) => omitidos.set(`${coleccion}\u0000${motivo}`, (omitidos.get(`${coleccion}\u0000${motivo}`) ?? 0) + 1);

  /** Escribe uno por su puerta; si la base o el validador lo rechazan, lo cuenta y sigue (un punto de guardado lo deshace solo a él). */
  async function escribir(deColeccion: string, f: Fila, hecho: Hecho): Promise<void> {
    await tx.query("savepoint salud_traer");
    try {
      const r = await alta(tx, destino, hecho.coleccion, hecho.datos, e.motivo, { huella: hecho.huella ?? f.fingerprint ?? `salud|${f.id}`, lote });
      const t = (traidos[hecho.coleccion] ??= { nuevos: 0, repetidos: 0 });
      if (r.repeated) t.repetidos++;
      else t.nuevos++;
      hecho.despues?.(r.recordId);
      await tx.query("release savepoint salud_traer");
    } catch (error) {
      await tx.query("rollback to savepoint salud_traer");
      if (!(error instanceof DomainError) || error.code === "sin_permiso") throw error;
      // el mensaje sin cifras: dice qué regla fue, no qué valor tenía el dato
      omitir(deColeccion, error.message.replace(/[0-9][0-9.,:T-]*/g, "#").slice(0, 140));
    }
  }
  async function convertir(clave: string, hacer: (f: Fila) => Hecho | Hecho[] | Omitido | null): Promise<void> {
    for (const f of origen.get(clave) ?? []) {
      const r = hacer(f);
      if (r === null) continue;
      if ("omitir" in r) {
        omitir(clave, r.omitir);
        continue;
      }
      for (const h of Array.isArray(r) ? r : [r]) await escribir(clave, f, h);
    }
  }

  // peso y medidas: «peso» en «yo», «kilos» en la plantilla; la hora local de «yo» pasa a instante UTC
  await convertir("pesajes", (f) => {
    const d = f.data;
    const kilos = num(d.peso ?? d.kilos);
    const dia = fechaDe(d.fecha);
    if (kilos === null || !dia) return { omitir: "sin fecha o sin peso" };
    const hh = typeof d.medido_en === "string" ? /^(\d{2}:\d{2})/.exec(d.medido_en)?.[1] : undefined;
    const huella = f.fingerprint;
    return { coleccion: "pesajes", datos: { fecha: dia, kilos, medido_en: hh ? aInstante(dia, hh, txt(d.tz) ?? zonaPorOmision) : null, grasa: num(d.grasa), grasa_kg: num(d.grasa_kg), musculo: num(d.musculo), agua: num(d.agua), hueso: num(d.hueso), cintura: num(d.cintura), nota: txt(d.nota), origen: origenDe(huella, d.fuente) } };
  });

  // entrenamientos: los de Hevy de «yo» vienen en tres colecciones (el entrenamiento, sus ejercicios y la sesión del reloj); aquí son uno
  const entrenoPorHevy = new Map<string, string>();
  const entrenoPorDia = new Map<string, string>();
  const diasConHevy = new Set<string>();
  for (const f of origen.get("hevy_entrenos") ?? []) if (fechaDe(f.data.fecha)) diasConHevy.add(f.data.fecha as string);
  // «yo» guardaba cada sesión de Hevy también en «entrenamientos» (con su hevy_id). Con las huellas de la importación (no las de
  // Hevy) se reconoce por su instante de inicio; lo que el reloj le sumó (kcal, km) pasa al entrenamiento de Hevy
  const iniciosDeHevy = new Set((origen.get("hevy_entrenos") ?? []).map((f) => utc(f.data.inicio)).filter(Boolean));
  const sesionPorInicio = new Map<string, Record<string, unknown>>();
  for (const f of origen.get("entrenamientos") ?? []) if (txt(f.data.hevy_id) && utc(f.data.inicio)) sesionPorInicio.set(utc(f.data.inicio)!, f.data);
  await convertir("hevy_entrenos", (f) => {
    const d = f.data;
    const dia = fechaDe(d.fecha);
    if (!dia) return { omitir: "sin fecha" };
    const wid = /^hevy\|([^|]+)$/.exec(f.fingerprint ?? "")?.[1];
    const sesion = sesionPorInicio.get(utc(d.inicio) ?? "");
    return { coleccion: "entrenos", datos: { fecha: dia, actividad: txt(d.titulo) ?? "Entrenamiento", tipo: "Fuerza", minutos: enRango(entero(d.minutos), 1, 1440), km: enRango(num(sesion?.km), 0, 1000), kcal: enRango(num(sesion?.kcal), 0, 20000), inicio: utc(d.inicio), origen: "hevy" }, despues: (id) => { if (wid) entrenoPorHevy.set(wid, id); entrenoPorDia.set(`${dia}|${txt(d.titulo) ?? ""}`, id); } };
  });
  const widsDeHevy = new Set((origen.get("hevy_entrenos") ?? []).map((f) => /^hevy\|([^|]+)$/.exec(f.fingerprint ?? "")?.[1]).filter(Boolean));
  await convertir("entrenamientos", (f) => {
    const d = f.data;
    const dia = fechaDe(d.fecha);
    if (!dia) return { omitir: "sin fecha" };
    const tipo = tipoDeEntreno(d.tipo);
    // la sesión de Fuerza de Hevy ya es el entrenamiento de arriba; la de un reloj, el mismo día que Hevy, tampoco se cuenta dos veces
    if (tipo === "Fuerza" && txt(d.hevy_id) && (widsDeHevy.has(txt(d.hevy_id)!) || iniciosDeHevy.has(utc(d.inicio)))) return { omitir: "la sesión de Hevy ya viene como entrenamiento" };
    if (tipo === "Fuerza" && !txt(d.hevy_id) && diasConHevy.has(dia)) return { omitir: "un entrenamiento de fuerza de reloj el mismo día que uno de Hevy" };
    return { coleccion: "entrenos", datos: { fecha: dia, actividad: txt(d.titulo) ?? txt(d.tipo) ?? "Entrenamiento", tipo, minutos: enRango(entero(d.minutos), 1, 1440), km: enRango(num(d.km), 0, 1000), kcal: enRango(num(d.kcal), 0, 20000), inicio: instante(dia, d.inicio, d.tz), origen: origenDe(f.fingerprint, d.fuente) } };
  });
  await convertir("entrenos", (f) => {
    const d = f.data;
    const dia = fechaDe(d.fecha);
    const actividad = txt(d.actividad);
    if (!dia || !actividad) return { omitir: "sin fecha o sin actividad" };
    return { coleccion: "entrenos", datos: { fecha: dia, actividad, tipo: (TIPOS_DE_ENTRENO as readonly string[]).includes(d.tipo as string) ? d.tipo : tipoDeEntreno(d.tipo), minutos: enRango(entero(d.minutos), 1, 1440), esfuerzo: enRango(entero(d.esfuerzo), 1, 10), origen: "manual" } };
  });

  // los ejercicios de Hevy: de «yo» solo traen sus totales (series, repeticiones, volumen, mejor serie), no las series una por una
  const ordenPorEntreno = new Map<string, number>();
  await convertir("hevy_ejercicios", (f) => {
    const d = f.data;
    const nombre = txt(d.ejercicio);
    const m = /^hevy\|([^|]+)\|(\d+)$/.exec(f.fingerprint ?? "");
    const entreno = (m && entrenoPorHevy.get(m[1]!)) ?? entrenoPorDia.get(`${fechaDe(d.fecha)}|${txt(d.entreno) ?? ""}`);
    if (!nombre) return { omitir: "sin nombre de ejercicio" };
    if (!entreno) return { omitir: "su entrenamiento no se trajo" };
    const orden = m ? Number(m[2]) + 1 : (ordenPorEntreno.get(entreno) ?? 0) + 1;
    ordenPorEntreno.set(entreno, Math.max(orden, ordenPorEntreno.get(entreno) ?? 0));
    const corporal = d.peso_corporal === true;
    return { coleccion: "ejercicios", datos: { entreno, orden: Math.min(orden, 200), nombre, plantilla: txt(d.ejercicio_id), resumen_series: enRango(entero(d.series), 0, 1000), resumen_volumen_kg: enRango(num(d.volumen), 0, 10_000_000), resumen_mejor_peso_kg: corporal ? 0 : enRango(num(d.mejor_peso), 0, 1000), resumen_mejor_reps: enRango(entero(d.mejor_reps), 0, 1000) } };
  });

  // lo comido: una fila por comida, o el total del día que traía un servicio
  await convertir("comidas", (f) => {
    const d = f.data;
    const dia = fechaDe(d.fecha);
    if (!dia) return { omitir: "sin fecha" };
    const o = origenDe(f.fingerprint, d.fuente);
    const momento = ["Desayuno", "Comida", "Cena", "Colación"].includes(d.momento as string) ? d.momento : o === "fatsecret" ? "Día" : null;
    return { coleccion: "comidas", datos: { fecha: dia, momento, calorias: num(d.calorias), proteina: num(d.proteina), carbohidratos: num(d.carbohidratos), grasa: num(d.grasa), parcial: typeof d.parcial === "boolean" ? d.parcial : null, origen: o } };
  });

  await convertir("metricas_diarias", (f) => {
    const d = f.data;
    const dia = fechaDe(d.fecha);
    if (!dia) return { omitir: "sin fecha" };
    return { coleccion: "metricas", datos: { fecha: dia, pasos: enRango(entero(d.pasos), 0, 200000), sueno_min: enRango(entero(d.sueno), 0, 1440), pulso_reposo: enRango(num(d.frecuencia_reposo), 25, 220), hrv: enRango(num(d.hrv), 1, 500), vo2max: enRango(num(d.vo2_max), 10, 90), energia_activa: enRango(num(d.energia_activa), 0, 20000), parcial: typeof d.parcial === "boolean" ? d.parcial : null, confirmado: typeof d.confirmado === "boolean" ? d.confirmado : null, origen: origenDe(f.fingerprint, d.fuente) } };
  });

  // hábitos: solo las casillas que el área destino ya tiene; las demás se dicen, no se pierden en silencio
  const conocidos = new Set(destino.habitosDefinidos.map((h) => h.clave));
  const sinCasilla = new Set<string>();
  await convertir("habitos", (f) => {
    const dia = fechaDe(f.data.dia);
    if (!dia) return { omitir: "sin día" };
    const marcas: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(f.data)) {
      if (typeof v !== "boolean") continue;
      if (conocidos.has(k)) marcas[k] = v;
      else sinCasilla.add(k);
    }
    return { coleccion: "habitos", datos: { dia, ...marcas, nota: txt(f.data.nota) } };
  });
  for (const k of sinCasilla) avisos.push(`el hábito «${k}» no tiene casilla en «habitos» del área de Salud: añade el campo y vuelve a traer`);

  await convertir("agenda", (f) => {
    const d = f.data;
    const dia = fechaDe(d.fecha);
    const que = txt(d.que);
    if (!dia || !que) return { omitir: "sin fecha o sin descripción" };
    return { coleccion: "agenda", datos: { fecha: dia, que, tipo: (TIPOS_DE_AGENDA as readonly string[]).includes(d.tipo as string) ? d.tipo : null, detalle: txt(d.detalle), hecho: d.hecho === true } };
  });

  // metas: el objetivo diario de comida pasa a una meta por nutriente; la de peso y la de fuerza por semana, directo
  await convertir("objetivos_diarios", (f) => {
    const desde = fechaDe(f.data.desde);
    if (!desde) return { omitir: "sin fecha de inicio" };
    return (["calorias", "proteina", "carbohidratos", "grasa"] as const).flatMap((tipo) => (num(f.data[tipo]) === null ? [] : [{ coleccion: "metas", datos: { tipo, valor: num(f.data[tipo]), desde }, huella: `${f.fingerprint ?? `salud|${f.id}`}|${tipo}` }]));
  });
  await convertir("metas", (f) => {
    const d = f.data;
    const tipo = txt(d.tipo) ?? "peso";
    if (tipo === "peso") {
      const valor = num(d.valor ?? d.meta);
      return valor === null ? { omitir: "meta de peso sin valor" } : { coleccion: "metas", datos: { tipo: "peso", valor, inicio: num(d.inicio), desde: fechaDe(d.fecha_inicio), hasta: fechaDe(d.fecha_meta), nota: txt(d.base) ? "Calculada por una regla de la importación" : null } };
    }
    if (tipo === "fuerza" && d.periodo === "semana" && num(d.valor) !== null) return { coleccion: "metas", datos: { tipo: "fuerza_semana", valor: num(d.valor) } };
    return { omitir: "una meta de proceso sin equivalente en Salud" };
  });

  // lo que el módulo no tiene: se dice, no se pierde en silencio
  const sabidas = new Set(["pesajes", "hevy_entrenos", "entrenamientos", "entrenos", "hevy_ejercicios", "comidas", "metricas_diarias", "habitos", "agenda", "objetivos_diarios", "metas", "notas"]);
  for (const [clave, filas] of origen) if (!sabidas.has(clave)) for (let i = 0; i < filas.length; i++) omitir(clave, "sin equivalente en el módulo de Salud");
  if (origen.has("notas")) avisos.push("las notas del área de origen no se traen: cópialas a mano las que quieras");

  return {
    lotes: [lote],
    traidos,
    omitidos: [...omitidos].map(([k, n]) => ({ coleccion: k.split("\u0000")[0]!, motivo: k.split("\u0000")[1]!, n })),
    avisos,
  };
}
