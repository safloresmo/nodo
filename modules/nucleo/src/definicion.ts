import { BLOCK_TYPES, type Source, bloquesDelPedido, catalog, coleccionesDelTablero, comprobarRespuesta, computeBlock, pedidoDeCalendario, presupuestoDeLectura, validateDashboard, ventanaDelPedido } from "@nodo/blocks";
import { DomainError, FIELD_TYPES, type FieldDef, type Schema, invalidoCon, isCalendarDate, orderedFields, problemasDeCambio, problemasDeEsquema, todayIn } from "@nodo/core";
import { createArea, createCollection, createDashboard, updateArea, updateCollection, updateDashboard } from "@nodo/db";
import { type ActionContext, type ActionDef, defineAction, ensayo } from "@nodo/plugin-sdk";
import { etiquetasDeRelaciones } from "./etiquetas.ts";
import { z } from "zod";
import { areaRef, coleccionRef, id, motivo, tableroRef, version } from "./comun.ts";
import { problemasDeRelaciones, revisarTableroEnArea } from "./revision.ts";

// Definir sin programar: áreas, colecciones y tableros, solo con acciones.

// Suelto a propósito: lo que sobra o falla lo dice `problemasDeEsquema` (core) con su ruta y su arreglo, todo junto.
const campo = z.looseObject({
  tipo: z.string().describe(`Uno de: ${FIELD_TYPES.join(", ")}. «relacion» apunta a otra colección del área (con «coleccion»); «lista» guarda una lista de textos; «enlace», una dirección https; «imagen», la dirección https de una foto (la imagen misma, no su página): Nodo la baja una vez, la guarda en su servidor y la muestra con el bloque «galeria».`),
  etiqueta: z.string().optional().describe("Cómo se muestra el campo. Puede cambiar cuando quieras; la clave no."),
  requerido: z.boolean().optional().describe("Todo registro debe traerlo. No se admite en un campo que se añade a una colección que ya existe: usa «alta»."),
  alta: z.boolean().optional().describe("Obligatorio solo al crear un registro; los viejos sin el campo se siguen editando."),
  opciones: z.array(z.string()).optional().describe("Los únicos valores permitidos; solo en campos de texto."),
  opciones_propias: z.boolean().optional().describe("Con «opciones»: la lista se puede cambiar después con «cambiar_opciones»."),
  propio: z.boolean().optional().describe("Lo pone «campo_propio» en la colección de un módulo; no lo mandes a mano."),
  minimo: z.number().optional(),
  maximo: z.number().optional(),
  moneda: z.string().optional().describe("Moneda fija, «MXN» o «USD»; solo en dinero."),
  moneda_en: z.string().optional().describe("Clave del campo del registro que dice la moneda; solo en dinero."),
  coleccion: z.string().optional().describe("Solo en «relacion»: la clave de la colección del mismo área a la que apunta; el valor de cada registro es el id de uno de sus registros."),
  oculto: z.boolean().optional().describe("Retira el campo: sigue en los datos pero ya no se pide ni se muestra. Así se «quita» un campo."),
});
const campos = z.record(z.string(), campo).describe("Los campos de la colección, por clave (minúsculas, números y guion bajo). La clave es para siempre.");
const bloque = z.strictObject({
  id: z.string().describe("Slug único dentro del tablero: minúsculas, números y guiones."),
  tipo: z.enum(BLOCK_TYPES),
  ancho: z.number().int().optional().describe("Columnas de 12, de 3 a 12. Por defecto 6."),
  opciones: z.record(z.string(), z.unknown()).describe("Las opciones del tipo de bloque; mira «nucleo.catalogo»."),
  plegado: z.boolean().optional().describe("En el teléfono queda detrás de «Más» hasta que se abre."),
});
const definicionTablero = z.record(z.string(), z.unknown()).describe("{ bloques: [{ id, tipo, ancho, opciones }], orden_movil? }. Mira «nucleo.catalogo». En «coleccion» de cada bloque va la clave de la colección del área (por ejemplo «servicios») o su id.");
const nombre = z.string().trim().min(1).max(80);

const areaDe = (tabla: "areas" | "collections" | "dashboards", col: string) => async ({ tx }: ActionContext, e: Record<string, any>): Promise<string | null> =>
  (await tx.query(`select ${tabla === "areas" ? "id" : "area_id"} as a from ${tabla} where id = $1`, [e[col]])).rows[0]?.a ?? null;
