import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, normalizeConcept } from "@nodo/core";
import { createArea, createCollection, createDashboard } from "@nodo/db";
import { type ActionContext, type ActionDef, automatico, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { ponerAlDia } from "./actualizar.ts";
import { avanceDeMateria, ritmoDeLibro, porcentaje, trasLeer } from "./calculos.ts";
import { alta, archiva, area, bloquear, cambia, delArea, fecha, huella, id, motivo, paginasN, texto } from "./comun.ts";
import { accionesDeConversion } from "./convertir-acciones.ts";
import { COLORES_DE_LOMO, ESTADOS_DE_LIBRO, TIPOS_DE_ENTREGA, TIPOS_DE_MATERIA, colecciones as definicion } from "./esquema.ts";
import { type Datos, type LibroD, type MateriaD, type Reg, hoyDe, leer, registroDe } from "./leer.ts";
import { buscarLibro } from "./openlibrary.ts";
import { calcularResumen } from "./resumen.ts";
import { tablerosEstudio } from "./tableros.ts";

// Las acciones de Estudio. Cada una escribe por la puerta de siempre (applyChange): motivo, versión, autoría y libro. No hay dinero.
// Estudio no califica, no resume libros ni recomienda lecturas: solo lo que la persona anota y lo que Open Library responde.

export const base = { id: "estudio", version: 1, colecciones: definicion, tableros: tablerosEstudio };

const prueba = camposDeDinero.prueba;
const salidaPrueba = { prueba: z.literal(true).optional() };
const libroRef = texto.describe("El libro: su título (sin importar mayúsculas ni acentos) o su id.");
const materiaRef = texto.describe("La materia o curso: su nombre (sin importar mayúsculas ni acentos) o su id.");
const version = z.number().int().positive().optional().describe("La versión que leíste: si cambió, responde «conflicto».");

/** Siembra las colecciones (del módulo) y los tableros de Estudio en un área. */
export async function sembrar(tx: ActionContext["tx"], areaId: string, razon: string) {
  const colecciones: Record<string, string> = {};
  for (const [clave, def] of Object.entries(definicion)) {
    const schema = { campos: def.campos, orden: Object.keys(def.campos) };
    colecciones[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: razon, ownerModule: "estudio" })).id;
  }
  const tableros: string[] = [];
  for (const t of tablerosEstudio(colecciones)) tableros.push((await createDashboard(tx, { areaId, name: t.nombre, definition: validateDashboard(t.definicion), reason: razon })).id);
  return { colecciones, tableros };
}

async function ahora(ctx: ActionContext, areaId: string, hoyPedido?: string) {
  return { datos: await leer(ctx.tx, areaId), hoy: hoyPedido ?? (await hoyDe(ctx.tx)) };
}

const candado = (ctx: ActionContext, clave: string) => ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [clave]);
const dia = (hoy: string, f: string | undefined): string => {
  const d = f ?? hoy;
  if (d > hoy) throw new DomainError("invalido", "esa fecha todavía no llega: anota lo que ya pasó");
  return d;
};

/** El libro de la entrada; sin decirlo, el único que se está leyendo. */
function libroDe(datos: Datos, quien: string | undefined): Reg<LibroD> {
  if (quien === undefined) {
    const leyendo = datos.libros.filter((l) => l.d.estado === "Leyendo");
    if (leyendo.length === 1) return leyendo[0]!;
    throw new DomainError("invalido", leyendo.length ? `estás leyendo ${leyendo.length} libros: di cuál (${leyendo.map((l) => l.d.titulo).join(", ")})` : "no hay un libro que estés leyendo: di cuál, o añádelo con «definir_libro»");
  }
  return registroDe(datos.libros, quien, (d) => d.titulo, "un libro");
}

const materiaDe = (datos: Datos, quien: string): Reg<MateriaD> => registroDe(datos.materias, quien, (d) => d.materia, "una materia o curso");

/** Deja el avance guardado de la materia igual al de sus lecciones (la plantilla de antes lo leía de ahí). */
async function ajustarAvance(ctx: ActionContext, e: { area: string; motivo: string }, materia: string, lote: string): Promise<number | null> {
  await bloquear(ctx.tx, materia);
  const datos = await leer(ctx.tx, e.area);
  const m = datos.materias.find((x) => x.id === materia)!;
  const a = avanceDeMateria(datos.lecciones.filter((l) => l.d.materia === materia).map((l) => l.d), m.d.avance);
  if (a.desde_lecciones && a.porcentaje !== m.d.avance) await cambia(ctx.tx, datos, "materias", m.id, m.version, { avance: a.porcentaje }, e.motivo, lote);
  return a.porcentaje;
}

