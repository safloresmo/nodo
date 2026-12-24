import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, normalizeConcept } from "@nodo/core";
import { createArea, createCollection, createDashboard, updateCollection } from "@nodo/db";
import { type ActionContext, type ActionDef, automatico, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { accionesDeConversion } from "./convertir-acciones.ts";
import { alta, archiva, area, bloquear, cambia, delArea, fecha, huella, id, motivo, texto } from "./comun.ts";
import { avanceReal, bloqueadaPor, siguienteRepeticion } from "./calculos.ts";
import { ETAPAS, INTERESES, PRIORIDADES, REPETICIONES, ESTADOS_DE_TAREA, colecciones as definicion } from "./esquema.ts";
import { type Datos, type Reg, hoyDe, leer, registroDe } from "./leer.ts";
import { DORMIDO_DIAS, calcularResumen } from "./resumen.ts";
import { verTablero } from "./tablero.ts";
import { tablerosProyectos } from "./tableros.ts";

// Las acciones de Proyectos. Cada una escribe por la puerta de siempre (applyChange): motivo, versión, autoría y libro.
// Ninguna mueve dinero, así que ninguna pide confirmación; lo que administra el área (crearla, convertirla) es solo de personas.

export const base = { id: "proyectos", version: 1, colecciones: definicion, tableros: tablerosProyectos };

const prueba = camposDeDinero.prueba;
const version = z.number().int().positive().optional().describe("La versión que leíste: si cambió, responde «conflicto». Sin ella, se toma la actual.");
const proyectoRef = texto.describe("El proyecto: su nombre (sin importar mayúsculas ni acentos) o su id.");
const tareaRef = texto.describe("La tarea: su nombre o su id.");
const descripcion = z.string().trim().min(1).max(500).describe("Qué es el proyecto, en una o dos frases.");
const portada = z.string().trim().max(2000).describe("La dirección https de la imagen de portada (la imagen misma, no su página).");
/** Cuántos proyectos se pueden fijar: pocos, para que lo fijado siga siendo lo primero. */
export const MAX_FIJADOS = 6;
const salidaPrueba = { prueba: z.literal(true).optional() };

/** Siembra las colecciones (del módulo, con sus reglas en la base) y los tableros de Proyectos en un área. */
export async function sembrar(tx: ActionContext["tx"], areaId: string, razon: string) {
  const colecciones: Record<string, string> = {};
  for (const [clave, def] of Object.entries(definicion)) {
    const schema = { campos: def.campos, orden: Object.keys(def.campos) };
    colecciones[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: razon, ownerModule: "proyectos", moduleWritesOnly: def.soloModulo === true })).id;
  }
  const tableros: string[] = [];
  for (const t of tablerosProyectos(colecciones)) tableros.push((await createDashboard(tx, { areaId, name: t.nombre, definition: validateDashboard(t.definicion), reason: razon })).id);
  return { colecciones, tableros };
}

/** El resultado de leer un área y calcular hoy para quien llama. */
async function ahora(ctx: ActionContext, areaId: string, hoyPedido?: string) {
  return { datos: await leer(ctx.tx, areaId), hoy: hoyPedido ?? (await hoyDe(ctx.tx)) };
}

const proyectoDe = (datos: Datos, quien: string) => registroDe(datos.proyectos, quien, (d) => d.nombre, "un proyecto");

/**
 * Una tarea por su id o su nombre; con `proyecto`, entre las de ese proyecto (dos proyectos pueden tener una tarea con el mismo nombre).
 * Una que se repite deja una hecha y una abierta con el mismo nombre: entre las dos, la que tiene el estado `hecha` que se busca.
 */
function tareaDe(datos: Datos, quien: string, proyecto?: string, hecha = false) {
  const del = proyecto ? proyectoDe(datos, proyecto).id : null;
  const lista = datos.tareas.filter((t) => del === null || t.d.proyecto === del);
  try {
    return registroDe(lista, quien, (d) => d.tarea, "una tarea");
  } catch (e) {
    if (e instanceof DomainError && e.code === "invalido") {
      try {
        return registroDe(lista.filter((t) => t.d.hecha === hecha), quien, (d) => d.tarea, "una tarea");
      } catch {
        /* sigue siendo ambigua: vale el error de antes */
      }
    }
    throw e;
  }
}

/** Lo mismo con los hitos. */
function hitoDe(datos: Datos, quien: string, proyecto?: string) {
  const del = proyecto ? proyectoDe(datos, proyecto).id : null;
  return registroDe(datos.hitos.filter((h) => del === null || h.d.proyecto === del), quien, (d) => d.hito, "un hito");
}

