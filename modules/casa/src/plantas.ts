import { randomUUID } from "node:crypto";
import { DomainError, isCalendarDate, normalizeConcept } from "@nodo/core";
import { type Tx, applyChange, hoyDe } from "@nodo/db";
import { type ActionContext, type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { sumarDias } from "./calculos.ts";
import { alta, area, bloquear, cambia, delArea, fecha, id, motivo, persona as personaEntrada } from "./comun.ts";
import { elegirCuarto } from "./cuartos-acciones.ts";
import { type Datos, coleccionesDe, leer, nombreDe, personaDe } from "./leer.ts";
import { DIAS_DE_INICIO, ETIQUETA_DE_PLANTA, LARGO_DE_NOMBRE_DE_PLANTA, MAXIMO_DE_DIAS, MINIMO_DE_DIAS, TIERRAS, TIPOS_DE_PLANTA, type Tierra, ajustarIntervalo, cuandoToca, fraseDeAjuste, frase, haceDias, postura, proximoRiego, tocaHasta } from "./plantas-calculos.ts";

// Las plantas de Casa: cada una vive en un cuarto, se riega y se cuida con lo que la persona va diciendo. Los días con que empieza son
// una sugerencia por tipo que ella edita; desde el primer riego manda lo que dijo la tierra. Nada identifica una planta ni dice cómo
// cuidarla: solo guarda lo que se hizo y calcula lo que toca. Las colecciones no son de las Casas anteriores: «actualizar_casa» las crea.

const sinPlantas = () => new DomainError("invalido", "esta área todavía no guarda plantas: quien la administra la pone al día («actualizar_casa»)");
const t = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const marca = { prueba: camposDeDinero.prueba };

export interface Planta {
  id: string;
  version: number;
  nombre: string;
  tipo: (typeof TIPOS_DE_PLANTA)[number];
  cuarto: string | null;
  cada_dias: number;
  cada_dias_inicial: number | null;
  ultimo_riego: string | null;
  proximo_riego: string | null;
  tierra_ultima: Tierra | null;
  abono_cada_dias: number | null;
  nota: string | null;
}
export interface Cuidado {
  id: string;
  planta: string;
  tipo: string;
  fecha: string;
  tierra: string | null;
  persona: string | null;
  creado: string;
}
export interface Salida {
  id: string;
  version: number;
  persona: string;
  desde: string;
  hasta: string;
  riega: string;
}
export interface Plantas {
  area: string;
  colecciones: Record<string, string>;
  plantas: Planta[];
  cuidados: Cuidado[];
  salidas: Salida[];
  /** Los renglones de cuidado que tienen foto. */
  fotos: Set<string>;
}

const vacias = (areaId: string, colecciones: Record<string, string>): Plantas => ({ area: areaId, colecciones, plantas: [], cuidados: [], salidas: [], fotos: new Set() });

/** Las plantas del área; null si el área aún no tiene sus colecciones (las Casas anteriores), sin lanzar. */
export async function plantasDe(tx: Tx, areaId: string): Promise<Plantas | null> {
  const { rows: cols } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'casa' and key in ('plantas', 'cuidados_plantas', 'salidas_plantas') and not archived", [areaId]);
  const colecciones = Object.fromEntries(cols.map((c) => [c.key as string, c.id as string]));
  if (!colecciones.plantas || !colecciones.cuidados_plantas || !colecciones.salidas_plantas) return null;
  const { rows } = await tx.query("select id, collection_id, version, data, created_at from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) order by created_at, id", [areaId, Object.values(colecciones)]);
  const pl = plantasDesde(areaId, colecciones, rows as FilaDePlanta[])!;
  pl.fotos = new Set((await tx.query("select app.fotos_de_plantas($1) as id", [areaId])).rows.map((r) => r.id as string));
  return pl;
}

export interface FilaDePlanta {
  id: string;
  collection_id: string;
  version: number;
  data: Record<string, unknown>;
  created_at: Date;
}

/** Las plantas con filas ya leídas (sin fotos): Hoy las toma de la lectura de la casa y no cuesta otra consulta. null si faltan sus colecciones. */
export function plantasDesde(areaId: string, colecciones: Record<string, string>, rows: FilaDePlanta[]): Plantas | null {
  if (!colecciones.plantas || !colecciones.cuidados_plantas || !colecciones.salidas_plantas) return null;
  const pl = vacias(areaId, { plantas: colecciones.plantas, cuidados_plantas: colecciones.cuidados_plantas, salidas_plantas: colecciones.salidas_plantas });
  const clave = new Map(Object.entries(pl.colecciones).map(([k, v]) => [v, k]));
  const filas = rows.filter((r) => clave.has(r.collection_id)).sort((x, y) => +x.created_at - +y.created_at || (x.id < y.id ? -1 : 1));
  for (const r of filas) {
    const d = r.data as Record<string, unknown>;
    switch (clave.get(r.collection_id)) {
      case "plantas":
        pl.plantas.push({ id: r.id, version: r.version, nombre: String(d.nombre ?? ""), tipo: (TIPOS_DE_PLANTA as readonly string[]).includes(d.tipo as string) ? (d.tipo as Planta["tipo"]) : "hoja_grande", cuarto: t(d.cuarto), cada_dias: n(d.cada_dias) ?? 7, cada_dias_inicial: n(d.cada_dias_inicial), ultimo_riego: t(d.ultimo_riego), proximo_riego: t(d.proximo_riego), tierra_ultima: (TIERRAS as readonly string[]).includes(d.tierra_ultima as string) ? (d.tierra_ultima as Tierra) : null, abono_cada_dias: n(d.abono_cada_dias), nota: t(d.nota) });
        break;
      case "cuidados_plantas":
        pl.cuidados.push({ id: r.id, planta: String(d.planta ?? ""), tipo: String(d.tipo ?? ""), fecha: String(d.fecha ?? ""), tierra: t(d.tierra), persona: t(d.persona), creado: (r.created_at as Date).toISOString() });
        break;
      case "salidas_plantas":
        pl.salidas.push({ id: r.id, version: r.version, persona: String(d.persona ?? ""), desde: String(d.desde ?? ""), hasta: String(d.hasta ?? ""), riega: String(d.riega ?? "") });
        break;
    }
  }
  return pl;
}

async function leerPlantas(tx: Tx, areaId: string): Promise<Plantas> {
  await coleccionesDe(tx, areaId);
  const pl = await plantasDe(tx, areaId);
  if (!pl) throw sinPlantas();
  return pl;
}

/** Una planta por su id o por su nombre; dos con el mismo nombre no se adivinan. */
function plantaDe(pl: Plantas, texto: string): Planta {
  if (UUID.test(texto)) {
    const por = pl.plantas.find((p) => p.id === texto);
    if (por) return por;
  }
  const buscado = normalizeConcept(texto);
  const hallados = pl.plantas.filter((p) => normalizeConcept(p.nombre) === buscado);
  if (hallados.length === 1) return hallados[0]!;
  if (hallados.length > 1) throw new DomainError("invalido", `hay ${hallados.length} plantas que se llaman «${texto}»: manda su id`);
  throw new DomainError("no_existe", `no hay una planta «${texto}»; las que hay: ${pl.plantas.slice(0, 20).map((p) => p.nombre).join(", ") || "ninguna"}`);
}

const datosMin = (pl: Plantas) => ({ colecciones: pl.colecciones }) as unknown as Datos;
const hoyDeAccion = (ctx: ActionContext) => hoyDe(ctx.tx, ctx.ahora);
const conflicto = (p: Planta, e: number) => new DomainError("conflicto", `la planta va en la versión ${p.version} y mandaste la ${e}: alguien la cambió, vuelve a leerla`, { version: p.version });

/** Lo que se dice de una planta hoy: cuándo toca, cómo se ve, sus cuidados y su foto de antes y de ahora. */
export function fichaDePlanta(pl: Plantas, p: Planta, hoy: string) {
  const suyos = pl.cuidados.filter((c) => c.planta === p.id);
  const cuando = cuandoToca(p.proximo_riego, hoy);
  const pos = postura(p, hoy);
  const fotos = suyos.filter((c) => c.tipo === "foto" && pl.fotos.has(c.id)).sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.creado < b.creado ? -1 : 1));
  const abonado = haceDias(suyos, "abono", hoy);
  const trasplantado = haceDias(suyos, "trasplante", hoy);
  const ultimo = (tipo: string) => suyos.filter((c) => c.tipo === tipo).reduce<string | null>((m, c) => (m === null || c.fecha > m ? c.fecha : m), null);
  const riegos = suyos.filter((c) => c.tipo === "riego").length;
  return {
    planta: p.id,
    version: p.version,
    nombre: p.nombre,
    tipo: p.tipo,
    dibujo: ETIQUETA_DE_PLANTA[p.tipo],
    cuarto: p.cuarto,
    cada_dias: p.cada_dias,
    cada_dias_inicial: p.cada_dias_inicial,
    es_sugerencia: riegos === 0 && p.cada_dias === (p.cada_dias_inicial ?? p.cada_dias),
    ultimo_riego: p.ultimo_riego,
    proximo_riego: p.proximo_riego,
    tierra_ultima: p.tierra_ultima,
    cuando: cuando.estado,
    dias: cuando.dias,
    frase: frase(p.proximo_riego, hoy),
    postura: pos.postura,
    dias_sin_agua: pos.dias_sin_agua,
    abono: { cada_dias: p.abono_cada_dias, ultimo: ultimo("abono"), hace_dias: abonado, toca: p.abono_cada_dias !== null && (abonado === null || abonado >= p.abono_cada_dias) },
    trasplante: { ultimo: ultimo("trasplante"), hace_dias: trasplantado },
    foto_antes: fotos.length > 1 ? fotos[0]!.id : null,
    foto_ahora: fotos.length ? fotos.at(-1)!.id : null,
    fecha_antes: fotos.length > 1 ? fotos[0]!.fecha : null,
    fecha_ahora: fotos.length ? fotos.at(-1)!.fecha : null,
    nota: p.nota,
  };
}

