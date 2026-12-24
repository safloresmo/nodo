import { randomUUID } from "node:crypto";
import { type Summaries, bloquesDelPedido, coleccionesDelTablero, validateDashboard, mismoTablero, comprobarRespuesta, computeBlock, pedidoDeCalendario, presupuestoDeLectura, type Source, ventanaDelPedido } from "@nodo/blocks";
import { DomainError, type Schema, centsToPesos, pesosToCents } from "@nodo/core";
import { applyChange, cargarTableros, createArea, createCollection, createDashboard, ponerAlDiaUnTablero, updateCollection, updateDashboard } from "@nodo/db";
import { type ActionContext, type ActionDef, CON_FINANZAS, automatico, camposDeDinero, defineAction, seedModule } from "@nodo/plugin-sdk";
import { z } from "zod";
import { alimentacion, cumplimientoDeHabitos, progresoDeEjercicio, sumarDias, tendenciaDelPeso, volumenDe } from "./calculos.ts";
import { alta, area, aInstante, cambio, delArea, fecha, habitoDe, hora, huella, id, instante, motivo, zonaDe } from "./comun.ts";
import { colecciones as definicionDeColecciones, GRUPOS, MOMENTOS, ORIGENES, ORIGENES_DE_SERVICIO, TIPOS_DE_ENTRENO, TIPOS_DE_GASTO, TIPOS_DE_SERIE } from "./esquema.ts";
import { resumenParaCita } from "./cita.ts";
import { coleccionesDe, entrenosCompletos, hoyDe, leer } from "./leer.ts";
import { accionesDeAnimo, animoParaCita } from "./animo.ts";
import { accionesDeBotiquin } from "./botiquin.ts";
import { accionesDeMedicinas, leerMedicinas, medicinasParaCita } from "./medicinas.ts";
import { accionesDeMeta } from "./meta-acciones.ts";
import { calcularResumen, paraAgentes, paraBloques } from "./resumen.ts";
import { tablerosDeSalud } from "./tableros.ts";
import { trasladarDeArea } from "./traer-area.ts";
import { validarSalud } from "./validar.ts";

// Las acciones de Salud. Cada una escribe por la puerta de siempre (applyChange): motivo, versión, huella y libro, en una
// sola transacción y con un lote que `deshacer_carga` revierte entero. Las reglas que no pueden fallar (rangos, un pesaje por
// instante, calorías contra macros, ejercicios sin entrenamiento) las impone la base; aquí se arma la operación y se explica el error.
// Nada de esto da consejos médicos.

export const base = { id: "salud", version: 1, colecciones: definicionDeColecciones, tableros: tablerosDeSalud };

const texto = (max: number, que: string) => z.string().trim().min(1).max(max).describe(que);
const origen = z.enum(ORIGENES).default("manual").describe("De dónde viene el dato. Lo que trae un servicio (withings, apple_salud, hevy, fatsecret) lleva huella.");
const kg = (que: string) => z.number().min(0).max(1000).describe(que);

function exigirHuellaDeServicio(origenDe: string, h: string | undefined): void {
  if ((ORIGENES_DE_SERVICIO as readonly string[]).includes(origenDe) && !h) throw new DomainError("invalido", `un dato que viene de «${origenDe}» lleva «huella» (por ejemplo ${origenDe}|<id o fecha>): así traerlo otra vez no lo duplica`);
}

const serie = z.strictObject({
  tipo: z.enum(TIPOS_DE_SERIE).default("normal").describe("«calentamiento» no cuenta para el volumen ni las marcas."),
  peso_kg: kg("Kilos de la serie; 0 en una serie con peso corporal.").optional(),
  repeticiones: z.number().int().min(0).max(1000).optional(),
  rpe: z.number().min(1).max(10).multipleOf(0.5).optional().describe("Esfuerzo percibido, de 1 a 10 en pasos de medio punto."),
  duracion_seg: z.number().int().min(0).max(86400).optional(),
  distancia_m: z.number().min(0).max(1_000_000).optional(),
});
const ejercicio = z.strictObject({
  nombre: texto(120, "El ejercicio: «Sentadilla»."),
  plantilla: z.string().trim().min(1).max(64).optional().describe("Su id en el servicio (Hevy), si lo tiene: une el mismo ejercicio con nombres distintos."),
  grupo: z.enum(GRUPOS).optional().describe("Sin él, el grupo muscular se deduce del nombre."),
  nota: texto(500, "Una nota.").optional(),
  series: z.array(serie).min(1).max(60),
});

const comida = z.strictObject({
  fecha: fecha.optional(),
  momento: z.enum(MOMENTOS).optional().describe("«Día» es el total del día que trae un servicio: manda sobre las comidas sueltas de ese día."),
  descripcion: texto(300, "Qué se comió.").optional(),
  calorias: z.number().min(0).max(20000).optional().describe("kcal."),
  proteina: z.number().min(0).max(2000).optional().describe("Gramos."),
  carbohidratos: z.number().min(0).max(2000).optional().describe("Gramos."),
  grasa: z.number().min(0).max(2000).optional().describe("Gramos."),
  parcial: z.boolean().optional().describe("El día aún no termina: no entra a los promedios."),
  origen,
  huella,
});

const ver = z.enum(["peso", "entrenamiento", "habitos", "alimentacion", "reloj", "agenda", "metas"]);

/** El peso en pantalla tras escribir: la tendencia ya con el pesaje nuevo. */
async function pesoAhora(ctx: ActionContext, areaId: string, hoy: string) {
  const datos = await leer(ctx.tx, areaId, hoy, ["pesajes"]);
  const t = tendenciaDelPeso(datos.pesajes.map((p) => ({ fecha: p.d.fecha, kilos: p.d.kilos, medido_en: p.d.medido_en })), hoy);
  return { estado: t.estado, tendencia_kg: t.tendencia_kg, cambio_semanal_kg: t.cambio_semanal_kg, nota: t.nota };
}