const salidaLibro = { libro: id, version: z.number().int() };

/** `deseados` son las acciones de «Por comprar», que la composición de la API pasa para ligar lo comprado con el librero. */
export function accionesEstudio(deseados: ActionDef[] = []): ActionDef[] {
  const hayPorComprar = deseados.some((a) => a.id === "deseados.comprado");
  return [
    defineAction({
      id: "estudio.crear_estudio",
      descripcion: "Crea un área de Estudio en un espacio, con sus colecciones (materias, entregas y exámenes, apuntes, sesiones, libros, lecturas, frases y lecciones) y sus tableros. Solo quien administra el espacio.",
      permiso: "definicion",
      agentes: false,
      entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Estudio"), motivo }),
      salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
      espacio: async (_, e) => e.espacio,
      ejemplo: (e) => ({ espacio: e.espacio, nombre: "Estudio", motivo: "ejemplo" }),
      async ejecutar({ tx }, e) {
        const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
        return { area: nueva.id, ...(await sembrar(tx, nueva.id, e.motivo)) };
      },
    }),

    defineAction({
      id: "estudio.actualizar_estudio",
      descripcion: "Pone al día los tableros de un área de Estudio con los de la versión actual: los que nadie editó se reemplazan, los editados se conservan y el nuevo se añade aparte como «(nuevo)», y los que faltan se crean. No toca datos.",
      permiso: "definicion",
      agentes: false,
      entrada: z.strictObject({ area, motivo, automatico }),
      salida: z.object({ reemplazados: z.array(z.string()), anadidos: z.array(z.string()), conservados: z.array(z.string()) }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
      ejecutar: async ({ tx }, e) => ponerAlDia(tx, e.area, e.motivo, e.automatico),
    }),

    defineAction({
      id: "estudio.resumen_estudio",
      descripcion:
        "La portada de Estudio, ya calculada: los libros (páginas, lo leído, su porcentaje, el color de su lomo y, de los que lees, «a este ritmo lo acabas el…» con lo leído en cuatro semanas, o por qué no se puede estimar), las frases guardadas, las materias y cursos con su avance (por lección si hay lecciones), lo que viene en entregas y exámenes en orden, y las horas estudiadas de la semana y del año. Solo cuenta lo que la persona anotó. Un área hecha con la plantilla genérica responde «invalido»: se convierte con «convertir_estudio».",
      permiso: "leer",
      entrada: z.strictObject({ area, hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha.") }),
      salida: z.record(z.string(), z.unknown()),
      area: delArea,
      ejemplo: (e) => ({ area: e.area }),
      async ejecutar(ctx, e) {
        const { datos, hoy } = await ahora(ctx, e.area, e.hoy);
        return calcularResumen(datos, hoy) as unknown as Record<string, unknown>;
      },
    }),

    defineAction({
      id: "estudio.buscar_libro",
      descripcion:
        "Pregunta a Open Library por un libro, por su ISBN (10 o 13 dígitos, con o sin guiones) o por su título, y responde hasta seis candidatos con título, autor, ISBN, páginas (null si Open Library no las trae) y su clave. No guarda nada: la persona elige y se guarda con «definir_libro». Open Library recibe solo lo que se buscó, nunca datos de la persona. Si no responde, dice «no_disponible» y el libro se añade a mano. No devuelve portadas.",
      permiso: "datos",
      entrada: z.strictObject({ area, consulta: z.string().trim().min(2).max(200).describe("Un ISBN o parte del título.") }),
      salida: z.object({ por: z.enum(["isbn", "titulo"]), candidatos: z.array(z.object({ titulo: z.string(), autor: z.string().nullable(), isbn: z.string().nullable(), paginas: z.number().int().nullable(), olid: z.string().nullable(), anio: z.number().int().nullable() })) }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, consulta: "Pedro Páramo" }),
      ejecutar: async (_, e) => buscarLibro(e.consulta),
    }),

    defineAction({
      id: "estudio.definir_libro",
      descripcion:
        "Crea un libro o cambia uno: título, autor, ISBN, páginas, páginas leídas, estado (Por leer, Leyendo, Leído o Abandonado), color del lomo, cuándo lo empezó y lo terminó, qué tanto le gustó (1 a 5), la clave de Open Library y una nota. Sin «libro» crea uno (pide título y páginas; si ya hay uno con ese título y autor, no lo repite). Con estado «Leyendo» pone la fecha de inicio (hoy); con «Leído» lo da por leído entero y pone la fecha de término. Para anotar lo que se lee cada día usa «leer_paginas», que lleva la cuenta y el ritmo.",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({
        area,
        libro: libroRef.optional().describe("Sin él, se crea uno."),
        titulo: z.string().trim().min(1).max(200).optional(),
        autor: z.string().trim().min(1).max(200).nullable().optional(),
        isbn: z.string().trim().min(10).max(17).nullable().optional(),
        paginas: paginasN.optional(),
        leidas: z.number().int().min(0).max(20000).optional(),
        estado: z.enum(ESTADOS_DE_LIBRO).optional(),
        color: z.enum(COLORES_DE_LOMO).nullable().optional(),
        empezado: fecha.nullable().optional(),
        terminado: fecha.nullable().optional(),
        calificacion: z.number().int().min(1).max(5).nullable().optional(),
        olid: z.string().trim().min(1).max(40).nullable().optional(),
        nota: z.string().trim().min(1).max(2000).nullable().optional(),
        version,
        motivo,
        huella,
        prueba,
      }),
      salida: z.object({ ...salidaLibro, creado: z.boolean(), repetido: z.boolean(), cambios: z.array(z.string()), ...salidaPrueba }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, titulo: "Pedro Páramo", autor: "Juan Rulfo", paginas: 144, motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const { libro, titulo, version: v, motivo: razon, huella: h, area: _a, prueba: _p, ...resto } = e;
        const hoy = await hoyDe(ctx.tx);
        const campos: Record<string, unknown> = { ...(titulo !== undefined ? { titulo } : {}), ...Object.fromEntries(Object.entries(resto).filter(([, x]) => x !== undefined && x !== null)) };
        const quitar = Object.entries(resto).filter(([, x]) => x === null).map(([k]) => k);
        if (e.libro === undefined) {
          if (!titulo || e.paginas === undefined) throw new DomainError("invalido", "para crear un libro manda «titulo» y «paginas» (si no las sabes, mira el libro: Open Library no siempre las trae)");
          if ((e.leidas ?? 0) > e.paginas) throw new DomainError("invalido", "las páginas leídas pasan de las del libro");
          await candado(ctx, `estudio:libro:${e.area}:${normalizeConcept(titulo)}`);
          const datos = await leer(ctx.tx, e.area);
          const ya = datos.libros.find((x) => normalizeConcept(x.d.titulo) === normalizeConcept(titulo) && normalizeConcept(x.d.autor ?? "") === normalizeConcept(e.autor ?? ""));
          if (ya) return { libro: ya.id, version: ya.version, creado: false, repetido: true, cambios: [] };
          const estado = e.estado ?? (e.leidas ? "Leyendo" : "Por leer");
          const datosNuevos: Record<string, unknown> = { leidas: 0, ...campos, estado };
          if (estado === "Leído") Object.assign(datosNuevos, { leidas: e.paginas, terminado: e.terminado ?? hoy, empezado: e.empezado ?? hoy });
          else if (estado === "Leyendo") datosNuevos.empezado = e.empezado ?? hoy;
          const hecho = await alta(ctx.tx, datos, "libros", datosNuevos, razon, { huella: h });
          return { libro: hecho.recordId, version: hecho.record.version, creado: !hecho.repeated, repetido: hecho.repeated, cambios: Object.keys(datosNuevos) };
        }
        const previa = libroDe(await leer(ctx.tx, e.area), libro);
        await bloquear(ctx.tx, previa.id);
        const datos = await leer(ctx.tx, e.area);
        const l = datos.libros.find((x) => x.id === previa.id);
        if (!l) throw new DomainError("no_existe", "ese libro ya está archivado");
        if (!Object.keys(campos).length && !quitar.length) throw new DomainError("invalido", "no cambias nada: manda al menos un campo");
        const paginas = e.paginas ?? l.d.paginas;
        const leidas = e.leidas ?? l.d.leidas;
        if (leidas > paginas) throw new DomainError("invalido", `las páginas leídas (${leidas}) pasan de las del libro (${paginas})`);
        const patch: Record<string, unknown> = { ...campos, ...Object.fromEntries(quitar.map((k) => [k, null])) };
        if (e.estado === "Leído") Object.assign(patch, { leidas: paginas, terminado: e.terminado ?? l.d.terminado ?? hoy, empezado: e.empezado ?? l.d.empezado ?? hoy });
        else if (e.estado === "Leyendo") patch.empezado = e.empezado ?? l.d.empezado ?? hoy;
        const hecho = await cambia(ctx.tx, datos, "libros", l.id, v ?? l.version, patch, razon);
        return { libro: l.id, version: hecho.record.version, creado: false, repetido: false, cambios: Object.keys(patch) };
      },
    }),

    defineAction({
      id: "estudio.leer_paginas",
      descripcion:
        "Anota las páginas que se leyeron (por omisión hoy) con un toque: «Leí 20 páginas». Lleva la cuenta del libro (sin pasarse del final: si pides más de las que faltan, cuenta las que faltaban y lo dice), lo marca «Leyendo» al empezar y «Leído» al llegar a la última página, y responde cuánto lleva y «a este ritmo lo acabas el…» (o por qué aún no se puede estimar). Sin «libro» usa el único que se está leyendo. Un libro por leer, leído de nuevo o abandonado vuelve a «Leyendo» si aún le faltan páginas.",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({ area, libro: libroRef.optional(), paginas: paginasN, fecha: fecha.optional(), motivo, huella, prueba }),
      salida: z.object({
        lectura: id,
        ...salidaLibro,
        titulo: z.string(),
        contadas: z.number().int(),
        leidas: z.number().int(),
        paginas: z.number().int(),
        porcentaje: z.number().int(),
        estado: z.string(),
        termino: z.boolean(),
        ritmo: z.object({ por_dia: z.number().nullable(), termina: z.string().nullable(), dias: z.number().int().nullable(), frase: z.string().nullable(), razon: z.string().nullable() }),
        lote: id,
        ...salidaPrueba,
      }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, libro: "Pedro Páramo", paginas: 20, motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const previa = libroDe(await leer(ctx.tx, e.area), e.libro);
        await bloquear(ctx.tx, previa.id);
        const datos = await leer(ctx.tx, e.area);
        const l = datos.libros.find((x) => x.id === previa.id);
        if (!l) throw new DomainError("no_existe", "ese libro ya está archivado");
        const hoy = await hoyDe(ctx.tx);
        const dia_ = dia(hoy, e.fecha);
        if (l.d.leidas >= l.d.paginas) throw new DomainError("invalido", `«${l.d.titulo}» ya está terminado (${l.d.paginas} páginas): si lo vas a leer otra vez, cambia sus páginas leídas con «definir_libro»`);
        const t = trasLeer(l.d, e.paginas, dia_);
        const lote = randomUUID();
        const lectura = await alta(ctx.tx, datos, "lecturas", { libro: l.id, fecha: dia_, paginas: t.contadas }, e.motivo, { huella: e.huella, lote });
        if (lectura.repeated) return respuestaDeLeer(datos, l, lectura.recordId, lectura.record.version, t.contadas, hoy, lote);
        const hecho = await cambia(ctx.tx, datos, "libros", l.id, l.version, { leidas: t.leidas, estado: t.estado, empezado: t.empezado, terminado: t.terminado }, e.motivo, lote);
        const despues = { ...l, version: hecho.record.version, d: { ...l.d, leidas: t.leidas, estado: t.estado } };
        return respuestaDeLeer({ ...datos, lecturas: [...datos.lecturas, { id: lectura.recordId, version: 1, d: { id: lectura.recordId, libro: l.id, fecha: dia_, paginas: t.contadas } }] }, despues, lectura.recordId, hecho.record.version, t.contadas, hoy, lote);
      },
    }),

    defineAction({
      id: "estudio.guardar_frase",
      descripcion: "Guarda una frase de un libro, con su página si se sabe. Si ya estaba guardada esa misma frase en ese libro, no la repite. El texto lo escribe la persona: no se corrige ni se resume.",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({ area, libro: libroRef.optional(), texto: z.string().trim().min(1).max(1000), pagina: paginasN.optional(), fecha: fecha.optional(), motivo, huella, prueba }),
      salida: z.object({ frase: id, libro: id, titulo: z.string(), repetido: z.boolean(), ...salidaPrueba }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, libro: "Pedro Páramo", texto: "Vine a Comala porque me dijeron que acá vivía mi padre.", pagina: 7, motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const datos = await leer(ctx.tx, e.area);
        const l = libroDe(datos, e.libro);
        const hoy = await hoyDe(ctx.tx);
        await candado(ctx, `estudio:frase:${l.id}:${normalizeConcept(e.texto)}`);
        const ya = datos.frases.find((f) => f.d.libro === l.id && normalizeConcept(f.d.texto) === normalizeConcept(e.texto));
        if (ya) return { frase: ya.id, libro: l.id, titulo: l.d.titulo, repetido: true };
        const hecho = await alta(ctx.tx, datos, "frases", { libro: l.id, texto: e.texto, ...(e.pagina ? { pagina: e.pagina } : {}), fecha: dia(hoy, e.fecha) }, e.motivo, { huella: e.huella });
        return { frase: hecho.recordId, libro: l.id, titulo: l.d.titulo, repetido: hecho.repeated };
      },
    }),

    defineAction({
      id: "estudio.archivar_libro",
      descripcion: "Archiva un libro con todo lo suyo (sus lecturas y sus frases) en un solo «lote»: «deshacer_carga» con ese lote lo devuelve entero. Nada se borra.",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({ area, libro: libroRef, motivo, prueba }),
      salida: z.object({ libro: id, archivados: z.number().int(), lote: id, ...salidaPrueba }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, libro: "Pedro Páramo", motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const previa = libroDe(await leer(ctx.tx, e.area), e.libro);
        await bloquear(ctx.tx, previa.id);
        const datos = await leer(ctx.tx, e.area);
        const l = datos.libros.find((x) => x.id === previa.id);
        if (!l) throw new DomainError("no_existe", "ese libro ya está archivado");
        const lote = randomUUID();
        const suyos: [string, { id: string; version: number }][] = [
          ...datos.lecturas.filter((x) => x.d.libro === l.id).map((x) => ["lecturas", x] as [string, typeof x]),
          ...datos.frases.filter((x) => x.d.libro === l.id).map((x) => ["frases", x] as [string, typeof x]),
        ];
        for (const [clave, r] of suyos) await archiva(ctx.tx, datos, clave, r.id, r.version, e.motivo, lote);
        await archiva(ctx.tx, datos, "libros", l.id, l.version, e.motivo, lote);
        return { libro: l.id, archivados: suyos.length + 1, lote };
      },
    }),

    defineAction({
      id: "estudio.definir_materia",
      descripcion: "Crea una materia o curso o cambia uno: nombre, si es «Materia» o «Curso», profesor o plataforma, calificación (0 a 100) y avance (%). Con lecciones anotadas, el avance se calcula de ellas. Sin «materia» crea una (si ya hay una con ese nombre, no la repite).",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({
        area,
        materia: materiaRef.optional().describe("Sin ella, se crea una."),
        nombre: z.string().trim().min(1).max(120).optional(),
        tipo: z.enum(TIPOS_DE_MATERIA).optional(),
        profesor: z.string().trim().min(1).max(120).nullable().optional(),
        calificacion: z.number().min(0).max(100).nullable().optional(),
        avance: z.number().int().min(0).max(100).nullable().optional(),
        version,
        motivo,
        huella,
        prueba,
      }),
      salida: z.object({ materia: id, version: z.number().int(), creado: z.boolean(), repetido: z.boolean(), ...salidaPrueba }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, nombre: "Cálculo", tipo: "Materia" as const, motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const campos: Record<string, unknown> = { ...(e.nombre !== undefined ? { materia: e.nombre } : {}), ...Object.fromEntries(Object.entries({ tipo: e.tipo, profesor: e.profesor, calificacion: e.calificacion, avance: e.avance }).filter(([, x]) => x !== undefined)) };
        if (e.materia === undefined) {
          if (!e.nombre) throw new DomainError("invalido", "para crear una materia o curso manda «nombre»");
          await candado(ctx, `estudio:materia:${e.area}:${normalizeConcept(e.nombre)}`);
          const datos = await leer(ctx.tx, e.area);
          const ya = datos.materias.find((m) => normalizeConcept(m.d.materia) === normalizeConcept(e.nombre!));
          if (ya) return { materia: ya.id, version: ya.version, creado: false, repetido: true };
          const hecho = await alta(ctx.tx, datos, "materias", Object.fromEntries(Object.entries({ tipo: "Materia", ...campos }).filter(([, x]) => x !== null)), e.motivo, { huella: e.huella });
          return { materia: hecho.recordId, version: hecho.record.version, creado: !hecho.repeated, repetido: hecho.repeated };
        }
        const previa = materiaDe(await leer(ctx.tx, e.area), e.materia);
        await bloquear(ctx.tx, previa.id);
        const datos = await leer(ctx.tx, e.area);
        const m = datos.materias.find((x) => x.id === previa.id)!;
        if (!Object.keys(campos).length) throw new DomainError("invalido", "no cambias nada: manda al menos un campo");
        const hecho = await cambia(ctx.tx, datos, "materias", m.id, e.version ?? m.version, campos, e.motivo);
        return { materia: m.id, version: hecho.record.version, creado: false, repetido: false };
      },
    }),

    defineAction({
      id: "estudio.anadir_lecciones",
      descripcion: "Añade lecciones a una materia o curso (hasta 100 a la vez, en el orden en que llegan); una que ya existe con el mismo nombre no se repite. El avance de la materia pasa a calcularse de las lecciones hechas.",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({ area, materia: materiaRef, titulos: z.array(z.string().trim().min(1).max(200)).min(1).max(100), motivo, prueba }),
      salida: z.object({ materia: id, anadidas: z.number().int(), repetidas: z.number().int(), avance: z.number().int().nullable(), lote: id, ...salidaPrueba }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, materia: "Cálculo", titulos: ["Límites", "Derivadas"], motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const previa = materiaDe(await leer(ctx.tx, e.area), e.materia);
        await bloquear(ctx.tx, previa.id);
        const datos = await leer(ctx.tx, e.area);
        const vistos = new Set(datos.lecciones.filter((l) => l.d.materia === previa.id).map((l) => normalizeConcept(l.d.titulo)));
        const lote = randomUUID();
        let anadidas = 0;
        for (const t of e.titulos) {
          if (vistos.has(normalizeConcept(t))) continue;
          vistos.add(normalizeConcept(t));
          await alta(ctx.tx, datos, "lecciones", { materia: previa.id, titulo: t, hecha: false }, e.motivo, { lote });
          anadidas++;
        }
        const avance = await ajustarAvance(ctx, e, previa.id, lote);
        return { materia: previa.id, anadidas, repetidas: e.titulos.length - anadidas, avance, lote };
      },
    }),

    defineAction({
      id: "estudio.marcar_leccion",
      descripcion: "Marca una lección como hecha (con la fecha de hoy o la que se diga) o, con «hecha: false», la regresa a pendiente, y deja el avance de su materia al día. Si ya estaba así, no escribe nada.",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({ area, leccion: id, hecha: z.boolean().default(true), fecha: fecha.optional(), version, motivo, prueba }),
      salida: z.object({ leccion: id, materia: id, hecha: z.boolean(), ya_estaba: z.boolean(), avance: z.number().int().nullable(), siguiente: z.object({ id, titulo: z.string() }).nullable(), ...salidaPrueba }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, leccion: e.registro, motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const datos = await leer(ctx.tx, e.area);
        const l = datos.lecciones.find((x) => x.id === e.leccion);
        if (!l) throw new DomainError("no_existe", "esa lección no existe en esta área");
        const sig = (d: Datos) => d.lecciones.find((x) => x.d.materia === l.d.materia && !x.d.hecha && x.id !== l.id);
        const salida = (ya: boolean, avance: number | null, hecha: boolean, sigue: Reg<{ titulo: string }> | undefined) => ({ leccion: l.id, materia: l.d.materia, hecha, ya_estaba: ya, avance, siguiente: sigue ? { id: sigue.id, titulo: sigue.d.titulo } : null });
        if (l.d.hecha === e.hecha) return salida(true, avanceDeMateria(datos.lecciones.filter((x) => x.d.materia === l.d.materia).map((x) => x.d), null).porcentaje, e.hecha, sig(datos));
        const hoy = await hoyDe(ctx.tx);
        const lote = randomUUID();
        await cambia(ctx.tx, datos, "lecciones", l.id, e.version ?? l.version, { hecha: e.hecha, hecha_el: e.hecha ? dia(hoy, e.fecha) : null }, e.motivo, lote);
        const avance = await ajustarAvance(ctx, e, l.d.materia, lote);
        const despues = await leer(ctx.tx, e.area);
        return salida(false, avance, e.hecha, despues.lecciones.find((x) => x.d.materia === l.d.materia && !x.d.hecha));
      },
    }),

    defineAction({
      id: "estudio.anotar_entrega",
      descripcion: "Anota una tarea, proyecto, lectura o examen con su fecha límite en una materia. Sale en «Tu día» desde un día antes. Si ya hay uno igual (misma materia, nombre y fecha), no lo repite.",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({ area, materia: materiaRef, entrega: z.string().trim().min(1).max(200), fecha, tipo: z.enum(TIPOS_DE_ENTREGA).default("Tarea"), motivo, huella, prueba }),
      salida: z.object({ entrega: id, version: z.number().int(), repetido: z.boolean(), ...salidaPrueba }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, materia: "Cálculo", entrega: "Examen parcial", fecha: "2027-01-20", tipo: "Examen" as const, motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const datos = await leer(ctx.tx, e.area);
        const m = materiaDe(datos, e.materia);
        const ya = datos.entregas.find((x) => x.d.materia === m.id && x.d.fecha === e.fecha && normalizeConcept(x.d.entrega) === normalizeConcept(e.entrega));
        if (ya) return { entrega: ya.id, version: ya.version, repetido: true };
        const hecho = await alta(ctx.tx, datos, "entregas", { entrega: e.entrega, materia: m.id, fecha: e.fecha, tipo: e.tipo, hecha: false }, e.motivo, { huella: e.huella });
        return { entrega: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated };
      },
    }),

    defineAction({
      id: "estudio.hacer_entrega",
      descripcion: "Marca una entrega o examen como hecho o, con «hecha: false», lo regresa a pendiente. Si ya estaba así, no escribe nada.",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({ area, entrega: id, hecha: z.boolean().default(true), version, motivo, prueba }),
      salida: z.object({ entrega: id, version: z.number().int(), hecha: z.boolean(), ya_estaba: z.boolean(), ...salidaPrueba }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, entrega: e.registro, motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const datos = await leer(ctx.tx, e.area);
        const x = datos.entregas.find((r) => r.id === e.entrega);
        if (!x) throw new DomainError("no_existe", "esa entrega no existe en esta área");
        if (x.d.hecha === e.hecha) return { entrega: x.id, version: x.version, hecha: e.hecha, ya_estaba: true };
        const hecho = await cambia(ctx.tx, datos, "entregas", x.id, e.version ?? x.version, { hecha: e.hecha }, e.motivo);
        return { entrega: x.id, version: hecho.record.version, hecha: e.hecha, ya_estaba: false };
      },
    }),

    defineAction({
      id: "estudio.anotar_estudio",
      descripcion: "Anota un rato de estudio de una materia o curso: los minutos (1 a 720), el día (por omisión hoy) y, si se quiere, qué se estudió. Con eso se ven las horas estudiadas.",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({ area, materia: materiaRef, minutos: z.number().int().min(1).max(720), fecha: fecha.optional(), tema: z.string().trim().min(1).max(200).optional(), motivo, huella, prueba }),
      salida: z.object({ sesion: id, version: z.number().int(), repetido: z.boolean(), ...salidaPrueba }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, materia: "Cálculo", minutos: 45, motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const datos = await leer(ctx.tx, e.area);
        const m = materiaDe(datos, e.materia);
        const hoy = await hoyDe(ctx.tx);
        const hecho = await alta(ctx.tx, datos, "sesiones", { fecha: dia(hoy, e.fecha), materia: m.id, minutos: e.minutos, ...(e.tema ? { tema: e.tema } : {}) }, e.motivo, { huella: e.huella });
        return { sesion: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated };
      },
    }),

    defineAction({
      id: "estudio.comprados_de_por_comprar",
      descripcion: "Lo que se marcó como comprado en «Por comprar» (de las áreas que la persona puede ver) y aún no está en el librero de esta área, lo más reciente primero (hasta 40). La persona dice cuáles son libros: Estudio no lo adivina. Con «traer_de_por_comprar» pasa al librero.",
      permiso: "leer",
      entrada: z.strictObject({ area }),
      salida: z.object({ comprados: z.array(z.object({ deseado: id, area: id, cosa: z.string(), comprado_el: z.string().nullable() })) }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area }),
      async ejecutar(ctx, e) {
        if (!hayPorComprar) throw new DomainError("no_disponible", "este servidor no tiene «Por comprar»");
        const { rows } = await ctx.tx.query(
          `select r.id, r.area_id, r.data from records r join collections c on c.id = r.collection_id
            where c.owner_module = 'deseados' and c.key = 'deseados' and not c.archived and not r.archived and r.data->>'estado' = 'Comprado'
              and not exists (select 1 from records l join collections lc on lc.id = l.collection_id where lc.area_id = $1 and lc.key = 'libros' and lc.owner_module = 'estudio' and not l.archived and l.data->>'deseado' = r.id::text)
            order by r.data->>'comprado_el' desc nulls last, r.id desc limit 40`,
          [e.area],
        );
        return { comprados: rows.map((r) => ({ deseado: r.id as string, area: r.area_id as string, cosa: String(r.data.cosa ?? ""), comprado_el: typeof r.data.comprado_el === "string" ? r.data.comprado_el : null })) };
      },
    }),

    defineAction({
      id: "estudio.traer_de_por_comprar",
      descripcion: "Pasa al librero algo que se compró en «Por comprar»: crea el libro (por leer) con el título que se diga (por omisión, lo que se compró) y las páginas que se digan, y lo deja ligado a ese renglón. Si ya se había traído, no lo repite. No cambia nada en «Por comprar».",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({ area, deseado: id, titulo: z.string().trim().min(1).max(200).optional(), autor: z.string().trim().min(1).max(200).optional(), isbn: z.string().trim().min(10).max(17).optional(), paginas: paginasN, motivo, prueba }),
      salida: z.object({ ...salidaLibro, creado: z.boolean(), repetido: z.boolean(), ...salidaPrueba }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, deseado: e.registro, paginas: 200, motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        if (!hayPorComprar) throw new DomainError("no_disponible", "este servidor no tiene «Por comprar»");
        const compra = (await ctx.tx.query("select r.data from records r join collections c on c.id = r.collection_id where r.id = $1 and c.owner_module = 'deseados' and c.key = 'deseados' and not r.archived", [e.deseado])).rows[0];
        if (!compra) throw new DomainError("no_existe", "ese renglón de «Por comprar» no existe o no lo puedes ver");
        if (compra.data.estado !== "Comprado") throw new DomainError("invalido", `«${compra.data.cosa}» aún no está marcado como comprado`);
        await candado(ctx, `estudio:deseado:${e.area}:${e.deseado}`);
        const datos = await leer(ctx.tx, e.area);
        const ya = datos.libros.find((l) => l.d.deseado === e.deseado);
        if (ya) return { libro: ya.id, version: ya.version, creado: false, repetido: true };
        const hecho = await alta(ctx.tx, datos, "libros", { titulo: e.titulo ?? String(compra.data.cosa).slice(0, 200), paginas: e.paginas, leidas: 0, estado: "Por leer", deseado: e.deseado, ...(e.autor ? { autor: e.autor } : {}), ...(e.isbn ? { isbn: e.isbn } : {}) }, e.motivo);
        return { libro: hecho.recordId, version: hecho.record.version, creado: true, repetido: false };
      },
    }),

    ...accionesDeConversion,
  ];
}

function respuestaDeLeer(datos: Datos, l: Reg<LibroD>, lectura: string, version: number, contadas: number, hoy: string, lote: string) {
  const lecturas = datos.lecturas.filter((x) => x.d.libro === l.id).map((x) => x.d);
  return {
    lectura,
    libro: l.id,
    version,
    titulo: l.d.titulo,
    contadas,
    leidas: l.d.leidas,
    paginas: l.d.paginas,
    porcentaje: porcentaje(l.d.leidas, l.d.paginas),
    estado: l.d.estado,
    termino: l.d.leidas >= l.d.paginas,
    ritmo: ritmoDeLibro(l.d, lecturas, hoy),
    lote,
  };
}