const orden = (a: ReturnType<typeof fichaDePlanta>, b: ReturnType<typeof fichaDePlanta>) => {
  const x = a.proximo_riego ?? "9999-12-31";
  const y = b.proximo_riego ?? "9999-12-31";
  return x < y ? -1 : x > y ? 1 : a.nombre.localeCompare(b.nombre, "es");
};

const salidaVigente = (s: Salida, hoy: string) => s.hasta >= hoy;
function fichaDeSalida(pl: Plantas, datos: Pick<Datos, "nombres">, s: Salida) {
  const sale = tocaHasta(pl.plantas.map((p) => ({ ...p, id: p.id })), s.hasta);
  return { salida: s.id, version: s.version, persona: s.persona, nombre: nombreDe(datos, s.persona), desde: s.desde, hasta: s.hasta, riega: s.riega, riega_nombre: nombreDe(datos, s.riega), toca: sale.map((p) => ({ planta: p.id, nombre: p.nombre, cuarto: p.cuarto, proximo_riego: p.proximo_riego, riegos: p.riegos })) };
}

const salidaFicha = z.record(z.string(), z.unknown());
const nombre = z.string().trim().min(1).max(LARGO_DE_NOMBRE_DE_PLANTA);
const dias = z.number().int().min(MINIMO_DE_DIAS).max(MAXIMO_DE_DIAS);
const PLANTA = z.string().trim().min(1).max(200).describe("La planta (su nombre) o su id.");
const SUGERENCIA = `Cada cuántos días se riega. Sin él se sugiere uno por tipo (${TIPOS_DE_PLANTA.map((x) => `${ETIQUETA_DE_PLANTA[x].toLowerCase()} ${DIAS_DE_INICIO[x]}`).join(", ")}): es solo un punto de partida que se corrige, y desde el primer riego manda lo que diga la tierra.`;