const areaMisma = areaDe("areas", "area");
const areaDeColeccion = areaDe("collections", "coleccion");
const areaDeTablero = areaDe("dashboards", "tablero");

const salidaArea = z.object({ area: id, nombre: z.string(), modulo: z.string(), version: z.number().int(), archivada: z.boolean(), renglon: id });
const salidaColeccion = z.object({ coleccion: id, area: id, clave: z.string(), nombre: z.string(), version: z.number().int(), campos: z.record(z.string(), z.unknown()), orden: z.array(z.string()), renglon: id });
const salidaTablero = z.object({ tablero: id, nombre: z.string(), version: z.number().int(), definicion: z.record(z.string(), z.unknown()), renglon: id });

const area = (h: Awaited<ReturnType<typeof createArea>>): z.input<typeof salidaArea> => ({ area: h.id, nombre: h.snapshot.name, modulo: h.snapshot.module, version: h.snapshot.version, archivada: h.snapshot.archived, renglon: h.ledgerId });
const coleccion = (h: Awaited<ReturnType<typeof createCollection>>): z.input<typeof salidaColeccion> => ({
  coleccion: h.id, area: h.snapshot.area_id, clave: h.snapshot.key, nombre: h.snapshot.name, version: h.snapshot.version, campos: orderedFields(h.snapshot.schema as Schema), orden: Object.keys(orderedFields(h.snapshot.schema as Schema)), renglon: h.ledgerId,
});
const tablero = (h: Awaited<ReturnType<typeof createDashboard>>): z.input<typeof salidaTablero> => ({
  tablero: h.id, nombre: h.snapshot.name, version: h.snapshot.version, definicion: h.snapshot.definition as Record<string, unknown>, renglon: h.ledgerId,
});

type Def = ReturnType<typeof validateDashboard>;

/** Valida el tablero y sus bloques contra las colecciones del área y las que quien llama puede leer; lanza todos los problemas a la vez. */
async function validar({ tx }: ActionContext, areaId: string, crudo: unknown): Promise<Def> {
  const r = await revisarTableroEnArea(tx, areaId, crudo);
  if (r.problemas.length || !r.tablero) throw invalidoCon(r.problemas);
  coleccionesDelTablero(r.tablero.bloques); // el tope de colecciones distintas por tablero
  return r.tablero;
}

const porId = (def: Def, bloqueId: string) => {
  const i = def.bloques.findIndex((b) => b.id === bloqueId);
  if (i < 0) throw new DomainError("invalido", `el tablero no tiene un bloque «${bloqueId}»`);
  return i;
};

const base = { tablero: id, version, motivo, ...ensayo };
const operaciones = z.discriminatedUnion("operacion", [
  z.strictObject({ ...base, operacion: z.literal("poner"), bloque, posicion: z.number().int().min(0).optional().describe("Lugar en la lista, desde 0. Sin él, al final.") }),
  z.strictObject({ ...base, operacion: z.literal("quitar"), bloque: z.string().describe("Id del bloque.") }),
  z.strictObject({ ...base, operacion: z.literal("mover"), bloque: z.string().describe("Id del bloque."), posicion: z.number().int().min(0).describe("Lugar nuevo, desde 0.") }),
  z.strictObject({
    ...base,
    operacion: z.literal("configurar"),
    bloque: z.string().describe("Id del bloque."),
    opciones: z.record(z.string(), z.unknown()).optional().describe("Solo lo que cambia; el resto se queda. Un valor null quita esa opción."),
    ancho: z.number().int().optional(),
  }),
  z.strictObject({ ...base, operacion: z.literal("reemplazar"), definicion: definicionTablero }),
  z.strictObject({ ...base, operacion: z.literal("renombrar"), nombre }),
]);

/** Una opción que se quita no puede estar en uso en registros vivos: lanza diciendo cuántos la usan. */
async function opcionesLibres(tx: ActionContext["tx"], coleccionId: string, campo: string, antes: string[], ahora: string[]): Promise<void> {
  for (const o of antes.filter((x) => !ahora.includes(x))) {
    const usos = (await tx.query("select count(*)::int as n from records where collection_id = $1 and not archived and data ->> $2 = $3", [coleccionId, campo, o])).rows[0].n as number;
    if (usos > 0) throw invalidoCon([{ donde: "opciones", mensaje: `«${o}» no se puede quitar: ${usos} ${usos === 1 ? "registro la usa" : "registros la usan"}`, arreglo: `cambia el ${campo} de esos registros y vuelve a intentarlo, o deja «${o}» en la lista` }]);
  }
}