const MEDIDAS = {
  pasos: z.number().int().min(0).max(200000).optional(),
  sueno_min: z.number().int().min(0).max(1440).optional(),
  pulso_reposo: z.number().min(25).max(220).optional(),
  hrv: z.number().min(1).max(500).optional(),
  energia_activa: z.number().min(0).max(20000).optional(),
  vo2max: z.number().min(10).max(90).optional(),
};

/** Un renglón por día y origen: repetir el día lo corrige. Lo comparten «registrar_metricas» y el atajo de Apple Salud. */
async function guardarMetricas(ctx: ActionContext, e: { area: string; fecha?: string; origen: string; motivo: string; [k: string]: unknown }) {
  const hoy = await hoyDe(ctx.tx);
  const dia = e.fecha ?? hoy;
  const datos = await leer(ctx.tx, e.area, hoy, ["metricas"]);
  const { area: _a, fecha: _f, motivo: _m, prueba: _p, confirmacion: _c, origen: o, ...medidas } = e;
  const hay = datos.metricas.find((m) => m.d.fecha === dia && (m.d.origen ?? "manual") === o);
  if (hay) {
    const patch = Object.fromEntries(Object.entries(medidas).filter(([, v]) => v !== undefined));
    const r = await cambio(ctx.tx, datos, "metricas", hay, patch, e.motivo);
    return { fecha: dia, registro: r.recordId, version: r.record.version, actualizado: true };
  }
  const r = await alta(ctx.tx, datos, "metricas", { ...medidas, fecha: dia, origen: o }, e.motivo, { huella: (ORIGENES_DE_SERVICIO as readonly string[]).includes(o) ? `metricas|${dia}|${o}` : undefined });
  return { fecha: dia, registro: r.recordId, version: r.record.version, actualizado: false };
}

/** Lo que manda la app Atajos: un número o un texto («8,123», «7.5», «»). Vacío, ilegible o en cero: no se manda. */
export function numeroDeAtajo(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : undefined;
  if (typeof v !== "string") return undefined;
  const t = v.trim().replace(/\s/g, "");
  // «8,123» son miles; «7,5» es un decimal con coma
  const n = Number(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replaceAll(",", "") : t.replace(",", "."));
  return t !== "" && Number.isFinite(n) && n > 0 ? n : undefined;
}