/** Fecha de un cuidado: la que se manda o hoy; nunca en el futuro. */
function diaDeCuidado(e: { fecha?: string | undefined }, hoy: string): string {
  const dia = e.fecha ?? hoy;
  if (dia > hoy) throw new DomainError("invalido", "esa fecha todavía no llega: un cuidado se anota el día en que se hizo o antes");
  return dia;
}

export const accionesDePlantas: ActionDef[] = [
  defineAction({
    id: "casa.ver_plantas",
    descripcion: "Las plantas de esta casa, las que tocan primero adelante: cada una con su tipo (su dibujo), su cuarto, cada cuántos días se riega («es_sugerencia» dice si ese número aún es el de inicio), cuándo toca, cómo se ve («postura»: erguida, cansada o caída según los días de atraso), el último abono y trasplante y sus fotos de antes y de ahora. Trae también las salidas vigentes («Voy a salir»: quién se va, quién riega y qué toca regar hasta que vuelva). «disponible» es false si el área aún no guarda plantas («actualizar_casa»). No identifica plantas ni da consejos de cuidado. Solo lee.",
    permiso: "leer",
    entrada: z.strictObject({ area }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      await coleccionesDe(ctx.tx, e.area);
      const pl = await plantasDe(ctx.tx, e.area);
      const hoy = await hoyDeAccion(ctx);
      const sugerencias = TIPOS_DE_PLANTA.map((x) => ({ tipo: x, dibujo: ETIQUETA_DE_PLANTA[x], dias: DIAS_DE_INICIO[x] }));
      if (!pl) return { disponible: false, hoy, tipos: sugerencias, plantas: [], salidas: [], tocan_hoy: 0 };
      const datos = await leer(ctx.tx, e.area);
      const plantas = pl.plantas.map((p) => fichaDePlanta(pl, p, hoy)).sort(orden);
      return {
        disponible: true,
        hoy,
        tipos: sugerencias,
        nota_de_los_dias: "Los días con que empieza una planta son una sugerencia por tipo; se editan y se ajustan solos con lo que dice la tierra al regar.",
        tierras: [...TIERRAS],
        tocan_hoy: plantas.filter((p) => p.cuando === "hoy" || p.cuando === "atrasada").length,
        plantas,
        salidas: pl.salidas.filter((s) => salidaVigente(s, hoy)).map((s) => fichaDeSalida(pl, datos, s)),
      };
    },
  }),

  defineAction({
    id: "casa.ver_planta",
    descripcion: "Una planta con su historia: sus riegos, abonos, trasplantes y fotos, del más nuevo al más viejo (hasta 60), con quién lo hizo y cómo estaba la tierra en cada riego. Solo lee.",
    permiso: "leer",
    entrada: z.strictObject({ area, planta: PLANTA }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, planta: "Pothos" }),
    async ejecutar(ctx, e) {
      const pl = await leerPlantas(ctx.tx, e.area);
      const p = plantaDe(pl, e.planta);
      const datos = await leer(ctx.tx, e.area);
      const hoy = await hoyDeAccion(ctx);
      const historia = pl.cuidados.filter((c) => c.planta === p.id).sort((a, b) => (a.fecha === b.fecha ? (a.creado < b.creado ? 1 : -1) : a.fecha < b.fecha ? 1 : -1)).slice(0, 60);
      return { ...fichaDePlanta(pl, p, hoy), historia: historia.map((c) => ({ cuidado: c.id, tipo: c.tipo, fecha: c.fecha, tierra: c.tierra, quien: c.persona ? nombreDe(datos, c.persona) : null, con_foto: pl.fotos.has(c.id) })) };
    },
  }),

  defineAction({
    id: "casa.anadir_planta",
    descripcion: `Añade una planta a un cuarto de la casa. Lo mínimo es el nombre, el tipo y el cuarto. ${SUGERENCIA} «ultimo_riego» es cuándo se regó por última vez (sin él, hoy): de ahí sale cuándo toca. Con «abono_cada_dias» se avisa cuándo abonar; sin él no se avisa de abonos. No identifica la planta ni dice cómo cuidarla.`,
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      nombre,
      tipo: z.enum(TIPOS_DE_PLANTA).describe("Cómo se dibuja: suculenta, cactus, colgante, hoja_grande, hierba, flor o arbol."),
      cuarto: z.string().trim().min(1).max(40).describe("En qué cuarto está: uno de los de esta casa («ver_cuartos» los lista)."),
      cada_dias: dias.optional().describe(SUGERENCIA),
      ultimo_riego: fecha.optional().describe("Cuándo se regó por última vez; sin ella, hoy."),
      abono_cada_dias: z.number().int().min(7).max(365).optional().describe("Cada cuántos días se abona; solo si la persona lo quiere."),
      nota: z.string().trim().min(1).max(500).optional(),
      motivo,
      ...marca,
    }),
    salida: z.object({ planta: id, version: z.number().int(), cada_dias: z.number().int(), es_sugerencia: z.boolean(), proximo_riego: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Pothos", tipo: "colgante" as const, cuarto: "Sala", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pl = await leerPlantas(ctx.tx, e.area);
      if (pl.plantas.length >= 200) throw new DomainError("invalido", "una casa guarda hasta 200 plantas");
      const hoy = await hoyDeAccion(ctx);
      const ultimo = e.ultimo_riego ?? hoy;
      if (ultimo > hoy) throw new DomainError("invalido", "el último riego no puede ser después de hoy");
      const cada = e.cada_dias ?? DIAS_DE_INICIO[e.tipo];
      const proximo = proximoRiego(ultimo, cada);
      const hecho = await alta(ctx.tx, datosMin(pl), "plantas", { nombre: e.nombre, tipo: e.tipo, cuarto: await elegirCuarto(ctx.tx, e.area, e.cuarto), cada_dias: cada, cada_dias_inicial: cada, ultimo_riego: ultimo, proximo_riego: proximo, tierra_ultima: null, abono_cada_dias: e.abono_cada_dias ?? null, nota: e.nota ?? null }, e.motivo);
      return { planta: hecho.recordId, version: hecho.record.version, cada_dias: cada, es_sugerencia: e.cada_dias === undefined, proximo_riego: proximo };
    },
  }),

  defineAction({
    id: "casa.cambiar_planta",
    descripcion: "Cambia los datos de una planta: nombre, tipo, cuarto, cada cuántos días se riega o se abona, su nota. Manda solo lo que cambia; con null borras la nota o el aviso de abono. Si cambias «cada_dias», lo que toca regarla se recalcula desde su último riego.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      planta: PLANTA,
      version: z.number().int().describe("La versión que leíste."),
      nombre: nombre.optional(),
      tipo: z.enum(TIPOS_DE_PLANTA).optional(),
      cuarto: z.string().trim().min(1).max(40).optional(),
      cada_dias: dias.optional(),
      abono_cada_dias: z.number().int().min(7).max(365).nullable().optional(),
      nota: z.string().trim().min(1).max(500).nullable().optional(),
      motivo,
      ...marca,
    }),
    salida: z.object({ planta: id, version: z.number().int(), proximo_riego: z.string().nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, planta: "Pothos", version: e.version, cada_dias: 6, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pre = await leerPlantas(ctx.tx, e.area);
      const elegida = plantaDe(pre, e.planta);
      await bloquear(ctx.tx, elegida.id);
      const pl = await leerPlantas(ctx.tx, e.area);
      const p = plantaDe(pl, elegida.id);
      if (e.version !== p.version) throw conflicto(p, e.version);
      const patch: Record<string, unknown> = {};
      if (e.nombre !== undefined) patch.nombre = e.nombre;
      if (e.tipo !== undefined) patch.tipo = e.tipo;
      if (e.cuarto !== undefined) patch.cuarto = await elegirCuarto(ctx.tx, e.area, e.cuarto);
      if (e.abono_cada_dias !== undefined) patch.abono_cada_dias = e.abono_cada_dias;
      if (e.nota !== undefined) patch.nota = e.nota;
      let proximo = p.proximo_riego;
      if (e.cada_dias !== undefined && e.cada_dias !== p.cada_dias) {
        patch.cada_dias = e.cada_dias;
        if (p.ultimo_riego) patch.proximo_riego = proximo = proximoRiego(p.ultimo_riego, e.cada_dias);
      }
      if (!Object.keys(patch).length) return { planta: p.id, version: p.version, proximo_riego: proximo };
      const hecho = await cambia(ctx.tx, datosMin(pl), "plantas", p.id, p.version, patch, e.motivo);
      return { planta: p.id, version: hecho.record.version, proximo_riego: proximo };
    },
  }),

  defineAction({
    id: "casa.regar_planta",
    descripcion: "Anota que se regó una planta. Pregunta «¿cómo estaba la tierra?» (seca, bien o humeda) y con eso ajusta sola el siguiente riego de ESA planta: seca, riega más seguido; húmeda, menos; bien, igual. Responde cada cuántos días quedó y cuándo toca. Si ya se regó ese mismo día no lo repite y lo dice («ya_regada»). Queda quién la regó.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, planta: PLANTA, tierra: z.enum(TIERRAS).describe("Cómo estaba la tierra al regar: seca, bien o humeda."), fecha: fecha.optional(), version: z.number().int().optional().describe("La versión que leíste, para no pisar a otra persona."), motivo, ...marca }),
    salida: z.object({ planta: id, version: z.number().int(), nombre: z.string(), ya_regada: z.boolean(), cada_dias: z.number().int(), antes: z.number().int(), proximo_riego: z.string().nullable(), frase: z.string(), cuidado: id.nullable(), lote: id.nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, planta: "Pothos", tierra: "bien" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pre = await leerPlantas(ctx.tx, e.area);
      const elegida = plantaDe(pre, e.planta);
      await bloquear(ctx.tx, elegida.id);
      const pl = await leerPlantas(ctx.tx, e.area);
      const p = plantaDe(pl, elegida.id);
      const hoy = await hoyDeAccion(ctx);
      const dia = diaDeCuidado(e, hoy);
      if (e.version !== undefined && e.version !== p.version) throw conflicto(p, e.version);
      const ya = (v: Planta) => ({ planta: v.id, version: v.version, nombre: v.nombre, ya_regada: true, cada_dias: v.cada_dias, antes: v.cada_dias, proximo_riego: v.proximo_riego, frase: `${v.nombre} ya se regó ese día`, cuidado: null, lote: null });
      if (p.ultimo_riego !== null && p.ultimo_riego >= dia && pl.cuidados.some((c) => c.planta === p.id && c.tipo === "riego" && c.fecha === dia)) return ya(p);
      if (p.ultimo_riego !== null && p.ultimo_riego > dia) throw new DomainError("invalido", `esta planta ya se regó el ${p.ultimo_riego}, después de esa fecha`);
      const cada = ajustarIntervalo(p.cada_dias, e.tierra);
      const proximo = proximoRiego(dia, cada);
      const lote = randomUUID();
      const registro = await alta(ctx.tx, datosMin(pl), "cuidados_plantas", { planta: p.id, tipo: "riego", fecha: dia, tierra: e.tierra, persona: ctx.userId, nota: null }, e.motivo, { lote });
      const hecho = await cambia(ctx.tx, datosMin(pl), "plantas", p.id, p.version, { cada_dias: cada, ultimo_riego: dia, proximo_riego: proximo, tierra_ultima: e.tierra }, e.motivo, lote);
      return { planta: p.id, version: hecho.record.version, nombre: p.nombre, ya_regada: false, cada_dias: cada, antes: p.cada_dias, proximo_riego: proximo, frase: fraseDeAjuste(p.cada_dias, cada), cuidado: registro.recordId, lote };
    },
  }),

  ...(["abonar", "trasplantar"] as const).map((verbo) => {
    const abono = verbo === "abonar";
    return defineAction({
      id: `casa.${verbo}_planta`,
      descripcion: abono
        ? "Anota que se abonó una planta: queda la fecha y quién. Si la planta tiene «abono_cada_dias», el aviso de abonar se cuenta desde aquí. Si ya se abonó ese día no lo repite."
        : "Anota que se trasplantó una planta (a una maceta nueva, con tierra nueva): queda la fecha y quién, para saber cuánto lleva en la misma maceta. Si ya se anotó ese día no lo repite.",
      permiso: "datos" as const,
      prueba: true as const,
      entrada: z.strictObject({ area, planta: PLANTA, fecha: fecha.optional(), nota: z.string().trim().min(1).max(500).optional(), motivo, ...marca }),
      salida: z.object({ planta: id, nombre: z.string(), ya_anotado: z.boolean(), cuidado: id.nullable(), fecha: z.string(), prueba: z.literal(true).optional() }),
      area: delArea,
      ejemplo: (e: { area: string }) => ({ area: e.area, planta: "Pothos", motivo: "ejemplo" }),
      async ejecutar(ctx: ActionContext, e: { area: string; planta: string; fecha?: string | undefined; nota?: string | undefined; motivo: string }) {
        const pre = await leerPlantas(ctx.tx, e.area);
        const elegida = plantaDe(pre, e.planta);
        await bloquear(ctx.tx, elegida.id);
        const pl = await leerPlantas(ctx.tx, e.area);
        const p = plantaDe(pl, elegida.id);
        const dia = diaDeCuidado(e, await hoyDeAccion(ctx));
        const tipo = abono ? "abono" : "trasplante";
        if (pl.cuidados.some((c) => c.planta === p.id && c.tipo === tipo && c.fecha === dia)) return { planta: p.id, nombre: p.nombre, ya_anotado: true, cuidado: null, fecha: dia };
        const registro = await alta(ctx.tx, datosMin(pl), "cuidados_plantas", { planta: p.id, tipo, fecha: dia, tierra: null, persona: ctx.userId, nota: e.nota ?? null }, e.motivo);
        return { planta: p.id, nombre: p.nombre, ya_anotado: false, cuidado: registro.recordId, fecha: dia };
      },
    });
  }),

  defineAction({
    id: "casa.anotar_foto_de_planta",
    descripcion: "Abre un renglón de foto para una planta (la del antes y la de ahora son la primera y la última). Responde el id del renglón: la foto en sí se sube desde la web, nunca por una llave. Una foto por renglón; para otra foto, otro renglón.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, planta: PLANTA, fecha: fecha.optional(), motivo, ...marca }),
    salida: z.object({ planta: id, cuidado: id, fecha: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, planta: "Pothos", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pl = await leerPlantas(ctx.tx, e.area);
      const p = plantaDe(pl, e.planta);
      const dia = diaDeCuidado(e, await hoyDeAccion(ctx));
      const registro = await alta(ctx.tx, datosMin(pl), "cuidados_plantas", { planta: p.id, tipo: "foto", fecha: dia, tierra: null, persona: ctx.userId, nota: null }, e.motivo);
      return { planta: p.id, cuidado: registro.recordId, fecha: dia };
    },
  }),

  defineAction({
    id: "casa.quitar_planta",
    descripcion: "Quita una planta de la casa (no se borra: se archiva y su historia queda en el libro; «deshacer» la devuelve).",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, planta: PLANTA, version: z.number().int().describe("La versión que leíste."), motivo, ...marca }),
    salida: z.object({ planta: id, nombre: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, planta: "Pothos", version: e.version, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pl = await leerPlantas(ctx.tx, e.area);
      const p = plantaDe(pl, e.planta);
      if (e.version !== p.version) throw conflicto(p, e.version);
      await applyChange(ctx.tx, { collectionId: pl.colecciones.plantas!, recordId: p.id, change: { kind: "archive", version: p.version }, reason: e.motivo });
      return { planta: p.id, nombre: p.nombre };
    },
  }),

  defineAction({
    id: "casa.voy_a_salir",
    descripcion: "«Voy a salir»: anota que quien actúa no estará de «desde» (sin él, hoy) a «hasta» y quién riega mientras tanto (una persona con acceso al área; nunca un nombre libre). Responde qué plantas tocan hasta que vuelva y cuántos riegos caen en esos días, para dejárselo dicho. Mientras dura, el aviso de regar le llega a quien riega y no a quien se fue.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, hasta: fecha.describe("El último día que no estás."), desde: fecha.optional(), riega: personaEntrada.describe("Quién riega mientras no estás: su nombre en el área o su id."), motivo, ...marca }),
    salida: salidaFicha,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, hasta: sumarDias("2026-12-15", 7), riega: "Beto", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pl = await leerPlantas(ctx.tx, e.area);
      const datos = await leer(ctx.tx, e.area);
      const hoy = await hoyDeAccion(ctx);
      const desde = e.desde ?? hoy;
      if (!isCalendarDate(e.hasta) || e.hasta < desde) throw new DomainError("invalido", "vuelves el mismo día en que sales o después");
      if (e.hasta > sumarDias(desde, 120)) throw new DomainError("invalido", "una salida dura hasta 120 días");
      const quien = personaDe(datos, e.riega, ctx.userId);
      if (quien.estado === "invitada") throw new DomainError("invalido", `${quien.nombre} aún no aceptó la invitación: no puede regar hasta que la acepte`);
      if (quien.id === ctx.userId) throw new DomainError("invalido", "quien riega mientras no estás es otra persona de la casa");
      const hecho = await alta(ctx.tx, datosMin(pl), "salidas_plantas", { persona: ctx.userId, desde, hasta: e.hasta, riega: quien.id }, e.motivo);
      const s: Salida = { id: hecho.recordId, version: hecho.record.version, persona: ctx.userId, desde, hasta: e.hasta, riega: quien.id };
      return fichaDeSalida(pl, datos, s);
    },
  }),

  defineAction({
    id: "casa.quitar_salida",
    descripcion: "Cancela una salida de «Voy a salir» (por ejemplo, porque volviste antes). La quita quien la anotó o quien define el área; no se borra, se archiva.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, salida: id, version: z.number().int().describe("La versión que leíste."), motivo, ...marca }),
    salida: z.object({ salida: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, salida: e.registro, version: e.version, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pl = await leerPlantas(ctx.tx, e.area);
      const s = pl.salidas.find((x) => x.id === e.salida);
      if (!s) throw new DomainError("no_existe", "esa salida no existe o ya se quitó");
      if (e.version !== s.version) throw new DomainError("conflicto", "alguien cambió esa salida: vuelve a leerla", { version: s.version });
      await applyChange(ctx.tx, { collectionId: pl.colecciones.salidas_plantas!, recordId: s.id, change: { kind: "archive", version: s.version }, reason: e.motivo });
      return { salida: s.id };
    },
  }),
];