/** ¿Sabe esta área repetir tareas? Un área hecha antes necesita «actualizar_proyectos». */
async function sabeRepetir(ctx: ActionContext, datos: Datos): Promise<boolean> {
  const { rows } = await ctx.tx.query("select schema from collections where id = $1", [datos.colecciones.tareas]);
  const c = (rows[0]?.schema as { campos?: Record<string, { oculto?: boolean }> } | undefined)?.campos?.repite;
  return !!c && !c.oculto;
}
const SIN_REPETIR = "esta área todavía no repite tareas: quien la administra corre «actualizar_proyectos» (solo suma campos)";
const SIN_FECHA = "una tarea que se repite necesita fecha: ponle «vence»";

const candado = (ctx: ActionContext, clave: string) => ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [clave]);

/** Con el candado del registro, lo que haya hecho otra persona ya se ve: se vuelve a leer y se devuelve el registro fresco. */
async function fresco<T>(ctx: ActionContext, areaId: string, registro: Reg<T>, de: (d: Datos) => Reg<T>[]): Promise<{ datos: Datos; reg: Reg<T> }> {
  await bloquear(ctx.tx, registro.id);
  const datos = await leer(ctx.tx, areaId);
  return { datos, reg: de(datos).find((r) => r.id === registro.id) ?? registro };
}

