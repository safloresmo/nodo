import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { createArea, createCollection, createDashboard } from "@nodo/db";
import { type ActionContext, type ActionDef, automatico, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { ponerAlDia } from "./actualizar.ts";
import { MINUTOS_CAPITULO, MINUTOS_PELICULA, siguienteAvance } from "./calculos.ts";
import { alta, archiva, area, cambia, delArea, fecha, huella, id, motivo } from "./comun.ts";
import { cargosDeLaPersona } from "./cargos.ts";
import { ESTADOS, TIPOS, colecciones as definicion } from "./esquema.ts";
import { buscarTitulo } from "./buscar.ts";
import { hoyDe, leer, tituloDe } from "./leer.ts";
import { calcularResumen } from "./resumen.ts";
import { tablerosVer } from "./tableros.ts";

// Las acciones de Ver y jugar. Cada una escribe por la puerta de siempre (applyChange): motivo, versión, autoría y libro. Un toque deja
// un rato con su fecha y sus minutos; lo demás (horas, costo por hora) se calcula al leer y no se guarda.

export const base = { id: "ver", version: 1, colecciones: definicion, tableros: tablerosVer };

const prueba = camposDeDinero.prueba;
const salidaPrueba = { prueba: z.literal(true).optional() };
const tituloRef = z.string().trim().min(1).max(200).describe("El título: su nombre (sin importar mayúsculas ni acentos) o su id.");
const plataforma = z.string().trim().min(1).max(40);
const minutos = z.number().int().min(1).max(1440);

/** Siembra las colecciones (del módulo) y el tablero de Ver y jugar en un área. */
export async function sembrar(tx: ActionContext["tx"], areaId: string, razon: string) {
  const colecciones: Record<string, string> = {};
  for (const [clave, def] of Object.entries(definicion)) {
    const schema = { campos: def.campos, orden: Object.keys(def.campos) };
    colecciones[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: razon, ownerModule: "ver", moduleWritesOnly: def.soloModulo === true })).id;
  }
  const tableros: string[] = [];
  for (const t of tablerosVer(colecciones)) tableros.push((await createDashboard(tx, { areaId, name: t.nombre, definition: validateDashboard(t.definicion), reason: razon })).id);
  return { colecciones, tableros };
}

const candado = (ctx: ActionContext, clave: string) => ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [clave]);