const MAX_PROPIOS = 20;
const opcionesPropias = z
  .array(z.string().trim().min(1).max(40))
  .min(1)
  .max(40)
  .refine((o) => new Set(o.map((x) => x.toLowerCase())).size === o.length, "hay opciones repetidas (sin contar mayúsculas)");
const basePropio = { coleccion: coleccionRef, version, motivo, ...ensayo };
const operacionesPropias = z.discriminatedUnion("operacion", [
  z.strictObject({
    ...basePropio,
    operacion: z.literal("anadir"),
    etiqueta: z.string().trim().min(1).max(60).describe("Cómo se muestra el campo, por ejemplo «Color»."),
    tipo: z.enum(["texto", "numero", "fecha", "booleano", "opcion"]).describe("«opcion» es un texto que se elige de una lista («opciones»)."),
    opciones: opcionesPropias.optional().describe("Solo con tipo «opcion»: la lista, en orden."),
  }),
  z.strictObject({ ...basePropio, operacion: z.literal("cambiar"), campo: z.string().min(1).describe("La clave de un campo propio."), etiqueta: z.string().trim().min(1).max(60).optional(), opciones: opcionesPropias.optional().describe("La lista completa de un campo de opción; una que quitas no puede estar en uso.") }),
  z.strictObject({ ...basePropio, operacion: z.literal("quitar"), campo: z.string().min(1).describe("La clave de un campo propio. Se retira (sus datos se conservan), nunca se borra.") }),
]);

