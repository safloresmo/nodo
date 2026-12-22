import { DomainError, PRESENTACIONES, aBase, claveDeIngrediente, esEnlaceHttps, fraseDePrecio, ingredienteTexto, normalizeConcept, pesosToCents, revisarReceta } from "@nodo/core";
import { createArea, updateArea } from "@nodo/db";
import { type ActionContext, type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { cargarPrecios, costoDe, lineaDeCosto, todoLoSinContar } from "./costo.ts";
import { type Ingrediente, escalarIngredientes, texto } from "./escalar.ts";

// Las acciones del Recetario (docs/adr/0015-recetario-publico.md). Las recetas no son registros: viven en tablas propias con su
// seguridad por filas (migración 0045), así que aquí no hay libro ni motivo. Las respuestas dan nombres (de la receta y de su autor);
// el id de una receta va solo para pedirla otra vez o para seguir una lista.

export const base = { id: "recetario", version: 1, colecciones: {}, tableros: () => [] };

const PAGINA = 24;
/** Con el tope de precio se revisan hasta tantas recetas por página (el costo se calcula al leer, no en la base). */
const BARRIDO = 400;
const TIPOS = ["desayuno", "comida", "cena", "postre", "botana", "bebida"] as const;
const DIFICULTADES = ["facil", "media", "dificil"] as const;
const MOTIVOS = ["spam", "ofensivo", "no_es_receta", "otro"] as const;

const id = z.uuid();
const recetaRef = z.string().trim().min(1).max(200).describe("La receta: su nombre (sin importar mayúsculas ni acentos) o su id.");
const ingrediente = z.strictObject({
  cantidad: z.number().min(0).max(100000).nullish().describe("Cuánto, para las porciones de la receta."),
  unidad: z.string().trim().min(1).max(30).nullish().describe("«taza», «cucharada», «pieza», «g»…"),
  nombre: z.string().trim().min(1).max(120),
});
const campos = {
  nombre: z.string().trim().min(1).max(120),
  tipo_comida: z.enum(TIPOS),
  porciones: z.number().int().min(1).max(100),
  minutos_preparacion: z.number().int().min(0).max(1440),
  minutos_coccion: z.number().int().min(0).max(1440),
  dificultad: z.enum(DIFICULTADES),
  cocina: z.string().trim().min(1).max(60).nullable().describe("Tipo de cocina: «mexicana», «italiana»…"),
  etiquetas: z.array(z.string().trim().min(1).max(40)).max(12),
  ingredientes: z.array(ingrediente).max(60),
  pasos: z.array(z.string().trim().min(1).max(1000)).max(40),
  fuente_nombre: z.string().trim().min(1).max(120).nullable().describe("De dónde salió la receta si no es tuya: el nombre del sitio, libro o persona. Si la tomaste de otra parte, dale crédito aquí. Con null se quita."),
  fuente_url: z.string().trim().max(500).refine(esEnlaceHttps, "el enlace de la fuente debe ser una dirección https").nullable().describe("Enlace https a la receta original; solo con fuente_nombre. Con null se quita."),
  fuente_licencia: z.string().trim().min(1).max(60).nullable().describe("Licencia de la receta original, corta («CC BY 4.0»); solo con fuente_nombre. Con null se quita."),
};
const parciales = Object.fromEntries(Object.entries(campos).map(([k, s]) => [k, s.optional()])) as { [K in keyof typeof campos]: z.ZodOptional<(typeof campos)[K]> };
const fotoUrl = z.string().trim().max(2000).regex(/^https:\/\//, "la foto debe ser una dirección https").describe("Dirección https de la foto: se baja en segundo plano, no al instante.");
/** El enlace o la licencia no se guardan sin el nombre de la fuente. */
function validarFuente(nombre: string | null, url: string | null, licencia: string | null): void {
  if (!nombre && (url || licencia)) throw new DomainError("invalido", "el enlace o la licencia necesitan el nombre de la fuente (fuente_nombre)");
}
const salidaLibre = z.record(z.string(), z.unknown());

/** El área de Recetario de la persona (o de la llave) con ese nivel mínimo; sin ella, el Recetario no está agregado. */
const delRecetario = async ({ tx }: ActionContext): Promise<string | null> =>
  (await tx.query("select a.id from areas a where a.module = 'recetario' and not a.archived and app.can(a.id, 'read') order by a.created_at limit 1")).rows[0]?.id ?? null;

async function soloAdmin(tx: ActionContext["tx"]): Promise<void> {
  if (!(await tx.query("select app.es_admin_instalacion() as ok")).rows[0].ok) throw new DomainError("sin_permiso", "esta acción es solo de quien administra la instalación");
}

type Fila = Record<string, any>;

/** Una receta por id o por nombre. `propia`: solo las del autor; `archivada`: pide una archivada o una viva (por omisión, una viva si la hay). */
async function receta(ctx: ActionContext, ref: string, o: { propia?: boolean; archivada?: boolean } = {}): Promise<Fila> {
  const porId = z.uuid().safeParse(ref).success;
  const { rows } = await ctx.tx.query(
    `select * from recetas r where ${porId ? "r.id = $1" : "app.sin_acentos(btrim(r.nombre)) = app.sin_acentos(btrim($1))"}
       and ($2::boolean is not true or r.autor_id = app.user_id()) and ($3::boolean is null or r.archivada = $3) and (not r.archivada or r.autor_id = app.user_id())
     order by r.archivada, r.id desc limit 6`,
    [ref, o.propia ?? null, o.archivada ?? null],
  );
  if (!rows.length) throw new DomainError("no_existe", `no hay ${o.propia ? "una receta tuya" : "una receta"} «${ref}»`);
  if (rows.length > 1 && !porId && !o.propia) {
    const quienes = await Promise.all(rows.map(async (r) => `${r.nombre} de ${(await autor(ctx, r.autor_id)) ?? "alguien"} (${r.id})`));
    throw new DomainError("invalido", `hay varias recetas con ese nombre: ${quienes.join("; ")}. Pídela por su id.`);
  }
  return rows[0];
}

const autor = async (ctx: ActionContext, usuario: string): Promise<string | null> => (await ctx.tx.query("select nombre from app.autor_de_receta($1)", [usuario])).rows[0]?.nombre ?? null;

/** Encola la bajada de la foto (el proceso de trabajos la valida y la guarda); una dirección que no sirve se avisa aquí. */
async function pedirFoto(tx: ActionContext["tx"], receta: string, url: string): Promise<void> {
  const estado = (await tx.query("select app.receta_foto_pedir($1, $2) as estado", [receta, url])).rows[0].estado as string;
  if (estado === "invalida") throw new DomainError("invalido", "la foto debe ser una dirección https");
  if (estado === "tope") throw new DomainError("invalido", "se pidieron demasiadas fotos en esta hora (el máximo es 60); prueba más tarde");
  if (estado !== "ok") throw new DomainError("sin_permiso", "no se pudo pedir la foto de esa receta");
}

const total = (r: Fila): number => r.minutos_preparacion + r.minutos_coccion;
const resumenDe = (r: Fila) => ({
  id: r.id,
  nombre: r.nombre,
  autor: r.autor ?? null,
  tipo_comida: r.tipo_comida,
  cocina: r.cocina,
  porciones: r.porciones,
  minutos_total: total(r),
  dificultad: r.dificultad,
  etiquetas: r.etiquetas,
  guardadas: r.guardadas,
  guardada: r.guardada ?? false,
  mia: r.mia ?? false,
  con_foto: r.foto_huella !== null,
  archivada: r.archivada,
  version: r.version,
});

export function accionesRecetario(casa: ActionDef[] = []): ActionDef[] {
  const anadirAlSuper = casa.find((a) => a.id === "casa.anadir_al_super");
  return [
    defineAction({
      id: "recetario.agregar_recetario",
      descripcion: "Agrega el Recetario público al espacio de la persona: crea su área y la hace miembro, con lo que ve las recetas de todos y puede subir las suyas. Solo personas.",
      permiso: "definicion",
      agentes: false,
      entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Recetario") }),
      salida: z.object({ area: id, ya_estaba: z.boolean() }),
      espacio: async (_, e) => e.espacio,
      ejemplo: (e) => ({ espacio: e.espacio }),
      async ejecutar({ tx, userId }, e) {
        const miembro = await tx.query("insert into recetario_miembros (user_id) values ($1) on conflict do nothing", [userId]);
        const previa = (await tx.query("select id, version, archived from areas where workspace_id = $1 and module = 'recetario' order by archived, created_at limit 1", [e.espacio])).rows[0];
        if (previa && !previa.archived) return { area: previa.id as string, ya_estaba: miembro.rowCount === 0 };
        const razon = "agregar el Recetario";
        if (previa) await updateArea(tx, { areaId: previa.id, version: previa.version, reason: razon, archived: false });
        else return { area: (await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: razon })).id, ya_estaba: false };
        return { area: previa.id as string, ya_estaba: false };
      },
    }),

    defineAction({
      id: "recetario.quitar_recetario",
      descripcion: "Quita el Recetario de la persona: archiva su área y borra solo su pertenencia. Sus recetas siguen publicadas hasta que las archive, y sus favoritos se conservan por si vuelve. Solo personas.",
      permiso: "definicion",
      agentes: false,
      entrada: z.strictObject({}),
      salida: z.object({ quitado: z.literal(true) }),
      area: delRecetario,
      ejemplo: () => ({}),
      async ejecutar({ tx, userId }) {
        const a = (await tx.query("select id, version from areas where module = 'recetario' and not archived and app.can(id, 'define') order by created_at limit 1")).rows[0];
        if (a) await updateArea(tx, { areaId: a.id, version: a.version, reason: "quitar el Recetario", archived: true });
        await tx.query("delete from recetario_miembros where user_id = $1", [userId]);
        return { quitado: true as const };
      },
    }),

    defineAction({
      id: "recetario.buscar_recetas",
      descripcion: `Busca en el Recetario público (las recetas de todos sus miembros), de ${PAGINA} en ${PAGINA}. Filtros: texto, tiempo total, tipo de comida, cocina e ingredientes (deben estar todos, sin importar acentos ni mayúsculas). Orden: recientes, rápidas o más guardadas. «pestana»: todas, guardadas (las tuyas) o mias. Para la siguiente página manda «despues» con el id de la última receta que viste. Con «con_ingredientes» cada receta trae además «ingredientes»: solo los nombres, en la misma consulta.`,
      permiso: "leer",
      entrada: z.strictObject({
        texto: z.string().trim().min(1).max(200).optional(),
        tiempo: z.enum(["hasta_15", "hasta_30", "hasta_60", "mas_de_60"]).optional(),
        tipo_comida: z.enum(TIPOS).optional(),
        cocina: z.string().trim().min(1).max(60).optional(),
        ingredientes: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
        orden: z.enum(["recientes", "rapidas", "guardadas"]).default("recientes"),
        pestana: z.enum(["todas", "guardadas", "mias"]).default("todas"),
        despues: id.optional().describe("El id de la última receta de la página anterior."),
        con_ingredientes: z.boolean().optional().describe("Agrega a cada receta los nombres de sus ingredientes."),
        con_costo: z.boolean().optional().describe("Agrega a cada receta «costo»: lo que cuesta por porción con TUS precios (los de Recetario y los de tu súper de Casa); solo con los precios de quien pregunta, null sin ninguno."),
        hasta_por_porcion: z.union([z.number(), z.string()]).optional().describe("Solo recetas que cuestan hasta esto (pesos) por porción con tus precios. Cuenta solo las que tienen todos los precios; implica «con_costo»."),
      }),
      salida: z.object({ recetas: z.array(salidaLibre), siguiente: id.nullable() }),
      area: delRecetario,
      ejemplo: () => ({ texto: "arroz" }),
      async ejecutar({ tx }, e) {
        const tope = e.hasta_por_porcion === undefined ? null : pesosToCents(e.hasta_por_porcion);
        if (e.hasta_por_porcion !== undefined && (tope === null || tope < 0)) throw new DomainError("invalido", "«hasta_por_porcion» es una cantidad en pesos, como 25 o 25.50");
        const p: unknown[] = [];
        const v = (x: unknown) => `$${p.push(x)}`;
        const donde: string[] = [e.pestana === "mias" ? "r.autor_id = app.user_id()" : "not r.archivada"];
        if (e.pestana === "guardadas") donde.push("f.user_id is not null");
        if (e.texto) donde.push(`r.busqueda @@ websearch_to_tsquery('spanish', app.sin_acentos(${v(e.texto)}))`);
        if (e.tipo_comida) donde.push(`r.tipo_comida = ${v(e.tipo_comida)}`);
        if (e.cocina) donde.push(`app.sin_acentos(r.cocina) = app.sin_acentos(${v(e.cocina)})`);
        for (const i of e.ingredientes ?? []) donde.push(`exists (select 1 from jsonb_array_elements(r.ingredientes) x where position(app.sin_acentos(${v(i)}) in app.sin_acentos(x ->> 'nombre')) > 0)`);
        const t = "(r.minutos_preparacion + r.minutos_coccion)";
        if (e.tiempo) donde.push({ hasta_15: `${t} <= 15`, hasta_30: `${t} <= 30`, hasta_60: `${t} <= 60`, mas_de_60: `${t} > 60` }[e.tiempo]);
        const orden = { recientes: "r.id desc", rapidas: `${t} asc, r.id desc`, guardadas: "r.guardadas desc, r.id desc" }[e.orden];
        if (e.despues) {
          const u = (await tx.query("select (minutos_preparacion + minutos_coccion) as t, guardadas as g from recetas where id = $1", [e.despues])).rows[0];
          if (!u) throw new DomainError("no_existe", "esa receta ya no está: pide la lista desde el principio");
          const idp = v(e.despues);
          if (e.orden === "recientes") donde.push(`r.id < ${idp}`);
          else if (e.orden === "rapidas") donde.push(`(${t} > ${v(u.t)} or (${t} = $${p.length} and r.id < ${idp}))`);
          else donde.push(`(r.guardadas < ${v(u.g)} or (r.guardadas = $${p.length} and r.id < ${idp}))`);
        }
        const { rows } = await tx.query(
          `with pagina as (
             select r.*, (f.user_id is not null) as guardada, (r.autor_id = app.user_id()) as mia
             from recetas r left join recetas_favoritas f on f.receta_id = r.id and f.user_id = app.user_id()
             where ${donde.join(" and ")} order by ${orden} limit ${tope === null ? PAGINA + 1 : BARRIDO})
           select pagina.*, a.nombre as autor from pagina left join lateral app.autor_de_receta(pagina.autor_id) a on true order by ${orden.replaceAll("r.", "pagina.").replace("recetas", "pagina")}`,
          p,
        );
        const costos = e.con_costo || tope !== null ? await cargarPrecios(tx) : null;
        const omitidos = costos ? await todoLoSinContar(tx) : null;
        const conCosto = await Promise.all(
          rows.map(async (r) => {
            if (!costos) return { r, costo: null };
            const { costo } = await costoDe(tx, r as { id: string; porciones: number; ingredientes: Ingrediente[] }, undefined, costos, omitidos!.get(r.id) ?? new Set());
            return { r, costo };
          }),
        );
        // con tope solo cuentan las recetas con todos sus precios; si el barrido se llenó y no alcanzó, se sigue desde donde quedó
        const buenas = tope === null ? conCosto : conCosto.filter((x) => x.costo!.completo && x.costo!.por_porcion_centavos! <= tope);
        const hay = tope === null ? rows.length > PAGINA : buenas.length > PAGINA || rows.length === BARRIDO;
        const vistas = buenas.slice(0, PAGINA);
        const ultimo = buenas.length > PAGINA ? vistas.at(-1)!.r : rows.at(-1);
        return {
          recetas: vistas.map(({ r, costo }) => ({
            ...resumenDe(r),
            ...(e.con_ingredientes ? { ingredientes: (r.ingredientes as { nombre: string }[]).map((i) => i.nombre) } : {}),
            ...(costo ? { costo: { por_porcion_centavos: costo.por_porcion_centavos, completo: costo.completo, faltan: costo.faltan, con_precio: costo.con_precio } } : {}),
          })),
          siguiente: hay && ultimo ? (ultimo.id as string) : null,
        };
      },
    }),

    defineAction({
      id: "recetario.ver_receta",
      descripcion: "Una receta completa, con su autor, ingredientes, pasos y tiempos. «autor» es quien la subió: si trae fuente_nombre (con fuente_url y fuente_licencia, que pueden ser null), la receta es de esa fuente y al citarla hay que darle el crédito a ella. Con «porciones» escala las cantidades (la receta no cambia): tazas y cucharadas en cuartos, piezas en medios, lo demás a 2 decimales.",
      permiso: "leer",
      entrada: z.strictObject({ receta: recetaRef, porciones: z.number().int().min(1).max(100).optional() }),
      salida: salidaLibre,
      area: delRecetario,
      ejemplo: () => ({ receta: "Arroz con pollo", porciones: 6 }),
      async ejecutar(ctx, e) {
        const r = await receta(ctx, e.receta);
        const [a, mia] = [await autor(ctx, r.autor_id), r.autor_id === ctx.userId];
        const guardada = (await ctx.tx.query("select 1 from recetas_favoritas where receta_id = $1 and user_id = app.user_id()", [r.id])).rowCount === 1;
        const porciones = e.porciones ?? r.porciones;
        const ingredientes = escalarIngredientes(r.ingredientes as Ingrediente[], r.porciones, porciones).map((i) => ({ ...i, texto: ingredienteTexto(i) }));
        return {
          ...resumenDe({ ...r, autor: a, mia, guardada }),
          minutos_preparacion: r.minutos_preparacion,
          minutos_coccion: r.minutos_coccion,
          fuente_nombre: r.fuente_nombre,
          fuente_url: r.fuente_url,
          fuente_licencia: r.fuente_licencia,
          porciones_originales: r.porciones,
          porciones,
          ingredientes,
          pasos: r.pasos,
        };
      },
    }),

    defineAction({
      id: "recetario.subir_receta",
      descripcion: "Publica una receta en el Recetario. Todos sus miembros la ven; solo quien la sube la edita o la archiva. Si la receta es de otra persona o de un sitio, pon su nombre en fuente_nombre y, si la tienes, su enlace https (fuente_url) y su licencia (fuente_licencia, p. ej. «CC BY 4.0»): la ficha los muestra y quien la sube no figura como creador. La foto se sube aparte, desde la aplicación.",
      permiso: "datos",
      entrada: z.strictObject({ ...campos, porciones: campos.porciones.default(4), minutos_preparacion: campos.minutos_preparacion.default(0), minutos_coccion: campos.minutos_coccion.default(0), dificultad: campos.dificultad.default("facil"), cocina: campos.cocina.default(null), etiquetas: campos.etiquetas.default([]), fuente_nombre: campos.fuente_nombre.default(null), fuente_url: campos.fuente_url.default(null), fuente_licencia: campos.fuente_licencia.default(null), ingredientes: campos.ingredientes.min(1), pasos: campos.pasos.min(1), foto_url: fotoUrl.optional() }),
      salida: z.object({ id, nombre: z.string(), version: z.number().int() }),
      area: delRecetario,
      ejemplo: () => ({ nombre: "Arroz con pollo", tipo_comida: "comida" as const, ingredientes: [{ cantidad: 2, unidad: "taza", nombre: "arroz" }], pasos: ["Cocer el arroz."] }),
      async ejecutar({ tx, userId }, e) {
        validarFuente(e.fuente_nombre, e.fuente_url, e.fuente_licencia);
        const { rows } = await tx.query(
          "insert into recetas (autor_id, nombre, tipo_comida, porciones, minutos_preparacion, minutos_coccion, dificultad, cocina, etiquetas, ingredientes, pasos, fuente_nombre, fuente_url, fuente_licencia) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id, nombre, version",
          [userId, e.nombre, e.tipo_comida, e.porciones, e.minutos_preparacion, e.minutos_coccion, e.dificultad, e.cocina, e.etiquetas, JSON.stringify(e.ingredientes), JSON.stringify(e.pasos), e.fuente_nombre, e.fuente_url, e.fuente_licencia],
        );
        if (e.foto_url) await pedirFoto(tx, rows[0].id, e.foto_url);
        return rows[0];
      },
    }),

    defineAction({
      id: "recetario.cambiar_receta",
      descripcion: "Cambia una receta tuya: manda solo lo que cambia (con null en fuente_nombre, fuente_url o fuente_licencia se quita esa parte de la fuente; el enlace y la licencia no se guardan sin el nombre). Con «version» (la que leíste), si otra edición se adelantó responde «conflicto».",
      permiso: "datos",
      entrada: z.strictObject({ receta: recetaRef, version: z.number().int().positive().optional(), ...parciales, foto_url: fotoUrl.optional() }),
      salida: z.object({ id, nombre: z.string(), version: z.number().int() }),
      area: delRecetario,
      ejemplo: () => ({ receta: "Arroz con pollo", porciones: 6 }),
      async ejecutar(ctx, e) {
        const r = await receta(ctx, e.receta, { propia: true, archivada: false });
        if (e.version !== undefined && e.version !== r.version) throw new DomainError("conflicto", `la receta cambió: va en la versión ${r.version} y leíste la ${e.version}. Léela otra vez.`, { version: r.version });
        const cambios = (Object.keys(campos) as (keyof typeof campos)[]).filter((k) => e[k] !== undefined);
        if (!cambios.length && !e.foto_url) throw new DomainError("invalido", "no mandaste nada que cambiar");
        const quedan = (k: "fuente_nombre" | "fuente_url" | "fuente_licencia") => (e[k] === undefined ? r[k] : e[k]);
        validarFuente(quedan("fuente_nombre"), quedan("fuente_url"), quedan("fuente_licencia"));
        const valor = (k: string) => (k === "ingredientes" || k === "pasos" ? JSON.stringify((e as Fila)[k]) : (e as Fila)[k]);
        const { rows } = cambios.length
          ? await ctx.tx.query(`update recetas set ${cambios.map((k, i) => `${k} = $${i + 2}`).join(", ")} where id = $1 returning id, nombre, version`, [r.id, ...cambios.map(valor)])
          : { rows: [{ id: r.id, nombre: r.nombre, version: r.version }] };
        if (e.foto_url) await pedirFoto(ctx.tx, r.id, e.foto_url);
        return rows[0];
      },
    }),

    ...(["archivar", "restaurar"] as const).map((que) =>
      defineAction({
        id: `recetario.${que}_receta`,
        descripcion: que === "archivar" ? "Archiva una receta tuya: deja de verla el resto (nada se borra) y puedes restaurarla." : "Restaura una receta tuya archivada: vuelve a verla todo el Recetario.",
        permiso: "datos",
        entrada: z.strictObject({ receta: recetaRef }),
        salida: z.object({ id, nombre: z.string(), archivada: z.boolean() }),
        area: delRecetario,
        ejemplo: () => ({ receta: "Arroz con pollo" }),
        async ejecutar(ctx, e) {
          const r = await receta(ctx, e.receta, { propia: true, archivada: que === "restaurar" });
          const { rows } = await ctx.tx.query("update recetas set archivada = $2 where id = $1 returning id, nombre, archivada", [r.id, que === "archivar"]);
          return rows[0];
        },
      }),
    ),

    defineAction({
      id: "recetario.guardar_receta",
      descripcion: "Pone una receta en tus favoritos o, con «guardada: false», la quita. Los favoritos son solo tuyos.",
      permiso: "datos",
      entrada: z.strictObject({ receta: recetaRef, guardada: z.boolean().default(true) }),
      salida: z.object({ nombre: z.string(), guardada: z.boolean() }),
      area: delRecetario,
      ejemplo: () => ({ receta: "Arroz con pollo" }),
      async ejecutar(ctx, e) {
        const r = await receta(ctx, e.receta);
        if (e.guardada) await ctx.tx.query("insert into recetas_favoritas (user_id, receta_id) values ($1, $2) on conflict do nothing", [ctx.userId, r.id]);
        else await ctx.tx.query("delete from recetas_favoritas where user_id = $1 and receta_id = $2", [ctx.userId, r.id]);
        return { nombre: r.nombre, guardada: e.guardada };
      },
    }),

    defineAction({
      id: "recetario.receta_al_super",
      descripcion: "Añade ingredientes de una receta a la lista del súper de tu área de Casa (con las cantidades escaladas a «porciones»). Cada agregado dice su cantidad, su unidad y su «texto» («1/2 cebolla»), ya escalados. Sin «ingredientes», todos; lo que ya está sin comprar no se repite. Pide permiso de «datos» en Casa.",
      permiso: "datos",
      entrada: z.strictObject({
        receta: recetaRef,
        porciones: z.number().int().min(1).max(100).optional(),
        ingredientes: z.array(z.string().trim().min(1).max(120)).max(60).optional().describe("Los nombres de los ingredientes que faltan."),
        casa: id.optional().describe("El área de Casa; sin ella, la tuya."),
        prueba: camposDeDinero.prueba,
      }),
      salida: z.object({ receta: z.string(), agregados: z.array(z.object({ ingrediente: z.string(), cantidad: z.number().nullable(), unidad: z.string().nullable(), texto: z.string(), repetido: z.boolean() })) }),
      area: delRecetario,
      ejemplo: () => ({ receta: "Arroz con pollo", ingredientes: ["arroz"] }),
      async ejecutar(ctx, e) {
        if (!anadirAlSuper?.ejecutar) throw new DomainError("no_disponible", "este servidor no tiene Casa: no hay lista del súper a la que añadir");
        const casaArea = (await ctx.tx.query("select a.id from areas a where a.module = 'casa' and not a.archived and ($1::uuid is null or a.id = $1) and app.can(a.id, 'write') order by a.created_at limit 1", [e.casa ?? null])).rows[0]?.id as string | undefined;
        if (!casaArea) throw new DomainError("sin_permiso", "no tienes un área de Casa en la que puedas escribir");
        const r = await receta(ctx, e.receta);
        const quiero = e.ingredientes?.map((n) => normalizeConcept(n));
        const todos = escalarIngredientes(r.ingredientes as Ingrediente[], r.porciones, e.porciones ?? r.porciones);
        // un nombre pedido que coincide exacto con un ingrediente elige solo ese («ajo» no trae «ajo en polvo»); sin exacto, vale la coincidencia parcial
        const elegidos = new Set<Ingrediente>();
        for (const q of quiero ?? []) {
          const exactos = todos.filter((i) => normalizeConcept(i.nombre) === q);
          for (const i of exactos.length ? exactos : todos.filter((i) => normalizeConcept(i.nombre).includes(q))) elegidos.add(i);
        }
        const lista = quiero ? todos.filter((i) => elegidos.has(i)) : todos;
        if (!lista.length) throw new DomainError("no_existe", "ninguno de esos ingredientes está en la receta");
        const agregados: { ingrediente: string; cantidad: number | null; unidad: string | null; texto: string; repetido: boolean }[] = [];
        // las colecciones del súper son del módulo Casa: su acción corre con su nombre y aquí se restituye el de Recetario
        await ctx.tx.query("select set_config('nodo.module', 'casa', true)");
        try {
          for (const i of lista) {
            const entrada = anadirAlSuper.entrada.parse({ area: casaArea, cosa: i.nombre, ...(texto(i) ? { cantidad: texto(i).slice(0, 60) } : {}), nota: `Para «${r.nombre}»`.slice(0, 500), motivo: `ingredientes de la receta «${r.nombre}»`, prueba: e.prueba });
            const hecho = (await anadirAlSuper.ejecutar(ctx, entrada)) as { repetido: boolean };
            agregados.push({ ingrediente: i.nombre, cantidad: i.cantidad ?? null, unidad: i.unidad ?? null, texto: ingredienteTexto(i), repetido: hecho.repetido });
          }
        } finally {
          await ctx.tx.query("select set_config('nodo.module', 'recetario', true)");
        }
        return { receta: r.nombre, agregados };
      },
    }),

    defineAction({
      id: "recetario.costo_receta",
      descripcion: "Lo que cuesta cocinar una receta con TUS precios: el total, el costo por porción y cada ingrediente con su precio, de dónde salió (lo anotaste en el Recetario o es de tu súper de Casa) y de cuándo. Con «porciones» las cantidades se escalan. Si faltan precios (o una unidad no se puede convertir, p. ej. tazas de un sólido que se compra por kilo) el total es «al menos» y dice cuántos faltan: nunca inventa un precio. Los precios son de cada persona y nadie ve los de otra, aunque la receta sea pública. Dinero en centavos.",
      permiso: "leer",
      entrada: z.strictObject({ receta: recetaRef, porciones: z.number().int().min(1).max(100).optional() }),
      salida: salidaLibre,
      area: delRecetario,
      ejemplo: () => ({ receta: "Arroz con pollo", porciones: 6 }),
      async ejecutar(ctx, e) {
        const r = await receta(ctx, e.receta);
        const { costo, ingredientes, porciones } = await costoDe(ctx.tx, r as { id: string; porciones: number; ingredientes: Ingrediente[] }, e.porciones, await cargarPrecios(ctx.tx));
        return {
          receta: r.nombre,
          porciones,
          porciones_originales: r.porciones,
          total_centavos: costo.total_centavos,
          por_porcion_centavos: costo.por_porcion_centavos,
          al_menos: !costo.completo && costo.con_precio > 0,
          completo: costo.completo,
          ingredientes_contados: costo.contados,
          con_precio: costo.con_precio,
          faltan: costo.faltan,
          ingredientes: costo.lineas.map((l) => lineaDeCosto(l, ingredientes[l.indice]!, ingredienteTexto(ingredientes[l.indice]!))),
        };
      },
    }),

    defineAction({
      id: "recetario.poner_precio",
      descripcion: `Anota lo que pagas por un ingrediente: «precio» en pesos por una presentación («por»: ${PRESENTACIONES.map((p) => p.id).join(", ")} o «unidad», que es la unidad de la receta: rama, diente…). Se convierte a lo que usa la receta (g, ml, piezas); de volumen a peso solo con equivalencias seguras: si no se puede, anota el precio por «unidad» o en la unidad de la receta. Vale para todas tus recetas con ese ingrediente, salvo con «solo_esta_receta». Es privado: nadie más lo ve. Volver a anotarlo lo reemplaza.`,
      permiso: "datos",
      entrada: z.strictObject({
        ingrediente: z.string().trim().min(1).max(120),
        precio: z.union([z.number(), z.string()]).describe("En pesos, p. ej. 50 o «32.50»."),
        por: z.enum(["kilo", "medio_kilo", "cuarto_kilo", "litro", "medio_litro", "docena", "pieza", "unidad"]).describe("«kilo», «docena»… o «unidad» (la unidad de la receta, con «unidad»)."),
        unidad: z.string().trim().min(1).max(30).optional().describe("Con por = «unidad»: la unidad del ingrediente en la receta («rama», «diente», «g»). Si mandas «receta» y el ingrediente está en ella, se toma de ahí."),
        receta: recetaRef.optional().describe("La receta de donde viene el ingrediente."),
        solo_esta_receta: z.boolean().default(false).describe("El precio solo vale en «receta»."),
      }),
      salida: z.object({ ingrediente: z.string(), precio: z.string(), solo_esta_receta: z.boolean() }),
      area: delRecetario,
      ejemplo: () => ({ ingrediente: "cebolla", precio: 40, por: "kilo" as const }),
      async ejecutar(ctx, e) {
        const centavos = pesosToCents(e.precio);
        if (centavos === null || centavos < 1 || centavos > 100_000_000) throw new DomainError("invalido", "el precio es una cantidad en pesos mayor que cero, como 50 o 32.50");
        if (e.solo_esta_receta && !e.receta) throw new DomainError("invalido", "«solo_esta_receta» necesita «receta»");
        const r = e.receta ? await receta(ctx, e.receta) : null;
        const clave = claveDeIngrediente(e.ingrediente);
        let cantidad = 1;
        let base: string;
        if (e.por === "unidad") {
          const enReceta = (r?.ingredientes as Ingrediente[] | undefined)?.find((i) => claveDeIngrediente(i.nombre) === clave);
          const unidad = e.unidad ?? enReceta?.unidad ?? null;
          base = aBase(1, unidad).base;
          if (!unidad && !enReceta) throw new DomainError("invalido", "con por = «unidad» di la «unidad» o la «receta» donde está el ingrediente");
        } else {
          const p = PRESENTACIONES.find((x) => x.id === e.por)!;
          [cantidad, base] = [p.cantidad, p.base];
        }
        const receta_id = e.solo_esta_receta ? r!.id : null;
        await ctx.tx.query("delete from recetas_precios where user_id = $1 and clave = $2 and receta_id is not distinct from $3", [ctx.userId, clave, receta_id]);
        await ctx.tx.query("insert into recetas_precios (user_id, clave, nombre, receta_id, centavos, cantidad, base) values ($1, $2, $3, $4, $5, $6, $7)", [ctx.userId, clave, e.ingrediente, receta_id, centavos, cantidad, base]);
        return { ingrediente: e.ingrediente, precio: fraseDePrecio({ centavos, cantidad, base }), solo_esta_receta: e.solo_esta_receta };
      },
    }),

    defineAction({
      id: "recetario.quitar_precio",
      descripcion: "Quita un precio que anotaste en el Recetario (el de todas tus recetas, o con «solo_esta_receta» el de una receta). No toca los precios de tu súper de Casa.",
      permiso: "datos",
      entrada: z.strictObject({ ingrediente: z.string().trim().min(1).max(120), receta: recetaRef.optional(), solo_esta_receta: z.boolean().default(false) }),
      salida: z.object({ quitados: z.number().int() }),
      area: delRecetario,
      ejemplo: () => ({ ingrediente: "cebolla" }),
      async ejecutar(ctx, e) {
        if (e.solo_esta_receta && !e.receta) throw new DomainError("invalido", "«solo_esta_receta» necesita «receta»");
        const r = e.receta ? await receta(ctx, e.receta) : null;
        const { rowCount } = await ctx.tx.query("delete from recetas_precios where user_id = $1 and clave = $2 and receta_id is not distinct from $3", [ctx.userId, claveDeIngrediente(e.ingrediente), e.solo_esta_receta ? r!.id : null]);
        return { quitados: rowCount ?? 0 };
      },
    }),

    defineAction({
      id: "recetario.no_contar",
      descripcion: "«No contarlo, ya lo tengo»: excluye un ingrediente del costo de esa receta (y no cuenta como precio que falta). Con «contar: true» vuelve a contarse. Es solo tuyo.",
      permiso: "datos",
      entrada: z.strictObject({ receta: recetaRef, ingrediente: z.string().trim().min(1).max(120), contar: z.boolean().default(false) }),
      salida: z.object({ ingrediente: z.string(), contado: z.boolean() }),
      area: delRecetario,
      ejemplo: () => ({ receta: "Arroz con pollo", ingrediente: "sal" }),
      async ejecutar(ctx, e) {
        const r = await receta(ctx, e.receta);
        const clave = claveDeIngrediente(e.ingrediente);
        if (!(r.ingredientes as Ingrediente[]).some((i) => claveDeIngrediente(i.nombre) === clave)) throw new DomainError("no_existe", `«${e.ingrediente}» no es un ingrediente de la receta`);
        if (e.contar) await ctx.tx.query("delete from recetas_sin_contar where user_id = $1 and receta_id = $2 and clave = $3", [ctx.userId, r.id, clave]);
        else await ctx.tx.query("insert into recetas_sin_contar (user_id, receta_id, clave) values ($1, $2, $3) on conflict do nothing", [ctx.userId, r.id, clave]);
        return { ingrediente: e.ingrediente, contado: e.contar };
      },
    }),

    defineAction({
      id: "recetario.validar_recetario",
      descripcion: "Revisa tus recetas y avisa, sin cambiar nada: qué ingredientes comunes (sal, aceite, agua, ajo…) aparecen en los pasos y no en la lista, y qué datos faltan (tipo de cocina, tiempos, foto). Solo tus recetas, nunca las de otras personas. Con «receta», solo esa.",
      permiso: "leer",
      entrada: z.strictObject({ receta: recetaRef.optional() }),
      salida: z.object({ revisadas: z.number().int(), avisos: z.array(z.object({ receta: id, nombre: z.string(), faltan_en_la_lista: z.array(z.string()), datos_vacios: z.array(z.string()) })) }),
      area: delRecetario,
      ejemplo: () => ({}),
      async ejecutar(ctx, e) {
        const propias = e.receta ? [await receta(ctx, e.receta, { propia: true, archivada: false })] : (await ctx.tx.query("select * from recetas where autor_id = app.user_id() and not archivada order by nombre limit 200")).rows;
        const avisos = propias.flatMap((r) => {
          const { faltan, vacios } = revisarReceta({ ingredientes: r.ingredientes, pasos: r.pasos, cocina: r.cocina, minutos_preparacion: r.minutos_preparacion, minutos_coccion: r.minutos_coccion, con_foto: r.foto_huella !== null });
          return faltan.length || vacios.length ? [{ receta: r.id as string, nombre: r.nombre as string, faltan_en_la_lista: faltan, datos_vacios: vacios }] : [];
        });
        return { revisadas: propias.length, avisos };
      },
    }),

    defineAction({
      id: "recetario.recetas_reportadas",
      descripcion: "Las recetas con reportes pendientes: nombre, autor, el motivo más repetido y cuántas personas la reportaron. Solo quien administra la instalación, nunca un agente.",
      permiso: "leer",
      agentes: false,
      entrada: z.strictObject({}),
      salida: z.object({ reportadas: z.array(z.object({ id, nombre: z.string(), autor: z.string(), motivo: z.string(), cuantos: z.number().int(), ultimo: z.string() })) }),
      ejemplo: () => ({}),
      async ejecutar({ tx }) {
        await soloAdmin(tx);
        const { rows } = await tx.query("select * from app.recetas_reportadas()");
        return { reportadas: rows.map((r) => ({ id: r.receta_id, nombre: r.nombre, autor: r.autor, motivo: r.motivo, cuantos: r.cuantos, ultimo: new Date(r.ultimo).toISOString() })) };
      },
    }),

    defineAction({
      id: "recetario.archivar_reportada",
      descripcion: "Archiva una receta reportada de otra persona: sus reportes quedan atendidos y la acción queda en la constancia de moderación. Solo quien administra la instalación, nunca un agente.",
      permiso: "datos",
      agentes: false,
      entrada: z.strictObject({ receta: id, motivo: z.string().trim().min(1).max(300) }),
      salida: z.object({ archivada: z.literal(true) }),
      ejemplo: () => ({ receta: "00000000-0000-4000-8000-000000000000", motivo: "spam" }),
      async ejecutar({ tx }, e) {
        await soloAdmin(tx);
        const estado = (await tx.query("select app.receta_archivar_por_reporte($1, $2) as estado", [e.receta, e.motivo])).rows[0].estado as string;
        if (estado !== "ok") throw new DomainError("no_existe", "esa receta ya no está o ya está archivada");
        return { archivada: true as const };
      },
    }),

    defineAction({
      id: "recetario.reportar_receta",
      descripcion: "Reporta una receta (spam, ofensiva, no es una receta u otro), con un texto opcional. Un reporte por persona y receta; quien administra la instalación recibe un aviso. La receta no se oculta sola.",
      permiso: "datos",
      entrada: z.strictObject({ receta: recetaRef, motivo: z.enum(MOTIVOS), detalle: z.string().trim().min(1).max(500).optional() }),
      salida: z.object({ nombre: z.string(), reportada: z.literal(true) }),
      area: delRecetario,
      ejemplo: () => ({ receta: "Arroz con pollo", motivo: "spam" as const }),
      async ejecutar(ctx, e) {
        const r = await receta(ctx, e.receta);
        const estado = (await ctx.tx.query("select app.receta_reportar($1, $2, $3) as estado", [r.id, e.motivo, e.detalle ?? null])).rows[0].estado as string;
        if (estado === "repetido") throw new DomainError("repetido", `ya reportaste «${r.nombre}»`);
        if (estado !== "ok") throw new DomainError("no_existe", "esa receta ya no está");
        return { nombre: r.nombre, reportada: true as const };
      },
    }),
  ];
}