export const acciones: ActionDef[] = [
  defineAction({
    id: "ver.crear_ver",
    descripcion: "Crea un área de Ver y jugar en un espacio, con sus colecciones (títulos y ratos) y su tablero. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Ver y jugar"), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Ver y jugar", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      return { area: nueva.id, ...(await sembrar(tx, nueva.id, e.motivo)) };
    },
  }),

  defineAction({
    id: "ver.actualizar_ver",
    descripcion: "Pone al día el tablero de un área de Ver y jugar con el de la versión actual: el que nadie editó se reemplaza, el editado se conserva y el nuevo se añade aparte como «(nuevo)», y el que falta se crea. No toca datos.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area, motivo, automatico }),
    salida: z.object({ reemplazados: z.array(z.string()), anadidos: z.array(z.string()), conservados: z.array(z.string()) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    ejecutar: async ({ tx }, e) => ponerAlDia(tx, e.area, e.motivo, e.automatico),
  }),

  defineAction({
    id: "ver.resumen_ver",
    descripcion:
      "La portada de Ver y jugar, ya calculada: lo que está «viendo» (lo último tocado primero), todos los títulos con su avance y su tiempo, las horas del mes y del año, lo que lleva días sin tocarse y, si la plataforma de lo que viste coincide por nombre con un cargo fijo o suscripción de Finanzas, cuánto costó cada hora este mes (se lee de Finanzas; sin ella o sin coincidencia, null). No recomienda ni califica nada.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha.") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(ctx.tx));
      return calcularResumen(datos, hoy, await cargosDeLaPersona(ctx.tx, hoy)) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "ver.buscar_titulo",
    descripcion:
      "Busca una serie o un anime por su nombre en TVmaze y AniList (sin llave) y responde hasta ocho candidatos con nombre, tipo, portada (https), capítulos en total y minutos por capítulo (null si no se saben), la fecha del próximo capítulo si ya está anunciado, año, fuente y enlace. No guarda nada: la persona elige y se guarda con «definir_titulo» (nombre, tipo, minutos_capitulo, total_capitulos, proximo y portada). Las fuentes reciben solo lo que se buscó. Si una no responde lo dice en «sin_respuesta»; si ninguna, «no_disponible» y el título se añade a mano. Las películas y los juegos no se buscan aquí: para ellos, TMDB y RAWG por «usar_api» cuando estén conectados.",
    permiso: "datos",
    entrada: z.strictObject({ area, consulta: z.string().trim().min(2).max(120).describe("Parte del nombre.") }),
    salida: z.object({
      candidatos: z.array(z.object({ nombre: z.string(), tipo: z.enum(["Serie", "Película"]), fuente: z.enum(["TVmaze", "AniList"]), portada: z.string().nullable(), total_capitulos: z.number().int().nullable(), minutos_capitulo: z.number().int().nullable(), proximo: z.string().nullable(), anio: z.number().int().nullable(), enlace: z.string().nullable() })),
      sin_respuesta: z.array(z.string()),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, consulta: "Dark" }),
    ejecutar: async (_, e) => buscarTitulo(e.consulta),
  }),

  defineAction({
    id: "ver.definir_titulo",
    descripcion:
      "Crea un título o cambia uno: nombre, tipo (Serie, Película o Juego), plataforma (la lista es de la persona: por omisión Netflix, Prime Video, Disney+, Max, Crunchyroll, YouTube, Steam, PlayStation, Nintendo, Xbox y Otra), estado (Quiero ver, Viendo, En pausa, Terminado o Lo dejé), temporada, capítulo, minutos por capítulo y nota. Sin «titulo» crea uno (pide nombre y tipo; si ya hay uno con ese nombre, no lo repite). Con «titulo» cambia solo lo que mandas; con null quitas lo que no necesita.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      titulo: tituloRef.optional().describe("Sin él, se crea uno."),
      nombre: z.string().trim().min(1).max(120).optional(),
      tipo: z.enum(TIPOS).optional(),
      plataforma: plataforma.nullable().optional(),
      estado: z.enum(ESTADOS).optional(),
      temporada: z.number().int().min(1).max(200).nullable().optional(),
      capitulo: z.number().int().min(0).max(10000).nullable().optional(),
      minutos_capitulo: z.number().int().min(1).max(600).nullable().optional(),
      nota: z.string().trim().min(1).max(2000).nullable().optional(),
      portada: z.string().trim().max(2000).regex(/^https:\/\//, "la portada debe ser una dirección https").nullable().optional().describe("La dirección https de la imagen (la da «buscar_titulo»): Nodo la baja una vez. Con null la quitas."),
      total_capitulos: z.number().int().min(1).max(5000).nullable().optional(),
      proximo: fecha.nullable().optional().describe("Cuándo sale el próximo capítulo, si ya se sabe."),
      version: z.number().int().positive().optional().describe("La versión que leíste: si cambió, responde «conflicto»."),
      motivo,
      huella,
      prueba,
    }),
    salida: z.object({ titulo: id, version: z.number().int(), creado: z.boolean(), repetido: z.boolean(), cambios: z.array(z.string()), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Dark", tipo: "Serie" as const, plataforma: "Netflix", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { titulo, nombre, tipo, estado, motivo: razon, huella: h, version, area: _a, prueba: _p, ...resto } = e;
      const campos: Record<string, unknown> = { ...(nombre !== undefined ? { nombre } : {}), ...(tipo !== undefined ? { tipo } : {}), ...(estado !== undefined ? { estado } : {}), ...Object.fromEntries(Object.entries(resto).filter(([, v]) => v !== undefined && v !== null)) };
      const quitar = Object.entries(resto).filter(([, v]) => v === null).map(([k]) => k);
      if (titulo === undefined) {
        if (!nombre || !tipo) throw new DomainError("invalido", "para crear un título manda «nombre» y «tipo»");
        await candado(ctx, `ver:titulo:${e.area}:${nombre.toLowerCase()}`);
        const datos = await leer(ctx.tx, e.area);
        const ya = datos.titulos.find((x) => x.d.nombre.trim().toLowerCase() === nombre.toLowerCase());
        if (ya) return { titulo: ya.id, version: ya.version, creado: false, repetido: true, cambios: [] };
        const hecho = await alta(ctx.tx, datos, "titulos", { estado: "Quiero ver", ...campos }, razon, { huella: h });
        return { titulo: hecho.recordId, version: hecho.record.version, creado: !hecho.repeated, repetido: hecho.repeated, cambios: Object.keys(campos) };
      }
      const datos = await leer(ctx.tx, e.area);
      const t = tituloDe(datos.titulos, titulo);
      if (!Object.keys(campos).length && !quitar.length) throw new DomainError("invalido", "no cambias nada: manda al menos un campo");
      const patch = { ...campos, ...Object.fromEntries(quitar.map((k) => [k, null])) };
      const hecho = await cambia(ctx.tx, datos, "titulos", t.id, version ?? t.version, patch, razon);
      return { titulo: t.id, version: hecho.record.version, creado: false, repetido: false, cambios: Object.keys(patch) };
    },
  }),

  defineAction({
    id: "ver.anotar_rato",
    descripcion:
      "Un toque de avance que deja un rato con fecha y minutos. En una serie sube el capítulo (o, con «nueva_temporada», empieza la siguiente en el 1) y suma los minutos del capítulo (los del título o 45), o los que mandes; en un juego pide «minutos»; en una película la marca terminada (100 minutos si no dices otros). El título pasa a «Viendo» si estaba por ver, en pausa o dejado, y a «Terminado» con «terminado: true». Responde su avance y lo que lleva.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      titulo: tituloRef,
      minutos: minutos.optional().describe("Obligatorio en un juego. En una serie, por capítulo (por omisión los del título o 45); en una película, 100."),
      capitulos: z.number().int().min(1).max(50).default(1).describe("Cuántos capítulos de una serie se vieron."),
      nueva_temporada: z.boolean().default(false).describe("Una serie: pasa a la temporada siguiente, capítulo 1."),
      terminado: z.boolean().optional().describe("true: queda «Terminado»."),
      fecha: fecha.optional(),
      motivo,
      huella,
      prueba,
    }),
    salida: z.object({ rato: id, titulo: id, version: z.number().int(), repetido: z.boolean(), minutos: z.number().int(), fecha: z.string(), estado: z.string(), temporada: z.number().int().nullable(), capitulo: z.number().int().nullable(), minutos_total: z.number().int(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, titulo: "Dark", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const previo = tituloDe((await leer(ctx.tx, e.area)).titulos, e.titulo);
      await candado(ctx, `ver:titulo:${previo.id}`);
      const datos = await leer(ctx.tx, e.area);
      const t = datos.titulos.find((x) => x.id === previo.id)!;
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const d = t.d;
      let min = e.minutos;
      let avance: { temporada: number; capitulo: number } | null = null;
      if (d.tipo === "Serie") {
        avance = siguienteAvance(d, { capitulos: e.capitulos, nuevaTemporada: e.nueva_temporada });
        min ??= (d.minutos_capitulo ?? MINUTOS_CAPITULO) * (e.nueva_temporada ? 1 : e.capitulos);
      } else if (d.tipo === "Película") min ??= MINUTOS_PELICULA;
      else if (min === undefined) throw new DomainError("invalido", "un juego pide los «minutos» que jugaste");
      const termina = e.terminado === true || d.tipo === "Película";
      const estado = termina ? "Terminado" : ["Quiero ver", "En pausa", "Lo dejé"].includes(d.estado) ? "Viendo" : d.estado;
      const hecho = await alta(ctx.tx, datos, "ratos", { titulo: t.id, fecha: dia, minutos: min, ...(avance ?? {}) }, e.motivo, { huella: e.huella });
      let version = t.version;
      if (!hecho.repeated) {
        const patch = { tocado: dia > (d.tocado ?? "") ? dia : d.tocado, estado, ...(avance ?? {}) };
        version = (await cambia(ctx.tx, datos, "titulos", t.id, t.version, patch, e.motivo)).record.version;
      }
      const antes = datos.ratos.filter((r) => r.d.titulo === t.id).reduce((a, r) => a + r.d.minutos, 0);
      return { rato: hecho.recordId, titulo: t.id, version, repetido: hecho.repeated, minutos: min, fecha: dia, estado, temporada: avance?.temporada ?? d.temporada, capitulo: avance?.capitulo ?? d.capitulo, minutos_total: antes + (hecho.repeated ? 0 : min) };
    },
  }),

  defineAction({
    id: "ver.archivar_titulo",
    descripcion: "Archiva un título con todos sus ratos en un solo «lote»: «deshacer_carga» con ese lote lo devuelve entero. Nada se borra.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, titulo: tituloRef, motivo, prueba }),
    salida: z.object({ titulo: id, archivados: z.number().int(), lote: id, ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, titulo: "Dark", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const previo = tituloDe((await leer(ctx.tx, e.area)).titulos, e.titulo);
      await ctx.tx.query("select id from records where id = $1 for update", [previo.id]);
      const datos = await leer(ctx.tx, e.area);
      const t = datos.titulos.find((x) => x.id === previo.id);
      if (!t) throw new DomainError("no_existe", "ese título ya está archivado");
      const lote = randomUUID();
      const ratos = datos.ratos.filter((x) => x.d.titulo === t.id);
      for (const r of ratos) await archiva(ctx.tx, datos, "ratos", r.id, r.version, e.motivo, lote);
      await archiva(ctx.tx, datos, "titulos", t.id, t.version, e.motivo, lote);
      return { titulo: t.id, archivados: ratos.length + 1, lote };
    },
  }),

  defineAction({
    id: "ver.juegos_comprados",
    descripcion: "Lo que se marcó como comprado en «Por comprar» (de las áreas que la persona puede ver) y aún no está en esta área, lo más reciente primero (hasta 40). La persona dice cuáles son juegos: Ver y jugar no lo adivina. Con «traer_juego» pasa a sus títulos.",
    permiso: "leer",
    entrada: z.strictObject({ area }),
    salida: z.object({ comprados: z.array(z.object({ deseado: id, area: id, cosa: z.string(), comprado_el: z.string().nullable() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { rows } = await ctx.tx.query(
        `select r.id, r.area_id, r.data from records r join collections c on c.id = r.collection_id
          where c.owner_module = 'deseados' and c.key = 'deseados' and not c.archived and not r.archived and r.data->>'estado' = 'Comprado'
            and not exists (select 1 from records l join collections lc on lc.id = l.collection_id where lc.area_id = $1 and lc.key = 'titulos' and lc.owner_module = 'ver' and not l.archived and l.data->>'deseado' = r.id::text)
          order by r.data->>'comprado_el' desc nulls last, r.id desc limit 40`,
        [e.area],
      );
      return { comprados: rows.map((r) => ({ deseado: r.id as string, area: r.area_id as string, cosa: String(r.data.cosa ?? ""), comprado_el: typeof r.data.comprado_el === "string" ? r.data.comprado_el : null })) };
    },
  }),

  defineAction({
    id: "ver.traer_juego",
    descripcion: "Pasa a Ver y jugar un juego que se compró en «Por comprar»: crea el título (tipo Juego, estado «Quiero ver») con el nombre que se diga (por omisión, lo que se compró) y lo deja ligado a ese renglón. Si ya se había traído, no lo repite. No cambia nada en «Por comprar».",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, deseado: id, nombre: z.string().trim().min(1).max(120).optional(), plataforma: plataforma.optional(), motivo, prueba }),
    salida: z.object({ titulo: id, version: z.number().int(), creado: z.boolean(), repetido: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, deseado: e.registro, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const compra = (await ctx.tx.query("select r.data from records r join collections c on c.id = r.collection_id where r.id = $1 and c.owner_module = 'deseados' and c.key = 'deseados' and not r.archived", [e.deseado])).rows[0];
      if (!compra) throw new DomainError("no_existe", "ese renglón de «Por comprar» no existe o no lo puedes ver");
      if (compra.data.estado !== "Comprado") throw new DomainError("invalido", `«${compra.data.cosa}» aún no está marcado como comprado`);
      await candado(ctx, `ver:deseado:${e.area}:${e.deseado}`);
      const datos = await leer(ctx.tx, e.area);
      const ya = datos.titulos.find((t) => t.d.deseado === e.deseado);
      if (ya) return { titulo: ya.id, version: ya.version, creado: false, repetido: true };
      const hecho = await alta(ctx.tx, datos, "titulos", { nombre: e.nombre ?? String(compra.data.cosa).slice(0, 120), tipo: "Juego", estado: "Quiero ver", deseado: e.deseado, ...(e.plataforma ? { plataforma: e.plataforma } : {}) }, e.motivo);
      return { titulo: hecho.recordId, version: hecho.record.version, creado: true, repetido: false };
    },
  }),
];