export const definicion: ActionDef[] = [
  defineAction({
    id: "nucleo.crear_area",
    descripcion: "Crea un área en un espacio. Solo quien lo administra. Con «prueba» solo valida.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ espacio: id, nombre, modulo: z.string().regex(/^[a-z][a-z0-9_]*$/).default("libre").describe("«libre» es un área sin lógica propia."), motivo, ...ensayo }),
    salida: salidaArea,
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Casa", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return area(await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: e.modulo, reason: e.motivo }));
    },
  }),

  defineAction({
    id: "nucleo.cambiar_area",
    descripcion: "Cambia el nombre de un área. Exige la versión que leíste. Con una llave, solo si la persona le dio el permiso de crear áreas en ese espacio («permitir_crear_areas_a_llave») y tiene nivel «definicion» en el área. Con «prueba» solo valida.",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({ area: areaRef, nombre, version, motivo, ...ensayo }),
    salida: salidaArea,
    area: areaMisma,
    ejemplo: (e) => ({ area: e.area, nombre: "Casa y hogar", version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return area(await updateArea(tx, { areaId: e.area, version: e.version, reason: e.motivo, name: e.nombre }));
    },
  }),

  defineAction({
    id: "nucleo.archivar_area",
    descripcion: "Archiva un área. Nada se borra. Con «prueba» solo valida.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area: areaRef, version, motivo, ...ensayo }),
    salida: salidaArea,
    area: areaMisma,
    ejemplo: (e) => ({ area: e.area, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return area(await updateArea(tx, { areaId: e.area, version: e.version, reason: e.motivo, archived: true }));
    },
  }),

  defineAction({
    id: "nucleo.crear_coleccion",
    descripcion: "Crea una colección en un área, con sus campos de cualquier tipo (también «relacion» a otra colección del área). Es donde se guardan los registros. Con «prueba» solo valida. Si algo falla, devuelve todos los problemas juntos en «detalle.errores», cada uno con su ruta y su arreglo.",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({
      area: areaRef,
      clave: z.string().regex(/^[a-z][a-z0-9_]*$/, "minúsculas, números y guion bajo, empezando con letra").describe("Nombre corto y estable, único en el área (por ejemplo «super»)."),
      nombre,
      campos,
      motivo,
      ...ensayo,
    }),
    salida: salidaColeccion,
    area: areaMisma,
    ejemplo: (e) => ({ area: e.area, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true }, comprado: { tipo: "booleano" } }, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const schema = { campos: e.campos, orden: Object.keys(e.campos) };
      const problemas = problemasDeEsquema(schema);
      if (problemas.length === 0) problemas.push(...(await problemasDeRelaciones(tx, e.area, e.clave, schema as Schema)));
      if (problemas.length) throw invalidoCon(problemas);
      return coleccion(await createCollection(tx, { areaId: e.area, key: e.clave, name: e.nombre, schema, reason: e.motivo }));
    },
  }),

  defineAction({
    id: "nucleo.describir_coleccion",
    descripcion: "Nombre, clave, versión y campos de una colección.",
    permiso: "leer",
    entrada: z.strictObject({ coleccion: coleccionRef }),
    salida: salidaColeccion.omit({ renglon: true }).extend({ modulo: z.string().nullable().describe("El módulo dueño de la colección, o null si es libre. En una de módulo solo se añaden campos propios («campo_propio»).") }),
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion }),
    async ejecutar({ tx }, e) {
      const r = (await tx.query("select id, area_id, key, name, schema, version, owner_module from collections where id = $1", [e.coleccion])).rows[0];
      const campos = orderedFields(r.schema);
      return { coleccion: r.id, area: r.area_id, clave: r.key, nombre: r.name, version: r.version, campos, orden: Object.keys(campos), modulo: r.owner_module ?? null };
    },
  }),

  defineAction({
    id: "nucleo.cambiar_coleccion",
    descripcion: "Cambia el nombre o los campos de una colección. Para añadir campos manda solo los nuevos en «agregar»; con «campos» manda todos: ninguno puede desaparecer (para retirar uno, «oculto»: true) y ninguno cambia de tipo. Con «prueba» solo valida. Los problemas vienen juntos en «detalle.errores».",
    permiso: "definicion",
    prueba: true,
    entrada: z
      .strictObject({
        coleccion: coleccionRef,
        nombre: nombre.optional(),
        campos: campos.optional(),
        agregar: campos.optional().describe("Solo los campos nuevos, por clave: se suman a los que ya hay, sin reenviarlos."),
        orden: z.array(z.string()).optional().describe("Las claves de todos los campos, ocultos incluidos, en el orden en que se muestran. Sola, solo reordena."),
        version,
        motivo,
        ...ensayo,
      })
      .refine((e) => e.nombre !== undefined || e.campos !== undefined || e.agregar !== undefined || e.orden !== undefined, "no mandaste nada que cambiar: pasa «nombre», «campos», «agregar» u «orden»"),
    salida: salidaColeccion,
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, nombre: "Súper de la semana", version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      let schema: Schema | undefined;
      if (e.campos || e.agregar || e.orden) {
        const fila = (await tx.query("select schema, key, area_id from collections where id = $1", [e.coleccion])).rows[0];
        const actual = fila.schema as Schema;
        const repetidos = Object.keys(e.agregar ?? {}).filter((k) => Object.hasOwn(actual.campos, k));
        if (repetidos.length) {
          throw invalidoCon(repetidos.map((k) => ({ donde: `agregar.${k}`, mensaje: `el campo «${k}» ya existe en la colección`, arreglo: `quítalo de «agregar»; para cambiarlo manda «campos» con «${k}» y los demás` })));
        }
        const nuevos = { ...(e.campos ?? actual.campos), ...(e.agregar ?? {}) };
        // sin orden explícito se conserva el actual y los campos nuevos van al final
        const orden = e.orden ?? [...Object.keys(orderedFields(actual)), ...Object.keys(nuevos)].filter((k, i, todas) => Object.hasOwn(nuevos, k) && todas.indexOf(k) === i);
        const candidato = { campos: nuevos, orden };
        const problemas = problemasDeCambio(actual, candidato);
        if (problemas.length === 0) problemas.push(...(await problemasDeRelaciones(tx, fila.area_id, fila.key, candidato as Schema, actual)));
        if (problemas.length) throw invalidoCon(problemas);
        schema = candidato as Schema;
      }
      return coleccion(await updateCollection(tx, { collectionId: e.coleccion, version: e.version, reason: e.motivo, name: e.nombre, schema }));
    },
  }),

  defineAction({
    id: "nucleo.cambiar_opciones",
    descripcion: "Cambia la lista de opciones de un campo de texto que la deja cambiar («opciones_propias»), por ejemplo los lugares del súper de Casa: manda la lista completa y en orden. Una opción que quitas no puede estar en uso en registros vivos (dice cuántos la usan). Con «prueba» solo valida.",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({
      coleccion: coleccionRef,
      campo: z.string().min(1).describe("La clave del campo."),
      opciones: z
        .array(z.string().trim().min(1).max(40))
        .min(1)
        .max(40)
        .refine((o) => new Set(o.map((x) => x.toLowerCase())).size === o.length, "hay opciones repetidas (sin contar mayúsculas)")
        .describe("La lista completa, en el orden en que se muestra."),
      version,
      motivo,
      ...ensayo,
    }),
    salida: salidaColeccion,
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, campo: "lugar", opciones: ["Súper", "Costco"], version: e.version, motivo: "ejemplo" }),
    // shortcut: renombrar una opción no pasa los registros a la nueva (solo quitar y añadir), cuando alguien pida renombrar
    async ejecutar({ tx }, e) {
      const fila = (await tx.query("select schema from collections where id = $1", [e.coleccion])).rows[0];
      const actual = fila.schema as Schema;
      const def = actual.campos[e.campo];
      if (!def) throw new DomainError("invalido", `la colección no tiene el campo «${e.campo}»`);
      if (!def.opciones_propias) throw new DomainError("invalido", `la lista de «${e.campo}» es fija: no se puede cambiar`);
      await opcionesLibres(tx, e.coleccion, e.campo, def.opciones ?? [], e.opciones);
      const candidato = { ...actual, campos: { ...actual.campos, [e.campo]: { ...def, opciones: e.opciones } } };
      const problemas = problemasDeCambio(actual, candidato);
      if (problemas.length) throw invalidoCon(problemas);
      return coleccion(await updateCollection(tx, { collectionId: e.coleccion, version: e.version, reason: e.motivo, schema: candidato }));
    },
  }),

  defineAction({
    id: "nucleo.campo_propio",
    descripcion: "Añade, cambia o quita un campo PROPIO de la persona en la colección de un módulo (por ejemplo el «Color» de las plantas de Casa); los campos del módulo no se tocan y el módulo ignora los propios. «anadir» (etiqueta, tipo texto, numero, fecha, booleano u opcion con su lista), «cambiar» (la etiqueta o la lista de opciones de uno propio) y «quitar» (lo retira: sus datos se conservan). La clave sale de la etiqueta con «x_» delante. Los valores se escriben después con «crear_registro» y «cambiar_registro»; los de una colección que solo escribe el módulo se ponen desde la web. Con «prueba» solo valida.",
    permiso: "definicion",
    prueba: true,
    entrada: operacionesPropias,
    salida: salidaColeccion.extend({ campo: z.string() }),
    area: areaDeColeccion,
    ejemplo: (e) => ({ operacion: "anadir" as const, coleccion: e.coleccion, etiqueta: "Color", tipo: "opcion" as const, opciones: ["Verde", "Morada"], version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const fila = (await tx.query("select schema, owner_module from collections where id = $1", [e.coleccion])).rows[0];
      if (!fila.owner_module) throw new DomainError("invalido", "esta colección no es de un módulo: sus campos se cambian con «cambiar_coleccion»");
      const actual = fila.schema as Schema;
      let clave: string;
      let campos = actual.campos;
      let orden = Object.keys(orderedFields(actual));
      if (e.operacion === "anadir") {
        if (e.tipo === "opcion" && !e.opciones) throw invalidoCon([{ donde: "opciones", mensaje: "un campo de opción necesita su lista", arreglo: "manda «opciones»: [\"Verde\", \"Morada\"]" }]);
        if (e.tipo !== "opcion" && e.opciones) throw invalidoCon([{ donde: "opciones", mensaje: "«opciones» solo va con tipo «opcion»", arreglo: "quita «opciones» o usa tipo «opcion»" }]);
        if (Object.values(actual.campos).filter((d) => d.propio).length >= MAX_PROPIOS) throw invalidoCon([{ donde: "campos", mensaje: `una colección admite hasta ${MAX_PROPIOS} campos propios`, arreglo: "quita alguno antes de añadir otro" }]);
        const base = `x_${e.etiqueta.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "campo"}`.replace(/_+$/, "");
        clave = base;
        for (let n = 2; Object.hasOwn(actual.campos, clave); n++) clave = `${base}_${n}`;
        const def = { tipo: e.tipo === "opcion" ? "texto" : e.tipo, etiqueta: e.etiqueta, propio: true, ...(e.opciones ? { opciones: e.opciones } : {}) } as FieldDef;
        campos = { ...actual.campos, [clave]: def };
        orden = [...orden, clave];
      } else {
        clave = e.campo;
        const def = actual.campos[clave];
        if (!def) throw new DomainError("invalido", `la colección no tiene el campo «${clave}»`);
        if (!def.propio) throw new DomainError("invalido", `«${clave}» es un campo del módulo: no se puede cambiar ni quitar; solo los campos propios`);
        if (def.oculto) throw new DomainError("invalido", `«${clave}» ya está quitado`);
        if (e.operacion === "quitar") campos = { ...actual.campos, [clave]: { ...def, oculto: true } };
        else {
          if (e.etiqueta === undefined && !e.opciones) throw new DomainError("invalido", "no mandaste nada que cambiar: pasa «etiqueta» u «opciones»");
          if (e.opciones && !def.opciones) throw new DomainError("invalido", `«${clave}» no es un campo de opción`);
          if (e.opciones) await opcionesLibres(tx, e.coleccion, clave, def.opciones ?? [], e.opciones);
          campos = { ...actual.campos, [clave]: { ...def, ...(e.etiqueta !== undefined ? { etiqueta: e.etiqueta } : {}), ...(e.opciones ? { opciones: e.opciones } : {}) } };
        }
      }
      const candidato = { campos, orden };
      const problemas = problemasDeCambio(actual, candidato);
      if (problemas.length) throw invalidoCon(problemas);
      return { ...coleccion(await updateCollection(tx, { collectionId: e.coleccion, version: e.version, reason: e.motivo, schema: candidato as Schema })), campo: clave };
    },
  }),

  defineAction({
    id: "nucleo.crear_tablero",
    descripcion: "Crea un tablero en un área: una lista de bloques del catálogo (mira «nucleo.catalogo»). En «coleccion» de cada bloque va la clave de la colección del área. Con «prueba» solo valida. Los problemas vienen juntos en «detalle.errores».",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({ area: areaRef, nombre, definicion: definicionTablero, motivo, ...ensayo }),
    salida: salidaTablero,
    area: areaMisma,
    ejemplo: (e) => ({ area: e.area, nombre: "Inicio", definicion: { bloques: [{ id: "super", tipo: "lista", ancho: 6, opciones: { coleccion: e.coleccion, campos: ["cosa"] } }] }, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const def = await validar(ctx, e.area, e.definicion);
      return tablero(await createDashboard(ctx.tx, { areaId: e.area, name: e.nombre, definition: def, reason: e.motivo }));
    },
  }),

  defineAction({
    id: "nucleo.ver_tablero",
    descripcion: "Nombre, versión y definición de un tablero, con lo que pinta cada bloque, calculado en el momento. Para ver un tablero antes de guardarlo, pasa «area» y «definicion» en lugar de «tablero»: se valida y se pinta con los datos reales del área, con tus mismos permisos y topes, sin guardar nada. Un bloque cuya colección no puedes leer llega como «sin_acceso» y uno que ya no cuadra con su colección, como «error»; ninguno tumba el tablero.",
    permiso: "leer",
    entrada: z
      .strictObject({
        tablero: tableroRef.optional().describe("Un tablero guardado."),
        area: areaRef.optional().describe("Con «definicion»: el área de cuyos datos se pinta."),
        definicion: definicionTablero.optional().describe("Vista previa: un tablero sin guardar, con las mismas reglas que «crear_tablero»."),
        hoy: z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD").optional().describe("Ver el tablero como si hoy fuera esta fecha (AAAA-MM-DD). Sin ella, la de hoy en tu zona horaria."),
        calendario: pedidoDeCalendario.optional(),
      })
      .refine((e) => (e.tablero !== undefined) !== (e.definicion !== undefined), "pasa «tablero» (uno guardado) o «area» con «definicion» (una vista previa), una de las dos")
      .refine((e) => e.definicion === undefined || e.area !== undefined, "una vista previa necesita «area»: el área de cuyos datos se pinta")
      .refine((e) => e.tablero === undefined || e.area === undefined, "«area» solo va con «definicion»: un tablero guardado ya sabe de qué área es"),
    salida: salidaTablero.omit({ renglon: true }).extend({ tablero: id.nullable().describe("null en una vista previa."), datos: z.record(z.string(), z.looseObject({ estado: z.string() })).describe("Por id de bloque: «estado» («ok», «sin_acceso» o «error») y, si está «ok», lo que se pinta.") }),
    area: async (ctx, e) => (e.tablero ? areaDeTablero(ctx, { tablero: e.tablero }) : areaMisma(ctx, { area: e.area })),
    ejemplo: (e) => ({ tablero: e.tablero }),
    async ejecutar(ctx, e) {
      const { tx } = ctx;
      let guardado: { id: string; name: string; version: number; area_id: string; definition: unknown } | undefined;
      let def: Def;
      if (e.tablero) {
        guardado = (await tx.query("select id, name, version, area_id, definition from dashboards where id = $1", [e.tablero])).rows[0];
        def = guardado!.definition as Def;
      } else {
        // la forma de un tablero de «armar_area» (con nombre y «para») también vale: aquí solo cuentan sus bloques
        const { nombre: _nombre, para: _para, ...sinNombre } = e.definicion as Record<string, unknown>;
        def = await validar(ctx, e.area!, sinNombre);
      }
      const areaId = guardado?.area_id ?? e.area!;
      // con un pedido de calendario solo se calcula ese bloque, y solo se leen sus colecciones
      const bloques = bloquesDelPedido(def.bloques, e.calendario);
      // la vista previa ya trae las claves de colección cambiadas por sus ids (`validar`)
      const pedidas = coleccionesDelTablero(bloques);
      const lectura = presupuestoDeLectura();
      // la seguridad por filas decide qué colecciones se ven: las demás no llegan y sus bloques salen «sin_acceso»
      const { rows: cols } = await tx.query("select id, schema from collections where id = any($1::uuid[]) and not archived", [pedidas]);
      const leidas = new Map<string, Source>();
      // en un área compartida, cada registro dice quién lo creó
      const compartida = bloques.length > 0 && (await tx.query("select app.area_shared($1) as s", [areaId])).rows[0].s;
      for (const c of cols) {
        // shortcut: lee los registros más nuevos (hasta el tope de LIMITES_DE_TABLERO) y calcula en memoria; pasar a consultas agregadas cuando una colección lo supere
        const pedidos = lectura.siguiente();
        const { rows } = await tx.query("select r.id, r.version, r.data, r.created_at, p.name as autor from records r left join profiles p on p.user_id = r.created_by where r.collection_id = $1 and not r.archived order by r.id desc limit $2", [c.id, pedidos]);
        lectura.leidos(rows.length, pedidos);
        leidas.set(c.id, { esquema: c.schema, etiquetas: await etiquetasDeRelaciones(tx, c.schema, rows), registros: rows.map((x) => ({ id: x.id, version: x.version, datos: x.data, creado: x.created_at.toISOString(), ...(compartida && x.autor ? { autor: x.autor as string } : {}) })) });
      }
      const zona = (await tx.query("select timezone from profiles where user_id = app.user_id()")).rows[0]?.timezone ?? "UTC";
      const hoy = e.hoy ?? todayIn(new Date(), zona);
      const datos: Record<string, any> = Object.fromEntries(bloques.map((b) => [b.id, computeBlock(b, (c) => leidas.get(c), hoy, undefined, ventanaDelPedido(e.calendario, b.id))]));
      comprobarRespuesta(datos);
      return { tablero: guardado?.id ?? null, nombre: guardado?.name ?? "Vista previa", version: guardado?.version ?? 0, definicion: def as unknown as Record<string, unknown>, datos };
    },
  }),

  defineAction({
    id: "nucleo.cambiar_tablero",
    descripcion: "Un cambio por llamada a un tablero: poner, quitar, mover o configurar un bloque, reemplazar la definición entera o renombrarlo. Con «prueba» solo valida.",
    permiso: "definicion",
    prueba: true,
    entrada: operaciones,
    salida: salidaTablero,
    area: areaDeTablero,
    ejemplo: (e) => ({ operacion: "renombrar" as const, tablero: e.tablero, nombre: "Inicio", version: e.version, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const actual = (await ctx.tx.query("select name, definition, area_id from dashboards where id = $1", [e.tablero])).rows[0];
      if (e.operacion === "renombrar") {
        return tablero(await updateDashboard(ctx.tx, { dashboardId: e.tablero, version: e.version, reason: e.motivo, name: e.nombre }));
      }
      const def = structuredClone(actual.definition) as Def;
      const lista = def.bloques;
      if (e.operacion === "poner") {
        lista.splice(e.posicion ?? lista.length, 0, { ancho: 6, ...e.bloque } as Def["bloques"][number]);
      } else if (e.operacion === "quitar") {
        lista.splice(porId(def, e.bloque), 1);
        if (def.orden_movil) def.orden_movil = def.orden_movil.filter((x) => x !== e.bloque);
      } else if (e.operacion === "mover") {
        lista.splice(e.posicion, 0, ...lista.splice(porId(def, e.bloque), 1));
      } else if (e.operacion === "configurar") {
        const b = lista[porId(def, e.bloque)]!;
        if (e.ancho !== undefined) b.ancho = e.ancho;
        const nuevas = { ...b.opciones, ...e.opciones };
        for (const k of Object.keys(nuevas)) if (nuevas[k] === null) delete nuevas[k];
        b.opciones = nuevas;
      }
      const normal = await validar(ctx, actual.area_id, e.operacion === "reemplazar" ? e.definicion : def);
      return tablero(await updateDashboard(ctx.tx, { dashboardId: e.tablero, version: e.version, reason: e.motivo, definition: normal }));
    },
  }),

  defineAction({
    id: "nucleo.listar_tableros",
    descripcion: "Los tableros de un área. Los archivados no salen salvo que pidas «archivados».",
    permiso: "leer",
    entrada: z.strictObject({ area: areaRef, archivados: z.boolean().default(false).describe("Incluir también los archivados.") }),
    salida: z.object({ tableros: z.array(z.object({ tablero: id, nombre: z.string(), version: z.number().int(), archivado: z.boolean() })) }),
    area: areaMisma,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query("select id, name, version, not visible as archivado from dashboards where area_id = $1 and ($2 or visible) order by id", [e.area, e.archivados]);
      return { tableros: rows.map((r) => ({ tablero: r.id, nombre: r.name, version: r.version, archivado: r.archivado })) };
    },
  }),

  defineAction({
    id: "nucleo.listar_colecciones",
    descripcion: "Las colecciones de un área con su versión. Con «archivadas» trae solo las archivadas, para restaurarlas.",
    permiso: "leer",
    entrada: z.strictObject({ area: areaRef, archivadas: z.boolean().default(false).describe("Traer las archivadas en lugar de las vivas.") }),
    salida: z.object({ colecciones: z.array(z.object({ coleccion: id, clave: z.string(), nombre: z.string(), version: z.number().int(), archivada: z.boolean() })) }),
    area: areaMisma,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query("select id, key, name, version, archived from collections where area_id = $1 and archived = $2 order by key", [e.area, e.archivadas]);
      return { colecciones: rows.map((r) => ({ coleccion: r.id, clave: r.key, nombre: r.name, version: r.version, archivada: r.archived })) };
    },
  }),

  defineAction({
    id: "nucleo.archivar_coleccion",
    descripcion: "Archiva una colección: deja de verse y de pintarse, pero sus registros se quedan intactos y se pueden recuperar con «restaurar_coleccion». Con «prueba» solo valida.",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({ coleccion: coleccionRef, version, motivo, ...ensayo }),
    salida: salidaColeccion,
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return coleccion(await updateCollection(tx, { collectionId: e.coleccion, version: e.version, reason: e.motivo, archived: true }));
    },
  }),

  defineAction({
    id: "nucleo.restaurar_coleccion",
    descripcion: "Devuelve una colección archivada, con todos sus registros. Busca su id con «listar_colecciones» y «archivadas».",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({ coleccion: coleccionRef, version, motivo, ...ensayo }),
    salida: salidaColeccion,
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return coleccion(await updateCollection(tx, { collectionId: e.coleccion, version: e.version, reason: e.motivo, archived: false }));
    },
  }),

  defineAction({
    id: "nucleo.archivar_tablero",
    descripcion: "Archiva un tablero: deja de salir en la lista, pero se puede recuperar con «restaurar_tablero». Con «prueba» solo valida.",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({ tablero: tableroRef, version, motivo, ...ensayo }),
    salida: salidaTablero,
    area: areaDeTablero,
    ejemplo: (e) => ({ tablero: e.tablero, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return tablero(await updateDashboard(tx, { dashboardId: e.tablero, version: e.version, reason: e.motivo, visible: false }));
    },
  }),

  defineAction({
    id: "nucleo.restaurar_tablero",
    descripcion: "Devuelve un tablero archivado. Busca su id con «listar_tableros» y «archivados».",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({ tablero: tableroRef, version, motivo, ...ensayo }),
    salida: salidaTablero,
    area: areaDeTablero,
    ejemplo: (e) => ({ tablero: e.tablero, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return tablero(await updateDashboard(tx, { dashboardId: e.tablero, version: e.version, reason: e.motivo, visible: true }));
    },
  }),

  defineAction({
    id: "nucleo.catalogo",
    descripcion: "Los bloques que puede tener un tablero: qué hace cada uno, sus opciones y un ejemplo.",
    permiso: "leer",
    entrada: z.strictObject({}),
    salida: z.object({ bloques: z.array(z.object({ tipo: z.string(), descripcion: z.string(), opciones: z.record(z.string(), z.unknown()), ejemplo: z.unknown() })) }),
    ejemplo: () => ({}),
    async ejecutar() {
      return { bloques: catalog() };
    },
  }),
];