export const acciones: ActionDef[] = [
  defineAction({
    id: "proyectos.crear_proyectos",
    descripcion: "Crea un área de Proyectos en un espacio, con sus colecciones (proyectos, tareas, hitos, ideas, bitácora) y sus tableros. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Proyectos"), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Proyectos", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      return { area: nueva.id, ...(await sembrar(tx, nueva.id, e.motivo)) };
    },
  }),

  defineAction({
    id: "proyectos.resumen_proyectos",
    descripcion:
      "Lo que la página muestra, ya calculado: cada proyecto con su etapa, su avance real (tareas hechas e hitos cumplidos, contra el que se declara), lo atrasado, qué tarea detiene a cuáles, lo que sigue, la carga de la semana (tareas y horas estimadas) y los proyectos dormidos. Con «campos», solo esas partes.",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      campos: z.array(z.enum(["proyectos", "por_etapa", "atrasado", "bloqueos", "proximas", "semana", "dormidos", "pausados", "activos", "en_idea", "ideas", "tareas_abiertas", "registros"])).optional().describe("Solo estas partes: cuesta menos."),
      hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha."),
      dormido_dias: z.number().int().min(1).max(365).default(DORMIDO_DIAS).describe("Cuántos días sin actividad hacen dormido a un proyecto."),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area, e.hoy);
      const r = calcularResumen(datos, hoy, e.dormido_dias) as unknown as Record<string, unknown>;
      return e.campos ? Object.fromEntries([["hoy", r.hoy], ...e.campos.map((k) => [k, r[k]])]) : r;
    },
  }),

  defineAction({
    id: "proyectos.validar_proyectos",
    descripcion: "Revisa Proyectos y avisa de lo raro: una tarea que depende de algo que ya no está, lo atrasado, un proyecto lanzado con tareas abiertas, un avance declarado muy por encima del real, proyectos dormidos. No cambia nada.",
    permiso: "leer",
    entrada: z.strictObject({ area }),
    salida: z.object({ errores: z.array(z.object({ mensaje: z.string(), registro: id.optional() })), avisos: z.array(z.object({ mensaje: z.string(), registro: id.optional() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area);
      const errores: { mensaje: string; registro?: string }[] = [];
      const avisos: { mensaje: string; registro?: string }[] = [];
      const vivas = new Set(datos.tareas.map((t) => t.id));
      const proyectos = new Set(datos.proyectos.map((p) => p.id));
      for (const t of datos.tareas) {
        if (t.d.depende_de && !vivas.has(t.d.depende_de)) errores.push({ mensaje: `«${t.d.tarea}» depende de una tarea que ya no está`, registro: t.id });
        if (!t.d.proyecto || !proyectos.has(t.d.proyecto)) errores.push({ mensaje: `«${t.d.tarea}» no es de ningún proyecto vivo`, registro: t.id });
      }
      const r = calcularResumen(datos, hoy);
      for (const t of r.atrasado.tareas) avisos.push({ mensaje: `«${t.que}» (${t.proyecto}) va ${t.dias} ${t.dias === 1 ? "día" : "días"} atrasada`, registro: t.tarea });
      for (const h of r.atrasado.hitos) avisos.push({ mensaje: `el hito «${h.que}» (${h.proyecto}) se pasó hace ${h.dias} ${h.dias === 1 ? "día" : "días"}`, registro: h.hito });
      for (const p of r.proyectos) {
        if (p.etapa === "Lanzado" && p.tareas_abiertas > 0) avisos.push({ mensaje: `«${p.nombre}» está lanzado y aún tiene ${p.tareas_abiertas} tareas abiertas`, registro: p.proyecto });
        if (p.desfase !== null && p.desfase >= 20) avisos.push({ mensaje: `«${p.nombre}» dice ${p.avance_declarado} % y las tareas y los hitos dicen ${p.avance_real} %`, registro: p.proyecto });
        if (p.dormido) avisos.push({ mensaje: `«${p.nombre}» lleva ${p.dias_sin_actividad} días sin actividad`, registro: p.proyecto });
      }
      return { errores, avisos };
    },
  }),

  defineAction({
    id: "proyectos.ver_tablero_proyectos",
    descripcion: "Un tablero de Proyectos con lo que pinta cada bloque, calculado en el momento desde quien lo pide (incluye los bloques que leen el resumen).",
    permiso: "leer",
    entrada: z.strictObject({ tablero: id, hoy: fecha.optional() }),
    salida: z.object({ tablero: id, nombre: z.string(), version: z.number().int(), definicion: z.record(z.string(), z.unknown()), datos: z.record(z.string(), z.looseObject({ estado: z.string() })) }),
    area: async ({ tx }, e) => (await tx.query("select area_id from dashboards where id = $1", [e.tablero])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ tablero: e.tablero }),
    ejecutar: async ({ tx }, e) => (await verTablero(tx, e.tablero, e.hoy)) as never,
  }),

  // ---------- proyectos ----------

  defineAction({
    id: "proyectos.nuevo_proyecto",
    descripcion: "Crea un proyecto (por omisión en la etapa «Idea»). Si ya hay uno con ese nombre, no lo repite y lo dice.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      nombre: texto,
      etapa: z.enum(ETAPAS).default("Idea"),
      siguiente: z.string().trim().min(1).max(200).optional().describe("El siguiente paso, en una frase."),
      enlace: z.string().trim().max(2000).optional().describe("Una dirección https: el repositorio, el diseño."),
      objetivo: fecha.optional().describe("La fecha en que quieres tenerlo."),
      descripcion: descripcion.optional(),
      portada: portada.optional(),
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ proyecto: id, version: z.number().int(), repetido: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "App de recetas", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, `proyectos:nuevo:${e.area}:${normalizeConcept(e.nombre)}`);
      const { datos, hoy } = await ahora(ctx, e.area);
      const ya = datos.proyectos.find((p) => normalizeConcept(p.d.nombre) === normalizeConcept(e.nombre));
      if (ya) return { proyecto: ya.id, version: ya.version, repetido: true };
      const data: Record<string, unknown> = { nombre: e.nombre, etapa: e.etapa, etapa_desde: hoy, inicio: hoy };
      if (e.siguiente) data.siguiente = e.siguiente;
      if (e.enlace) data.enlace = e.enlace;
      if (e.objetivo) data.objetivo = e.objetivo;
      if (e.descripcion) data.descripcion = e.descripcion;
      if (e.portada) data.portada = e.portada;
      const hecho = await alta(ctx.tx, datos, "proyectos", data, e.motivo, { huella: e.huella });
      return { proyecto: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated };
    },
  }),

  defineAction({
    id: "proyectos.actualizar_proyectos",
    descripcion: "Pone al día un área de Proyectos hecha con una versión anterior: añade los campos que faltan (a «proyectos»: descripción, portada, fijado; a «tareas»: se repite) y crea las colecciones que falten. Solo suma: no borra ni cambia datos ni tableros. Solo quien administra el área; repetirla no hace nada.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area, motivo, automatico }),
    salida: z.object({ creadas: z.array(z.string()), campos_anadidos: z.record(z.string(), z.array(z.string())) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query("select id, key, version, schema from collections where area_id = $1 and owner_module = $2 and not archived", [e.area, base.id]);
      if (rows.length === 0) throw new DomainError("invalido", "esa área no es de Proyectos");
      const creadas: string[] = [];
      const campos_anadidos: Record<string, string[]> = {};
      for (const [clave, def] of Object.entries(definicion)) {
        const hay = rows.find((r) => r.key === clave);
        if (!hay) {
          await createCollection(tx, { areaId: e.area, key: clave, name: def.nombre, schema: { campos: def.campos, orden: Object.keys(def.campos) }, reason: e.motivo, ownerModule: base.id, moduleWritesOnly: def.soloModulo === true });
          creadas.push(clave);
          continue;
        }
        const actuales = (hay.schema as { campos: Record<string, unknown>; orden?: string[] }).campos;
        const faltan = Object.keys(def.campos).filter((k) => !(k in actuales));
        if (faltan.length === 0) continue;
        const orden = (hay.schema as { orden?: string[] }).orden ?? Object.keys(actuales);
        const schema = { campos: { ...actuales, ...Object.fromEntries(faltan.map((k) => [k, def.campos[k]])) }, orden: [...orden, ...faltan] };
        await updateCollection(tx, { collectionId: hay.id, version: hay.version, reason: e.motivo, schema: schema as never });
        campos_anadidos[clave] = faltan;
      }
      return { creadas, campos_anadidos };
    },
  }),

  defineAction({
    id: "proyectos.cambiar_proyecto",
    descripcion: `Cambia un proyecto: su nombre, su descripción, su portada (la dirección https de la imagen), el enlace (repositorio o sitio), el siguiente paso o si está fijado (hasta ${MAX_FIJADOS}: lo fijado sale primero); con null quitas lo que no necesita. La etapa se cambia con «mover_etapa».`,
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      proyecto: proyectoRef,
      nombre: texto.optional(),
      descripcion: descripcion.nullable().optional(),
      portada: portada.nullable().optional(),
      enlace: z.string().trim().max(2000).nullable().optional(),
      siguiente: z.string().trim().min(1).max(200).nullable().optional(),
      favorito: z.boolean().optional().describe("true lo fija entre los primeros; false lo suelta."),
      version,
      motivo,
      prueba,
    }),
    salida: z.object({ proyecto: id, version: z.number().int(), cambios: z.array(z.string()), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, proyecto: "App de recetas", descripcion: "Recetas con lo que hay en la despensa", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const primero = proyectoDe(await leer(ctx.tx, e.area), e.proyecto);
      const { datos, reg } = await fresco(ctx, e.area, primero, (d) => d.proyectos);
      const patch: Record<string, unknown> = {};
      for (const k of ["nombre", "descripcion", "portada", "enlace", "siguiente"] as const) if (e[k] !== undefined) patch[k] = e[k];
      if (e.favorito !== undefined) {
        if (e.favorito && !reg.d.favorito && datos.proyectos.filter((p) => p.d.favorito).length >= MAX_FIJADOS) throw new DomainError("invalido", `ya hay ${MAX_FIJADOS} proyectos fijados: suelta uno para fijar otro`);
        patch.favorito = e.favorito;
      }
      if (!Object.keys(patch).length) throw new DomainError("invalido", "no cambias nada: manda al menos uno de nombre, descripcion, portada, enlace, siguiente o favorito");
      const hecho = await cambia(ctx.tx, datos, "proyectos", reg.id, e.version ?? reg.version, patch, e.motivo);
      return { proyecto: reg.id, version: hecho.record.version, cambios: Object.keys(patch) };
    },
  }),

  defineAction({
    id: "proyectos.ficha_proyecto",
    descripcion: "Lo de un proyecto en detalle: sus tareas abiertas (y las últimas hechas), sus hitos y lo último de su bitácora.",
    permiso: "leer",
    entrada: z.strictObject({ area, proyecto: proyectoRef }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, proyecto: "App de recetas" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const p = proyectoDe(datos, e.proyecto);
      const suyas = datos.tareas.filter((t) => t.d.proyecto === p.id);
      const porId = new Map(datos.tareas.map((x) => [x.id, x.d]));
      const tarea = (t: (typeof suyas)[number]) => ({ tarea: t.id, version: t.version, que: t.d.tarea, vence: t.d.vence, prioridad: t.d.prioridad, repite: t.d.repite, hecha: t.d.hecha, hecha_el: t.d.hecha_el, bloqueada: bloqueadaPor(t.d, porId) !== null });
      return {
        proyecto: p.id,
        con_repite: await sabeRepetir(ctx, datos),
        tareas: [...suyas.filter((t) => !t.d.hecha).sort((a, b) => (a.d.vence ?? "9").localeCompare(b.d.vence ?? "9")).slice(0, 50).map(tarea), ...suyas.filter((t) => t.d.hecha).sort((a, b) => (b.d.hecha_el ?? "").localeCompare(a.d.hecha_el ?? "")).slice(0, 5).map(tarea)],
        hitos: datos.hitos.filter((h) => h.d.proyecto === p.id).sort((a, b) => a.d.fecha.localeCompare(b.d.fecha)).slice(0, 30).map((h) => ({ hito: h.id, version: h.version, que: h.d.hito, fecha: h.d.fecha, cumplido: h.d.cumplido })),
        bitacora: datos.bitacora.filter((b) => b.d.proyecto === p.id).sort((a, b) => b.d.fecha.localeCompare(a.d.fecha)).slice(0, 8).map((b) => ({ fecha: b.d.fecha, entrada: b.d.entrada, horas: b.d.horas })),
      };
    },
  }),

  defineAction({
    id: "proyectos.mover_etapa",
    descripcion: "Pasa un proyecto a otra etapa (Idea, Diseño, Construcción, Pruebas, Lanzado, En pausa) y anota desde cuándo está en ella. Si ya estaba ahí, no escribe nada.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, proyecto: proyectoRef, etapa: z.enum(ETAPAS), version, motivo, prueba }),
    salida: z.object({ proyecto: id, version: z.number().int(), nombre: z.string(), etapa: z.string(), antes: z.string(), ya_estaba: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, proyecto: "App de recetas", etapa: "Pruebas" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const primero = proyectoDe(await leer(ctx.tx, e.area), e.proyecto);
      const { datos, reg } = await fresco(ctx, e.area, primero, (d) => d.proyectos);
      const dice = { proyecto: reg.id, nombre: reg.d.nombre, antes: reg.d.etapa };
      if (reg.d.etapa === e.etapa) return { ...dice, version: reg.version, etapa: e.etapa, ya_estaba: true };
      const hecho = await cambia(ctx.tx, datos, "proyectos", reg.id, e.version ?? reg.version, { etapa: e.etapa, etapa_desde: await hoyDe(ctx.tx) }, e.motivo);
      return { ...dice, version: hecho.record.version, etapa: e.etapa, ya_estaba: false };
    },
  }),

  defineAction({
    id: "proyectos.archivar_proyecto",
    descripcion: "Archiva un proyecto con todo lo suyo (tareas, hitos y bitácora) en una sola operación, con un «lote» que «deshacer_carga» devuelve entero. Nada se borra.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, proyecto: proyectoRef, motivo, prueba }),
    salida: z.object({ proyecto: id, lote: id, archivados: z.object({ tareas: z.number().int(), hitos: z.number().int(), bitacora: z.number().int() }), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, proyecto: "App de recetas", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const primero = proyectoDe(await leer(ctx.tx, e.area), e.proyecto);
      const { datos, reg } = await fresco(ctx, e.area, primero, (d) => d.proyectos);
      const lote = randomUUID();
      const suyos = <T extends { proyecto: string | null }>(lista: Reg<T>[]) => lista.filter((r) => r.d.proyecto === reg.id);
      const tareas = suyos(datos.tareas);
      const hitos = suyos(datos.hitos);
      const notas = suyos(datos.bitacora);
      // primero las tareas que esperan a otras: al deshacer el lote (del más nuevo al más viejo) vuelve antes aquello de lo que dependen
      const hondura = (t: (typeof tareas)[number], vistas = new Set<string>()): number => {
        const arriba = t.d.depende_de && !vistas.has(t.d.depende_de) ? tareas.find((x) => x.id === t.d.depende_de) : undefined;
        return arriba ? 1 + hondura(arriba, new Set([...vistas, t.id])) : 0;
      };
      const enOrden = [...tareas].sort((a, b) => hondura(b) - hondura(a));
      for (const [clave, lista] of [["tareas", enOrden], ["hitos", hitos], ["bitacora", notas]] as const) for (const r of lista) await archiva(ctx.tx, datos, clave, r.id, r.version, e.motivo, lote);
      await archiva(ctx.tx, datos, "proyectos", reg.id, reg.version, e.motivo, lote);
      return { proyecto: reg.id, lote, archivados: { tareas: tareas.length, hitos: hitos.length, bitacora: notas.length } };
    },
  }),

  // ---------- tareas ----------

  defineAction({
    id: "proyectos.anadir_tarea_proyecto",
    descripcion: "Añade una tarea a un proyecto, con fecha, prioridad, horas estimadas, si se repite (cada semana, dos semanas, mes o año; requiere fecha) y, si la hay, la tarea de la que depende (otra del mismo proyecto). Si ya hay una abierta con ese nombre en el proyecto, no la repite y lo dice.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      proyecto: proyectoRef,
      tarea: texto,
      vence: fecha.optional(),
      prioridad: z.enum(PRIORIDADES).optional(),
      horas: z.number().min(0).max(200).optional().describe("Horas estimadas."),
      depende_de: tareaRef.optional().describe("La tarea que debe estar hecha antes (del mismo proyecto)."),
      repite: z.enum(REPETICIONES).optional().describe("Cada cuánto se repite; al hacerla se crea la siguiente. Requiere «vence»."),
      huella,
      lote: id.optional().describe("Junta esta alta con otras para deshacerlas juntas con «deshacer_carga»."),
      motivo,
      prueba,
    }),
    salida: z.object({ tarea: id, version: z.number().int(), repetido: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, proyecto: "App de recetas", tarea: "Conectar la búsqueda", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos0 = await leer(ctx.tx, e.area);
      const p = proyectoDe(datos0, e.proyecto);
      await candado(ctx, `proyectos:tarea:${p.id}:${normalizeConcept(e.tarea)}`);
      const datos = await leer(ctx.tx, e.area);
      const ya = datos.tareas.find((t) => t.d.proyecto === p.id && !t.d.hecha && normalizeConcept(t.d.tarea) === normalizeConcept(e.tarea));
      if (ya) return { tarea: ya.id, version: ya.version, repetido: true };
      if (e.repite && !e.vence) throw new DomainError("invalido", SIN_FECHA);
      if (e.repite && !(await sabeRepetir(ctx, datos))) throw new DomainError("invalido", SIN_REPETIR);
      const data: Record<string, unknown> = { tarea: e.tarea, proyecto: p.id, hecha: false };
      if (e.vence) data.vence = e.vence;
      if (e.prioridad) data.prioridad = e.prioridad;
      if (e.horas !== undefined) data.horas = e.horas;
      if (e.repite) data.repite = e.repite;
      if (e.depende_de) data.depende_de = tareaDe(datos, e.depende_de, p.id).id;
      const hecho = await alta(ctx.tx, datos, "tareas", data, e.motivo, { huella: e.huella, lote: e.lote });
      return { tarea: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated };
    },
  }),

  defineAction({
    id: "proyectos.cambiar_tarea",
    descripcion: "Cambia una tarea: su nombre, su fecha, su prioridad, su estado (Por hacer, En curso), sus horas estimadas, si se repite o de qué depende; con null quitas la fecha, la prioridad, el estado, las horas, la repetición o la dependencia. Una tarea que se repite no puede quedarse sin fecha. La base no deja una dependencia que dé la vuelta (A espera a B y B a A) ni de otro proyecto.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      tarea: tareaRef,
      proyecto: proyectoRef.optional().describe("Si dos proyectos tienen una tarea con ese nombre."),
      nombre: texto.optional(),
      vence: fecha.nullable().optional(),
      prioridad: z.enum(PRIORIDADES).nullable().optional(),
      estado: z.enum(ESTADOS_DE_TAREA).nullable().optional(),
      horas: z.number().min(0).max(200).nullable().optional(),
      repite: z.enum(REPETICIONES).nullable().optional().describe("Cada cuánto se repite; null la deja de repetir. Requiere «vence»."),
      depende_de: tareaRef.nullable().optional(),
      version,
      motivo,
      prueba,
    }),
    salida: z.object({ tarea: id, version: z.number().int(), cambios: z.array(z.string()), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tarea: "Conectar la búsqueda", prioridad: "Alta" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const primera = tareaDe(await leer(ctx.tx, e.area), e.tarea, e.proyecto);
      const { datos, reg } = await fresco(ctx, e.area, primera, (d) => d.tareas);
      const patch: Record<string, unknown> = {};
      if (e.nombre !== undefined) patch.tarea = e.nombre;
      if (e.vence !== undefined) patch.vence = e.vence;
      if (e.prioridad !== undefined) patch.prioridad = e.prioridad;
      if (e.estado !== undefined) patch.estado = e.estado;
      if (e.horas !== undefined) patch.horas = e.horas;
      if (e.repite !== undefined) {
        if (!(await sabeRepetir(ctx, datos))) throw new DomainError("invalido", SIN_REPETIR);
        patch.repite = e.repite;
      }
      const quedaRepite = e.repite === undefined ? reg.d.repite : e.repite;
      if (quedaRepite && (e.vence === undefined ? reg.d.vence : e.vence) === null) throw new DomainError("invalido", SIN_FECHA);
      if (e.depende_de !== undefined) patch.depende_de = e.depende_de === null ? null : tareaDe(datos, e.depende_de, reg.d.proyecto ?? undefined).id;
      if (!Object.keys(patch).length) throw new DomainError("invalido", "no cambias nada: manda al menos uno de nombre, vence, prioridad, estado, horas, repite o depende_de");
      const hecho = await cambia(ctx.tx, datos, "tareas", reg.id, e.version ?? reg.version, patch, e.motivo);
      return { tarea: reg.id, version: hecho.record.version, cambios: Object.keys(patch) };
    },
  }),

  defineAction({
    id: "proyectos.hacer_tarea",
    descripcion: "Marca una tarea como hecha (con su fecha) o, con «hecha: false», la reabre. Responde cuánto avanzó el proyecto, cuántas tareas le quedan abiertas y qué tareas quedaron libres. Si la tarea se repite, al hacerla crea en la misma operación la siguiente (mismo proyecto, prioridad, horas y repetición, sin dependencia) con la primera fecha de su serie posterior al día en que se hizo, y responde esa fecha en «siguiente»; no la repite si ya hay una abierta igual. Al reabrirla, quita esa siguiente si nadie la tocó. El «lote» que responde, con «deshacer_carga», regresa todo. Si ya estaba así, no escribe nada.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      tarea: tareaRef,
      proyecto: proyectoRef.optional().describe("Si dos proyectos tienen una tarea con ese nombre."),
      hecha: z.boolean().default(true),
      fecha: fecha.optional().describe("El día en que se hizo; por omisión, hoy."),
      version,
      motivo,
      prueba,
    }),
    salida: z.object({
      tarea: id,
      version: z.number().int(),
      nombre: z.string(),
      ya_estaba: z.boolean().describe("true si ya estaba así y no se escribió nada."),
      hecha: z.boolean(),
      avance_real: z.number().nullable().describe("El avance real del proyecto (tareas e hitos), de 0 a 100."),
      abiertas_en_proyecto: z.number().int(),
      desbloquea: z.array(z.string()).describe("Tareas abiertas que esperaban a esta y ya pueden seguir."),
      esperaba_a: z.string().nullable().describe("Si la marcaste hecha sin que estuviera hecha aquello de lo que depende, su nombre."),
      siguiente: z.string().nullable().describe("La fecha de la siguiente tarea, si se repite."),
      lote: id.nullable().describe("Con él, «deshacer_carga» regresa lo que esta llamada escribió (la tarea y su siguiente)."),
      ...salidaPrueba,
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tarea: "Conectar la búsqueda", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const primera = tareaDe(await leer(ctx.tx, e.area), e.tarea, e.proyecto, !e.hecha);
      const { datos, reg } = await fresco(ctx, e.area, primera, (d) => d.tareas);
      const porId = new Map(datos.tareas.map((t) => [t.id, t.d]));
      const esperaba = e.hecha ? bloqueadaPor(reg.d, porId) : null;
      let v = reg.version;
      const yaEstaba = reg.d.hecha === e.hecha;
      const lote = randomUUID();
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      let siguiente: string | null = null;
      let nueva = false;
      if (!yaEstaba) {
        const patch = e.hecha ? { hecha: true, hecha_el: dia, estado: null } : { hecha: false, hecha_el: null };
        v = (await cambia(ctx.tx, datos, "tareas", reg.id, e.version ?? reg.version, patch, e.motivo, lote)).record.version;
        const sig = reg.d.repite && reg.d.vence ? siguienteRepeticion(reg.d.vence, reg.d.repite, e.hecha ? dia : (reg.d.hecha_el ?? dia), reg.d.repite_dia) : null;
        if (sig) {
          const igual = datos.tareas.find((t) => t.id !== reg.id && !t.d.hecha && t.d.proyecto === reg.d.proyecto && t.d.vence === sig.vence && normalizeConcept(t.d.tarea) === normalizeConcept(reg.d.tarea));
          if (e.hecha) {
            siguiente = sig.vence;
            if (!igual) {
              const data: Record<string, unknown> = { tarea: reg.d.tarea, proyecto: reg.d.proyecto, hecha: false, vence: sig.vence, repite: reg.d.repite };
              if (reg.d.prioridad) data.prioridad = reg.d.prioridad;
              if (reg.d.horas !== null) data.horas = reg.d.horas;
              if (sig.dia !== Number(sig.vence.slice(8, 10))) data.repite_dia = sig.dia;
              await alta(ctx.tx, datos, "tareas", data, e.motivo, { lote });
              nueva = true;
            }
          } else if (igual) {
            // al reabrir, la siguiente que esta misma tarea creó sobraría: queda archivada (con el lote, vuelve)
            await archiva(ctx.tx, datos, "tareas", igual.id, igual.version, e.motivo, lote);
          }
        }
      }
      const suyas = datos.tareas.filter((t) => t.d.proyecto === reg.d.proyecto).map((t) => (t.id === reg.id ? { ...t.d, hecha: e.hecha } : t.d));
      if (nueva) suyas.push({ ...reg.d, hecha: false });
      const hitos = datos.hitos.filter((h) => h.d.proyecto === reg.d.proyecto).map((h) => h.d);
      const quedaron = e.hecha ? datos.tareas.filter((t) => !t.d.hecha && t.d.depende_de === reg.id).map((t) => t.d.tarea) : [];
      return { tarea: reg.id, version: v, nombre: reg.d.tarea, ya_estaba: yaEstaba, hecha: e.hecha, avance_real: avanceReal(suyas, hitos).real, abiertas_en_proyecto: suyas.filter((t) => !t.hecha).length, desbloquea: quedaron, esperaba_a: esperaba?.tarea ?? null, siguiente, lote: yaEstaba ? null : lote };
    },
  }),

  // ---------- hitos ----------

  defineAction({
    id: "proyectos.anadir_hito",
    descripcion: "Añade un hito (una fecha clave) a un proyecto. Si ya hay uno con ese nombre en el proyecto, no lo repite y lo dice.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, proyecto: proyectoRef, hito: texto, fecha: fecha.describe("Cuándo debe cumplirse. AAAA-MM-DD."), huella, motivo, prueba }),
    salida: z.object({ hito: id, version: z.number().int(), repetido: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, proyecto: "App de recetas", hito: "Primera versión", fecha: "2027-01-31", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const p = proyectoDe(await leer(ctx.tx, e.area), e.proyecto);
      await candado(ctx, `proyectos:hito:${p.id}:${normalizeConcept(e.hito)}`);
      const datos = await leer(ctx.tx, e.area);
      const ya = datos.hitos.find((h) => h.d.proyecto === p.id && normalizeConcept(h.d.hito) === normalizeConcept(e.hito));
      if (ya) return { hito: ya.id, version: ya.version, repetido: true };
      const hecho = await alta(ctx.tx, datos, "hitos", { hito: e.hito, proyecto: p.id, fecha: e.fecha, cumplido: false }, e.motivo, { huella: e.huella });
      return { hito: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated };
    },
  }),

  defineAction({
    id: "proyectos.cumplir_hito",
    descripcion: "Marca un hito como cumplido (con su fecha) o, con «cumplido: false», lo reabre. Si ya estaba así, no escribe nada.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, hito: texto.describe("El hito: su nombre o su id."), proyecto: proyectoRef.optional().describe("Si dos proyectos tienen un hito con ese nombre."), cumplido: z.boolean().default(true), fecha: fecha.optional(), version, motivo, prueba }),
    salida: z.object({ hito: id, version: z.number().int(), nombre: z.string(), ya_estaba: z.boolean(), cumplido: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, hito: "Primera versión", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const primero = hitoDe(await leer(ctx.tx, e.area), e.hito, e.proyecto);
      const { datos, reg } = await fresco(ctx, e.area, primero, (d) => d.hitos);
      if (reg.d.cumplido === e.cumplido) return { hito: reg.id, version: reg.version, nombre: reg.d.hito, ya_estaba: true, cumplido: e.cumplido };
      const patch = e.cumplido ? { cumplido: true, cumplido_el: e.fecha ?? (await hoyDe(ctx.tx)) } : { cumplido: false, cumplido_el: null };
      const hecho = await cambia(ctx.tx, datos, "hitos", reg.id, e.version ?? reg.version, patch, e.motivo);
      return { hito: reg.id, version: hecho.record.version, nombre: reg.d.hito, ya_estaba: false, cumplido: e.cumplido };
    },
  }),

  // ---------- bitácora e ideas ----------

  defineAction({
    id: "proyectos.anotar",
    descripcion: "Anota en la bitácora lo que hiciste o aprendiste, con las horas y, si quieres, el proyecto. Cuenta como actividad del proyecto (un proyecto con anotaciones recientes no está dormido). Con «huella» repetir la llamada no duplica la anotación.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      entrada: z.string().trim().min(1).max(2000).describe("Qué hiciste o aprendiste."),
      proyecto: proyectoRef.optional(),
      horas: z.number().min(0).max(24).optional(),
      fecha: fecha.optional().describe("El día de lo que anotas; por omisión, hoy. No puede ser futuro."),
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ anotacion: id, version: z.number().int(), repetido: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, entrada: "Probé la búsqueda con datos reales", horas: 2, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area);
      const data: Record<string, unknown> = { fecha: e.fecha ?? hoy, entrada: e.entrada };
      if (e.proyecto) data.proyecto = proyectoDe(datos, e.proyecto).id;
      if (e.horas !== undefined) data.horas = e.horas;
      const hecho = await alta(ctx.tx, datos, "bitacora", data, e.motivo, { huella: e.huella });
      return { anotacion: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated };
    },
  }),

  defineAction({
    id: "proyectos.guardar_idea",
    descripcion: "Guarda una idea que aún no es un proyecto, con qué tanto te interesa. Si ya está guardada, no la repite y lo dice.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, idea: texto, detalle: z.string().trim().min(1).max(2000).optional(), interes: z.enum(INTERESES).optional(), huella, motivo, prueba }),
    salida: z.object({ idea: id, version: z.number().int(), repetido: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, idea: "Un recetario compartido", interes: "Mucho" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, `proyectos:idea:${e.area}:${normalizeConcept(e.idea)}`);
      const datos = await leer(ctx.tx, e.area);
      const ya = datos.ideas.find((i) => normalizeConcept(i.d.idea) === normalizeConcept(e.idea));
      if (ya) return { idea: ya.id, version: ya.version, repetido: true };
      const data: Record<string, unknown> = { idea: e.idea };
      if (e.detalle) data.detalle = e.detalle;
      if (e.interes) data.interes = e.interes;
      const hecho = await alta(ctx.tx, datos, "ideas", data, e.motivo, { huella: e.huella });
      return { idea: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated };
    },
  }),

  ...accionesDeConversion,
];