const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const horasYMin = (min: number) => (min < 60 ? `${min} min` : min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 60)} h`);

/** El área de Salud de la persona: la que manda el atajo o, sin ella, la única que tiene. */
async function areaDeSalud(ctx: ActionContext, dada: string | undefined): Promise<string> {
  if (dada) return dada;
  const { rows } = await ctx.tx.query("select a.id from areas a where a.module = 'salud' and not a.archived and app.can(a.id, 'write') limit 2");
  if (rows.length === 0) throw new DomainError("no_existe", "no hay un área de Salud donde esta llave pueda escribir");
  if (rows.length > 1) throw new DomainError("invalido", "hay más de un área de Salud: manda «area» en el atajo");
  return rows[0].id as string;
}

const medidaDeAtajo = z.union([z.number(), z.string(), z.null()]).optional();

export const acciones: ActionDef[] = [
  defineAction({
    id: "salud.crear_salud",
    descripcion: "Crea un área de Salud en un espacio, con sus colecciones (peso y medidas, entrenamientos con ejercicios y series, alimentación, hábitos, agenda, metas) y sus cinco tableros. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Salud"), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Salud", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      const sembrado = await seedModule(tx, base, nueva.id, e.motivo);
      return { area: nueva.id, colecciones: sembrado.colecciones, tableros: sembrado.tableros };
    },
  }),

  defineAction({
    id: "salud.actualizar_salud",
    descripcion: "Pone al día un área de Salud con la del módulo: añade a las colecciones los campos que faltan (los de «Tu meta de comida», en las metas), y en los tableros reemplaza los que nadie editó, deja el suyo en los editados y añade el nuevo aparte como «(nuevo)», y crea los que faltan. No toca datos; repetirla no cambia nada.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area, motivo, automatico }),
    salida: z.object({ tableros_cambiados: z.array(z.string()).describe("Los tableros que se reemplazaron o se añadieron."), campos_anadidos: z.record(z.string(), z.array(z.string())).describe("Los campos nuevos que se añadieron a cada colección."), colecciones_creadas: z.array(z.string()).describe("Las colecciones nuevas del módulo que faltaban (Medicinas y sus tomas).") }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const cols = (await tx.query("select key, id, version, schema from collections where area_id = $1 and owner_module = $2 and not archived", [e.area, base.id])).rows;
      if (cols.length === 0) throw new DomainError("invalido", "esa área no es de Salud");
      const campos_anadidos: Record<string, string[]> = {};
      // las colecciones que el módulo añadió después (Medicinas, Botiquín) se crean si faltan, en el orden de su definición: «tomas» y «botiquin» apuntan a «medicinas»
      const creadas: string[] = [];
      for (const clave of ["gastos_de_salud", "medicinas", "tomas", "botiquin"]) {
        if (cols.some((c) => c.key === clave)) continue;
        const def = definicionDeColecciones[clave]!;
        const nueva = await createCollection(tx, { areaId: e.area, key: clave, name: def.nombre, schema: { campos: def.campos, orden: Object.keys(def.campos) }, reason: e.motivo, ownerModule: base.id, moduleWritesOnly: def.soloModulo === true });
        cols.push({ key: clave, id: nueva.id, version: nueva.snapshot.version, schema: { campos: def.campos } });
        creadas.push(clave);
      }
      for (const c of cols) {
        const def = definicionDeColecciones[c.key as string];
        if (!def) continue;
        const actuales = (c.schema as Schema).campos;
        const faltan = Object.keys(def.campos).filter((k) => !(k in actuales));
        if (faltan.length === 0) continue;
        const schema = { campos: { ...actuales, ...Object.fromEntries(faltan.map((k) => [k, def.campos[k]])) }, orden: [...((c.schema as Schema).orden ?? Object.keys(actuales)), ...faltan] };
        await updateCollection(tx, { collectionId: c.id, version: c.version, reason: e.motivo, schema: schema as never });
        campos_anadidos[c.key as string] = faltan;
      }
      const tableros = await cargarTableros(tx, e.area, e.automatico);
      const cambiados: string[] = [];
      for (const t of base.tableros(Object.fromEntries(cols.map((c) => [c.key as string, c.id as string])))) {
        // la guardada ya pasó por el validador: se compara con la nueva después de pasarla también
        const definicion = validateDashboard(t.definicion);
        const r = await ponerAlDiaUnTablero(tx, tableros, { areaId: e.area, nombre: t.nombre, definicion, motivo: e.motivo, automatico: e.automatico, igual: (g) => mismoTablero(g, definicion) });
        if (r === "creado" || r === "reemplazado") cambiados.push(t.nombre);
        else if (r === "aparte") cambiados.push(`${t.nombre} (nuevo)`);
      }
      return { tableros_cambiados: cambiados, campos_anadidos, colecciones_creadas: creadas };
    },
  }),

  defineAction({
    id: "salud.resumen_salud",
    descripcion: "Lo que la página muestra, ya calculado: la tendencia del peso (media móvil, con su cambio por semana y por mes), las semanas de entrenamiento (sesiones, minutos, volumen, esfuerzo), la racha de fuerza, las marcas, el cumplimiento de hábitos, las calorías de hoy contra el objetivo, sueño y pasos, lo que viene en la agenda y el avance de las metas. Con «campos», solo esas partes. Todo es estimado y no es un consejo médico.",
    permiso: "leer",
    entrada: z.strictObject({ area, campos: z.array(ver).optional().describe("Solo estas partes: cuesta menos."), hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha."), ejercicio: texto(120, "El nombre de un ejercicio: añade «progreso» con su mejor marca por día, el récord y las últimas 5 sesiones (null si nunca se hizo).").optional() }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const hoy = e.hoy ?? (await hoyDe(tx));
      const datos = await leer(tx, e.area, hoy);
      const r = paraAgentes(calcularResumen(datos, hoy));
      const progreso = e.ejercicio ? { progreso: progresoDeEjercicio(entrenosCompletos(datos), e.ejercicio, hoy) } : {};
      return { ...(e.campos ? { hoy, ...Object.fromEntries(e.campos.map((c) => [c, r[c]])) } : r), ...progreso };
    },
  }),

  defineAction({
    id: "salud.resumen_para_cita",
    descripcion: "Lo que la persona anotó en los últimos 30, 90 o 180 días, junto para llevarlo a una cita: primero y último peso con su cambio, entrenamientos y semanas en que hubo, hábitos cumplidos de los posibles (desde que existe cada uno), promedio, mínimo y máximo de sueño, pulso y demás medidas, y las citas pasadas y la próxima. Cada parte dice cuántos registros la respaldan y solo sale si hay datos. Solo cuentas sobre lo anotado: no es una valoración médica.",
    permiso: "leer",
    entrada: z.strictObject({ area, dias: z.union([z.literal(30), z.literal(90), z.literal(180)]).default(90).describe("El periodo en días: 30, 90 o 180."), hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha."), medicinas: z.boolean().default(false).describe("Añade «medicinas»: por medicina, sus horarios y cuántas de las tomas programadas se marcaron. Son datos sensibles: solo si la persona lo pide."), animo: z.boolean().default(false).describe("Añade «animo» y «sintomas»: los días de cada nivel y, por síntoma, cuántos días hubo y de qué fuerza. Solo lo de la propia persona, y solo si lo pide."), coincidencias: z.boolean().default(false).describe("Añade «coincidencias»: cuentas de días entre lo que sintió y lo demás que anota, nunca como causa. Solo si la persona lo pide."), notas: z.boolean().default(false).describe("Con «animo», añade el texto de las notas de la persona. Solo en la web, nunca con llave.") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx, keyId }, e) {
      const hoy = e.hoy ?? (await hoyDe(tx));
      const resumen = resumenParaCita(await leer(tx, e.area, hoy, ["pesajes", "entrenos", "metricas", "habitos", "agenda"], 180), hoy, e.dias);
      const sentir = e.animo || e.coincidencias ? await animoParaCita(tx, e.area, hoy, e.dias, { animo: e.animo, coincidencias: e.coincidencias, notas: e.notas }, !!keyId) : {};
      if (!e.medicinas) return { ...resumen, ...sentir };
      const med = await leerMedicinas(tx, e.area, sumarDias(hoy, -(e.dias - 1)), hoy);
      return { ...resumen, ...sentir, medicinas: med ? medicinasParaCita(med, hoy, e.dias) : [] };
    },
  }),

  defineAction({
    id: "salud.validar_salud",
    descripcion: "Revisa Salud y avisa de lo raro: un salto de peso entre pesajes cercanos, un día con total y comidas sueltas, un sueño muy corto sin confirmar, una cita que sigue sin marcarse. No cambia nada.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional() }),
    salida: z.object({ errores: z.array(z.object({ mensaje: z.string(), registro: id.optional() })), avisos: z.array(z.object({ mensaje: z.string(), registro: id.optional() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const hoy = e.hoy ?? (await hoyDe(tx));
      const h = validarSalud(await leer(tx, e.area, hoy), hoy);
      const sin = ({ nivel: _, ...resto }: (typeof h)[number]) => resto;
      return { errores: h.filter((x) => x.nivel === "error").map(sin), avisos: h.filter((x) => x.nivel === "aviso").map(sin) };
    },
  }),

  defineAction({
    id: "salud.ver_tablero_salud",
    descripcion: "Un tablero de Salud con lo que pinta cada bloque, calculado en el momento (incluye los bloques que leen el resumen).",
    permiso: "leer",
    entrada: z.strictObject({ tablero: id, hoy: fecha.optional(), calendario: pedidoDeCalendario.optional() }),
    salida: z.object({ tablero: id, nombre: z.string(), version: z.number().int(), definicion: z.record(z.string(), z.unknown()), datos: z.record(z.string(), z.looseObject({ estado: z.string() })) }),
    area: async ({ tx }, e) => (await tx.query("select area_id from dashboards where id = $1", [e.tablero])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ tablero: e.tablero }),
    async ejecutar({ tx }, e) {
      const t = (await tx.query("select id, area_id, name, version, definition from dashboards where id = $1", [e.tablero])).rows[0];
      const bloques = bloquesDelPedido((t.definition as { bloques: { id: string; tipo: string; opciones: Record<string, any> }[] }).bloques, e.calendario);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const datos = await leer(tx, t.area_id, hoy);
      const propios = paraBloques(calcularResumen(datos, hoy), datos);
      // un resumen de otra área no se lee aquí: ese bloque sale «sin acceso»
      const resumenes: Summaries = (clave, otra) => (otra && otra !== t.area_id ? undefined : propios(clave));
      const lectura = presupuestoDeLectura();
      // lo que la persona toma y lo que gasta en su salud es sensible: ningún tablero (ni un enlace público ni un widget, que son de un tablero) lo lee
      const { rows: cols } = await tx.query("select id, schema from collections where id = any($1::uuid[]) and not archived and not (owner_module = 'salud' and key in ('gastos_de_salud', 'medicinas', 'tomas', 'botiquin'))", [coleccionesDelTablero(bloques)]);
      const fuentes = new Map<string, Source>();
      for (const c of cols) {
        const pedidos = lectura.siguiente();
        const { rows } = await tx.query("select id, version, data, created_at from records where collection_id = $1 and not archived order by id desc limit $2", [c.id, pedidos]);
        lectura.leidos(rows.length, pedidos);
        // el texto de lo apuntado por cada campo «relacion» (su primer campo)
        const etiquetas: Record<string, string> = {};
        const ids = new Set<string>();
        for (const [k, def] of Object.entries((c.schema as Schema).campos)) if (def.tipo === "relacion") for (const r of rows) if (typeof r.data[k] === "string") ids.add(r.data[k]);
        if (ids.size) {
          const { rows: apuntados } = await tx.query("select r.id, r.data, c.schema from records r join collections c on c.id = r.collection_id where r.id = any($1::uuid[])", [[...ids]]);
          for (const p of apuntados) etiquetas[p.id] = String(p.data[((p.schema as Schema).orden ?? Object.keys((p.schema as Schema).campos))[0]!] ?? "");
        }
        fuentes.set(c.id, { esquema: c.schema, etiquetas, registros: rows.map((x) => ({ id: x.id, version: x.version, datos: x.data, creado: x.created_at.toISOString() })) });
      }
      const datosDeBloques = Object.fromEntries(bloques.map((b) => [b.id, computeBlock(b, (c) => fuentes.get(c), hoy, resumenes, ventanaDelPedido(e.calendario, b.id))]));
      comprobarRespuesta(datosDeBloques);
      return { tablero: t.id, nombre: t.name, version: t.version, definicion: t.definition, datos: datosDeBloques } as never;
    },
  }),

  defineAction({
    id: "salud.registrar_peso",
    descripcion: "Registra un pesaje, con sus medidas si las hay: composición (grasa, músculo, agua, hueso) y cinta (cintura, cadera…), todo en kg o cm. Responde la tendencia ya con este pesaje. Un pesaje por instante y origen: con «hora» (local) o «medido_en» (UTC) se distinguen los de un mismo día; la tendencia toma el primero de la mañana. Lo que viene de un servicio lleva «huella».",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      kilos: z.number().min(20).max(400).describe("Kilos, entre 20 y 400."),
      fecha: fecha.optional(),
      hora: hora.optional(),
      medido_en: instante.optional(),
      grasa: z.number().min(1).max(80).optional().describe("Grasa corporal, por ciento."),
      grasa_kg: z.number().min(0.5).max(300).optional().describe("Masa grasa, kg."),
      musculo: z.number().min(5).max(200).optional().describe("Masa muscular, kg."),
      agua: z.number().min(5).max(300).optional().describe("Agua corporal, kg."),
      hueso: z.number().min(0.5).max(20).optional().describe("Masa ósea, kg."),
      cintura: z.number().min(30).max(250).optional().describe("cm."),
      cadera: z.number().min(30).max(250).optional().describe("cm."),
      pecho: z.number().min(30).max(250).optional().describe("cm."),
      brazo: z.number().min(10).max(100).optional().describe("cm."),
      muslo: z.number().min(20).max(150).optional().describe("cm."),
      nota: texto(300, "Una nota.").optional(),
      origen,
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ pesaje: id, version: z.number().int(), repetido: z.boolean(), renglon: id.nullable(), medido_en: z.string().nullable(), tendencia: z.object({ estado: z.string(), tendencia_kg: z.number().nullable(), cambio_semanal_kg: z.number().nullable(), nota: z.string().nullable() }), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, kilos: 80, fecha: "2026-12-10", hora: "07:30", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      if (e.hora && e.medido_en) throw new DomainError("invalido", "manda «hora» (local) o «medido_en» (UTC), no las dos");
      exigirHuellaDeServicio(e.origen, e.huella);
      const hoy = await hoyDe(ctx.tx);
      const dia = e.fecha ?? hoy;
      // sin hora ni instante, hoy se anota con la hora de ahora; un día anterior queda sin hora
      const medido = e.medido_en ?? (e.hora ? aInstante(dia, e.hora, await zonaDe(ctx.tx)) : dia === hoy ? new Date().toISOString().replace(/\.\d{3}Z$/, "Z") : null);
      const datos = await leer(ctx.tx, e.area, hoy, ["pesajes"]);
      const { area: _a, fecha: _f, hora: _h, medido_en: _m, huella: _hu, motivo: _mo, prueba: _p, confirmacion: _c, ...medidas } = e;
      const hecho = await alta(ctx.tx, datos, "pesajes", { ...medidas, fecha: dia, medido_en: medido }, e.motivo, { huella: e.huella });
      return { pesaje: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated, renglon: hecho.ledgerId, medido_en: medido, tendencia: await pesoAhora(ctx, e.area, dia > hoy ? dia : hoy) };
    },
  }),

  defineAction({
    id: "salud.registrar_entreno",
    descripcion: "Registra un entrenamiento con sus ejercicios y series en una sola operación (un lote que «deshacer_carga» revierte entero). Peso en kg, distancia en m, duración en s. Las series de «calentamiento» no cuentan para el volumen. Responde el volumen calculado. Con «huella», repetir la llamada no lo duplica.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      fecha: fecha.optional(),
      actividad: texto(120, "Cómo se llama: «Pierna y espalda»."),
      tipo: z.enum(TIPOS_DE_ENTRENO).optional(),
      inicio: instante.optional().describe("Cuándo empezó, en UTC."),
      minutos: z.number().int().min(1).max(1440).optional(),
      esfuerzo: z.number().int().min(1).max(10).optional().describe("Qué tan fuerte fue, de 1 a 10."),
      nota: texto(500, "Una nota.").optional(),
      origen: z.enum(ORIGENES).default("manual"),
      ejercicios: z.array(ejercicio).max(40).default([]),
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ entreno: id, version: z.number().int(), repetido: z.boolean(), ejercicios: z.number().int(), series: z.number().int(), volumen_kg: z.number(), lote: id, renglon: id.nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, fecha: "2026-12-10", actividad: "Pierna", tipo: "Fuerza" as const, minutos: 50, ejercicios: [{ nombre: "Sentadilla", series: [{ peso_kg: 100, repeticiones: 5 }] }], motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      exigirHuellaDeServicio(e.origen, e.huella);
      const hoy = await hoyDe(ctx.tx);
      const datos = await leer(ctx.tx, e.area, hoy, ["metas"]);
      const lote = randomUUID();
      const { ejercicios, area: _a, huella: _h, motivo: _m, prueba: _p, confirmacion: _c, ...entreno } = e;
      const hecho = await alta(ctx.tx, datos, "entrenos", { ...entreno, fecha: e.fecha ?? hoy }, e.motivo, { huella: e.huella, lote });
      if (hecho.repeated) return { entreno: hecho.recordId, version: hecho.record.version, repetido: true, ejercicios: 0, series: 0, volumen_kg: 0, lote, renglon: null };
      let nSeries = 0;
      const todas: { tipo?: string | null; peso_kg?: number | null; repeticiones?: number | null }[] = [];
      for (const [i, x] of ejercicios.entries()) {
        const ej = await alta(ctx.tx, datos, "ejercicios", { entreno: hecho.recordId, orden: i + 1, nombre: x.nombre, plantilla: x.plantilla, grupo: x.grupo, nota: x.nota }, e.motivo, { lote });
        for (const [j, s] of x.series.entries()) {
          await alta(ctx.tx, datos, "series", { ejercicio: ej.recordId, orden: j + 1, ...s }, e.motivo, { lote });
          todas.push(s);
          nSeries++;
        }
      }
      return { entreno: hecho.recordId, version: hecho.record.version, repetido: false, ejercicios: ejercicios.length, series: nSeries, volumen_kg: volumenDe(todas), lote, renglon: hecho.ledgerId };
    },
  }),

  defineAction({
    id: "salud.registrar_comidas",
    descripcion: "Registra una o varias comidas del día (calorías en kcal, macros en gramos; lo que no sepas, sin mandar). Responde lo comido hoy contra el objetivo. «Día» como momento es el total del día de un servicio y manda sobre las comidas sueltas. La base rechaza calorías que no cuadran con los macros (¿kJ en vez de kcal?).",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, fecha: fecha.optional().describe("El día de las comidas que no traen el suyo."), comidas: z.array(comida).min(1).max(20), motivo, ...camposDeDinero }),
    salida: z.object({
      comidas: z.array(z.object({ comida: id, version: z.number().int(), repetido: z.boolean() })),
      lote: id,
      dia: z.object({ fecha: z.string(), consumido: z.record(z.string(), z.number().nullable()), objetivo: z.record(z.string(), z.number().nullable()), restante_calorias: z.number().nullable() }),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, fecha: "2026-12-10", comidas: [{ momento: "Desayuno" as const, calorias: 400, proteina: 20, carbohidratos: 50, grasa: 10 }], motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const hoy = await hoyDe(ctx.tx);
      const dia = e.fecha ?? hoy;
      const datos = await leer(ctx.tx, e.area, hoy, ["metas"]);
      const lote = randomUUID();
      const hechas: { comida: string; version: number; repetido: boolean }[] = [];
      for (const c of e.comidas) {
        exigirHuellaDeServicio(c.origen, c.huella);
        const { huella: h, ...resto } = c;
        const r = await alta(ctx.tx, datos, "comidas", { ...resto, fecha: c.fecha ?? dia }, e.motivo, { huella: h, lote });
        hechas.push({ comida: r.recordId, version: r.record.version, repetido: r.repeated });
      }
      const ahora = await leer(ctx.tx, e.area, hoy, ["comidas", "metas"]);
      const a = alimentacion(ahora.comidas.map((c) => ({ fecha: c.d.fecha, momento: c.d.momento, calorias: c.d.calorias, proteina: c.d.proteina, carbohidratos: c.d.carbohidratos, grasa: c.d.grasa, parcial: c.d.parcial })), ahora.metas.map((m) => ({ tipo: m.d.tipo, valor: m.d.valor, desde: m.d.desde })), dia);
      return { comidas: hechas, lote, dia: { fecha: dia, consumido: { ...(a.hoy?.consumido ?? { calorias: null, proteina: null, carbohidratos: null, grasa: null }) }, objetivo: { ...(a.hoy?.objetivo ?? { calorias: null, proteina: null, carbohidratos: null, grasa: null }) }, restante_calorias: a.hoy?.restante_calorias ?? null } };
    },
  }),

  defineAction({
    id: "salud.marcar_habitos",
    descripcion: "Marca los hábitos de un día (hoy, si no mandas «dia»): «habitos» es un objeto con el nombre del hábito (su etiqueta o su clave) y true o false. Crea el renglón del día o lo corrige; un hábito no mencionado se queda como estaba. Responde la racha de cada uno (en semanas si el hábito tiene meta de «N por semana»).",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, dia: fecha.optional(), habitos: z.record(z.string(), z.boolean()).refine((o) => Object.keys(o).length >= 1 && Object.keys(o).length <= 30, "manda de 1 a 30 hábitos"), nota: texto(300, "Una nota del día.").optional(), huella, motivo, ...camposDeDinero }),
    salida: z.object({ dia: z.string(), registro: id, version: z.number().int(), creado: z.boolean(), rachas: z.array(z.object({ habito: z.string(), racha: z.number().int().describe("Días seguidos; semanas seguidas si el hábito tiene meta semanal."), meta_semanal: z.number().int().nullable(), hechos_semana: z.number().int(), hechos_7: z.number().int() })), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, dia: "2026-12-10", habitos: { agua: true }, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const hoy = await hoyDe(ctx.tx);
      const dia = e.dia ?? hoy;
      const datos = await leer(ctx.tx, e.area, hoy, ["habitos"]);
      const marcas = Object.fromEntries(Object.entries(e.habitos).map(([nombre, v]) => [habitoDe(datos, nombre), v]));
      const hay = datos.habitos.find((h) => h.d.dia === dia);
      const nota = e.nota === undefined ? {} : { nota: e.nota };
      // marcar es idempotente: repetir lo mismo (un reintento sin conexión con su huella) no escribe otra vez
      const igual = hay && Object.entries(marcas).every(([k, v]) => hay.d[k] === v) && (e.nota === undefined || hay.d.nota === e.nota);
      const r = igual
        ? { recordId: hay.id, record: { version: hay.version } }
        : hay
          ? await cambio(ctx.tx, datos, "habitos", hay, { ...marcas, ...nota }, e.motivo)
          : await alta(ctx.tx, datos, "habitos", { dia, ...marcas, ...nota }, e.motivo, { huella: e.huella });
      const filas = [...datos.habitos.filter((h) => h.d.dia !== dia).map((h) => ({ ...h.d })), { ...(hay?.d ?? { dia }), ...marcas }] as { dia: string }[];
      const rachas = cumplimientoDeHabitos(filas, datos.habitosDefinidos.filter((h) => h.clave in marcas), dia).map((h) => ({ habito: h.etiqueta, racha: h.racha, meta_semanal: h.meta_semanal, hechos_semana: h.hechos_semana, hechos_7: h.hechos_7 }));
      return { dia, registro: r.recordId, version: r.record.version, creado: !hay, rachas };
    },
  }),

  defineAction({
    id: "salud.registrar_metricas",
    descripcion: "Registra las medidas de un día que da un reloj o la app de salud: pasos, sueño (min), pulso en reposo (lpm), HRV (ms), energía activa (kcal), VO₂ máx. Un renglón por día y origen: repetir el día lo corrige, no lo duplica (el día en curso se manda con «parcial»: true y no entra a los promedios). Un sueño de menos de 4 horas no entra a los promedios si no se confirma.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      fecha: fecha.optional(),
      ...MEDIDAS,
      parcial: z.boolean().optional(),
      confirmado: z.boolean().optional(),
      origen,
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ fecha: z.string(), registro: id, version: z.number().int(), actualizado: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, fecha: "2026-12-10", pasos: 8000, sueno_min: 420, motivo: "ejemplo" }),
    ejecutar: (ctx, e) => guardarMetricas(ctx, e),
  }),

  defineAction({
    id: "salud.desde_apple_salud",
    descripcion: "Para el atajo del iPhone con los datos de Apple Salud y el Apple Watch (por la mañana, los de ayer). Acepta cada medida como número o texto («8,123», «7.5»); la que venga vacía, en cero o fuera de rango no se manda, y el resto sí se guarda. El sueño llega en «sueno_horas» (decimal) o «sueno_min». Sin «fecha», es ayer; sin «area», la única de Salud que tengas. Origen «apple_salud»: repetir el día lo corrige. Responde «frase» con lo que guardó.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area: area.optional(),
      fecha: fecha.optional().describe("AAAA-MM-DD. Sin ella, ayer."),
      pasos: medidaDeAtajo,
      sueno_horas: medidaDeAtajo.describe("Horas de sueño, con decimales."),
      sueno_min: medidaDeAtajo,
      pulso_reposo: medidaDeAtajo,
      hrv: medidaDeAtajo,
      energia_activa: medidaDeAtajo,
      vo2max: medidaDeAtajo,
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ frase: z.string(), fecha: z.string(), registro: id, version: z.number().int(), actualizado: z.boolean(), prueba: z.literal(true).optional() }),
    area: (ctx, e) => areaDeSalud(ctx, e.area),
    ejemplo: (e) => ({ area: e.area, fecha: "2026-12-10", pasos: "8,123", sueno_horas: "7.5", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const dia = e.fecha ?? sumarDias(await hoyDe(ctx.tx), -1);
      const horas = numeroDeAtajo(e.sueno_horas);
      // lo fuera de rango se descarta una por una: una muestra mala no pierde las demás
      const bueno = <K extends keyof typeof MEDIDAS>(k: K, v: number | undefined): number | undefined => {
        const r = MEDIDAS[k].safeParse(v === undefined ? undefined : k === "pasos" || k === "sueno_min" ? Math.round(v) : v);
        return r.success ? r.data : undefined;
      };
      const medidas = {
        pasos: bueno("pasos", numeroDeAtajo(e.pasos)),
        sueno_min: bueno("sueno_min", numeroDeAtajo(e.sueno_min) ?? (horas === undefined ? undefined : horas * 60)),
        pulso_reposo: bueno("pulso_reposo", numeroDeAtajo(e.pulso_reposo)),
        hrv: bueno("hrv", numeroDeAtajo(e.hrv)),
        energia_activa: bueno("energia_activa", numeroDeAtajo(e.energia_activa)),
        vo2max: bueno("vo2max", numeroDeAtajo(e.vo2max)),
      };
      const dicho = [
        medidas.pasos && `${medidas.pasos.toLocaleString("es-MX")} pasos`,
        medidas.sueno_min && `${horasYMin(medidas.sueno_min)} de sueño`,
        medidas.pulso_reposo && `pulso en reposo de ${medidas.pulso_reposo}`,
        medidas.hrv && `HRV de ${medidas.hrv} ms`,
        medidas.energia_activa && `${medidas.energia_activa.toLocaleString("es-MX")} kcal de energía activa`,
        medidas.vo2max && `VO₂ máx de ${medidas.vo2max}`,
      ].filter((x): x is string => Boolean(x));
      if (dicho.length === 0) throw new DomainError("invalido", "el atajo no mandó ninguna medida válida: revisa que cada campo lleve su valor");
      const r = await guardarMetricas(ctx, { ...medidas, area: await areaDeSalud(ctx, e.area), fecha: dia, origen: "apple_salud", motivo: e.motivo });
      const lista = dicho.length === 1 ? dicho[0]! : `${dicho.slice(0, -1).join(", ")} y ${dicho.at(-1)}`;
      return { frase: `Guardé ${lista} del ${Number(dia.slice(8))} ${MESES_CORTOS[Number(dia.slice(5, 7)) - 1]}`, ...r };
    },
  }),

  defineAction({
    id: "salud.marcar_agenda",
    descripcion: "Marca una cita o una toma de medicamento como hecha. Si se repite (campo «cada_dias»), agenda la siguiente: desde la fecha prevista, o desde hoy si ya se pasó. Manda la «version» que leíste.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, registro: id.describe("El renglón de la agenda."), version: z.number().int().min(1), motivo, ...camposDeDinero }),
    salida: z.object({ registro: id, version: z.number().int(), siguiente: id.nullable(), siguiente_fecha: z.string().nullable(), lote: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, registro: e.registro, version: e.version, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const hoy = await hoyDe(ctx.tx);
      const datos = await leer(ctx.tx, e.area, hoy, ["agenda"]);
      const hay = datos.agenda.find((a) => a.id === e.registro);
      if (!hay) throw new DomainError("no_existe", "ese renglón de la agenda no existe en esta área, o ya está archivado");
      if (hay.d.hecho === true) throw new DomainError("invalido", "ya estaba marcado como hecho");
      const lote = randomUUID();
      const hecho = await cambio(ctx.tx, datos, "agenda", { id: hay.id, version: e.version }, { hecho: true }, e.motivo, lote);
      if (!hay.d.cada_dias) return { registro: hay.id, version: hecho.record.version, siguiente: null, siguiente_fecha: null, lote };
      const proxima = sumarDias(hay.d.fecha < hoy ? hoy : hay.d.fecha, hay.d.cada_dias);
      const siguiente = await alta(ctx.tx, datos, "agenda", { fecha: proxima, que: hay.d.que, tipo: hay.d.tipo, hora: hay.d.hora, detalle: hay.d.detalle, hecho: false, cada_dias: hay.d.cada_dias }, e.motivo, { lote });
      return { registro: hay.id, version: hecho.record.version, siguiente: siguiente.recordId, siguiente_fecha: proxima, lote };
    },
  }),

  defineAction({
    id: "salud.gastos_de_salud",
    descripcion: "Lo que has gastado en tu salud en un año, solo de lo que anotaste: el total por moneda, por mes y los gastos, del más nuevo al más viejo. No mira Finanzas. «disponible: false» es un área que todavía no los guarda.",
    permiso: "leer",
    entrada: z.strictObject({ area, anio: z.number().int().min(1990).max(2100).optional().describe("Sin él, este año.") }),
    salida: z.object({
      disponible: z.boolean(),
      anio: z.number().int(),
      totales: z.array(z.object({ moneda: z.string(), total: z.string(), por_mes: z.array(z.string()) })),
      gastos: z.array(z.object({ registro: id, version: z.number().int(), fecha: z.string(), concepto: z.string(), tipo: z.string().nullable(), monto: z.string(), moneda: z.string() })),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const anio = e.anio ?? Number((await hoyDe(tx)).slice(0, 4));
      const coleccion = (await coleccionesDe(tx, e.area)).gastos_de_salud;
      if (!coleccion) return { disponible: false, anio, totales: [], gastos: [] };
      const { rows } = await tx.query("select id, version, data from records where collection_id = $1 and not archived and data ->> 'fecha' between $2 and $3 order by data ->> 'fecha' desc, id desc limit 1000", [coleccion, `${anio}-01-01`, `${anio}-12-31`]);
      const totales = [...new Set(rows.map((r) => String(r.data.moneda)))].sort().map((moneda) => {
        const por_mes = Array<number>(12).fill(0);
        for (const r of rows) if (r.data.moneda === moneda) por_mes[Number(r.data.fecha.slice(5, 7)) - 1]! += r.data.monto;
        return { moneda, total: centsToPesos(por_mes.reduce((a, b) => a + b, 0)), por_mes: por_mes.map(centsToPesos) };
      });
      return { disponible: true, anio, totales, gastos: rows.map((r) => ({ registro: r.id, version: r.version, fecha: r.data.fecha, concepto: r.data.concepto, tipo: r.data.tipo ?? null, monto: centsToPesos(r.data.monto), moneda: r.data.moneda })) };
    },
  }),

  defineAction({
    id: "salud.anotar_gasto_de_salud",
    descripcion: `Anota lo que costó algo de tu salud: una consulta, un estudio, una medicina. ${CON_FINANZAS} En Finanzas solo dice «Salud»; con «detalle»: true, también qué fue.`,
    permiso: "datos",
    prueba: true,
    dinero: true,
    entrada: z.strictObject({
      area,
      concepto: texto(200, "Qué fue: «Dentista», «Análisis de sangre»."),
      tipo: z.enum(TIPOS_DE_GASTO).optional(),
      monto: z.union([z.string(), z.number()]).describe("En pesos, mayor que cero: 850.00."),
      moneda: z.enum(["MXN", "USD"]).default("MXN"),
      fecha: fecha.optional(),
      nota: texto(500, "Una nota.").optional(),
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ gasto: id, version: z.number().int(), repetido: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, concepto: "Dentista", monto: "850.00", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const coleccion = (await coleccionesDe(tx, e.area)).gastos_de_salud;
      if (!coleccion) throw new DomainError("invalido", "esta área todavía no guarda gastos: quien la administra la pone al día («actualizar_salud»)");
      const centavos = pesosToCents(e.monto);
      if (centavos === null || centavos <= 0) throw new DomainError("invalido", "«monto» va en pesos y debe ser mayor que cero (por ejemplo 850.00)");
      const hecho = await applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: { fecha: e.fecha ?? (await hoyDe(tx)), concepto: e.concepto, tipo: e.tipo ?? null, monto: centavos, moneda: e.moneda, nota: e.nota ?? null } }, reason: e.motivo, unit: "centavos", fingerprint: e.huella });
      return { gasto: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated };
    },
  }),

  defineAction({
    id: "salud.archivar_entreno",
    descripcion: "Archiva un entrenamiento con todos sus ejercicios y series, en un solo lote que «deshacer_carga» restaura entero. Manda la «version» del entrenamiento que leíste.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, entreno: id, version: z.number().int().min(1), motivo, ...camposDeDinero }),
    salida: z.object({ entreno: id, ejercicios: z.number().int(), series: z.number().int(), lote: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, entreno: e.registro, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const colecciones = (await tx.query("select key, id from collections where area_id = $1 and owner_module = 'salud' and key in ('entrenos','ejercicios','series') and not archived", [e.area])).rows;
      const col = (k: string): string => colecciones.find((c) => c.key === k)?.id ?? "";
      if (!col("entrenos")) throw new DomainError("invalido", "esa área no es de Salud");
      const hay = (await tx.query("select version from records where id = $1 and collection_id = $2 and not archived", [e.entreno, col("entrenos")])).rows[0];
      if (!hay) throw new DomainError("no_existe", "ese entrenamiento no existe en esta área, o ya está archivado");
      const ejercicios = (await tx.query("select id, version from records where collection_id = $1 and not archived and data->>'entreno' = $2 order by id", [col("ejercicios"), e.entreno])).rows;
      const series = ejercicios.length ? (await tx.query("select id, version from records where collection_id = $1 and not archived and data->>'ejercicio' = any($2::text[]) order by id", [col("series"), ejercicios.map((x) => x.id)])).rows : [];
      const lote = randomUUID();
      const archivar = (coleccion: string, fila: { id: string; version: number }) => applyChange(tx, { collectionId: coleccion, recordId: fila.id, change: { kind: "archive", version: fila.version }, reason: e.motivo, batch: lote });
      for (const s of series) await archivar(col("series"), s);
      for (const x of ejercicios) await archivar(col("ejercicios"), x);
      await applyChange(tx, { collectionId: col("entrenos"), recordId: e.entreno, change: { kind: "archive", version: e.version }, reason: e.motivo, batch: lote });
      return { entreno: e.entreno, ejercicios: ejercicios.length, series: series.length, lote };
    },
  }),

  defineAction({
    id: "salud.traer_de_area",
    descripcion: "Convierte un área genérica en el área de Salud: trae a esta área de Salud lo que otra área (por ejemplo la que dejó la importación de «yo», o la hecha con la plantilla) tiene de peso, entrenamientos, comidas, medidas del reloj, hábitos, agenda y metas, con sus huellas de origen. Con «prueba»: true solo cuenta lo que traería. Repetirla no duplica nada y se deshace por sus lotes con «deshacer_carga». No toca el área de origen. Pide leer el origen y datos en el destino.",
    permiso: "datos",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, origen: id.describe("El área genérica de la que se trae."), zona: z.string().trim().min(1).max(60).optional().describe("Zona horaria de las horas del origen (America/Mexico_City); sin ella, la de quien actúa."), motivo, ...camposDeDinero }),
    salida: z.object({
      lotes: z.array(id).describe("Con cada uno, «deshacer_carga» archiva lo que trajo."),
      traidos: z.record(z.string(), z.object({ nuevos: z.number().int(), repetidos: z.number().int() })),
      omitidos: z.array(z.object({ coleccion: z.string(), motivo: z.string(), n: z.number().int() })),
      avisos: z.array(z.string()),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, origen: e.area, motivo: "ejemplo" }),
    ejecutar: (ctx, e) => trasladarDeArea(ctx, e),
  }),

  ...accionesDeMeta,
  ...accionesDeMedicinas,
  ...accionesDeBotiquin,
  ...accionesDeAnimo,
];
