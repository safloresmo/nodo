import { type Problema, invalidoCon } from "./errors.ts";
import { isCurrency } from "./money.ts";
import type { FieldDef, FieldType, Schema } from "./schema.ts";

export const FIELD_TYPES: readonly FieldType[] = ["texto", "numero", "entero", "dinero", "fecha", "booleano", "lista", "enlace", "imagen", "relacion"];
const PROPS = ["tipo", "etiqueta", "requerido", "alta", "opciones", "opciones_propias", "propio", "minimo", "maximo", "moneda", "moneda_en", "coleccion", "oculto"];
const KEY = /^[a-z][a-z0-9_]*$/;
export const MAX_FIELDS = 60;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Un campo válido de cada tipo: lo que el arreglo de un error pone delante. */
export const EJEMPLO_DE_CAMPO: Record<FieldType, FieldDef> = {
  texto: { tipo: "texto", etiqueta: "Nombre" },
  numero: { tipo: "numero", etiqueta: "Litros", minimo: 0 },
  entero: { tipo: "entero", etiqueta: "Kilometraje", minimo: 0 },
  dinero: { tipo: "dinero", etiqueta: "Costo", moneda: "MXN" },
  fecha: { tipo: "fecha", etiqueta: "Fecha" },
  booleano: { tipo: "booleano", etiqueta: "Hecho" },
  lista: { tipo: "lista", etiqueta: "Etiquetas" },
  enlace: { tipo: "enlace", etiqueta: "Enlace" },
  imagen: { tipo: "imagen", etiqueta: "Foto" },
  relacion: { tipo: "relacion", etiqueta: "Vehículo", coleccion: "vehiculos" },
};
const EJ = (t: FieldType) => JSON.stringify(EJEMPLO_DE_CAMPO[t]);

/**
 * Todos los problemas de un esquema de colección, cada uno con su ruta (`campos.<clave>.<propiedad>`) y cómo arreglarlo.
 * El primero es el que antes lanzaba `validateCollectionSchema`, con el mismo mensaje.
 */
export function problemasDeEsquema(schema: unknown): Problema[] {
  const out: Problema[] = [];
  const p = (donde: string, mensaje: string, arreglo: string) => void out.push({ donde, mensaje, arreglo });
  if (!isObject(schema) || !isObject(schema.campos)) {
    p("campos", "el esquema debe ser un objeto con «campos»", `manda { "campos": { "nombre": ${EJ("texto")} } }`);
    return out;
  }
  const campos = schema.campos;
  const keys = Object.keys(campos);
  if (keys.length === 0) p("campos", "la colección necesita al menos un campo", `añade uno, por ejemplo "nombre": ${EJ("texto")}`);
  if (keys.length > MAX_FIELDS) p("campos", `una colección admite hasta ${MAX_FIELDS} campos y mandaste ${keys.length}`, `deja ${MAX_FIELDS} o menos; si son datos distintos, sepáralos en otra colección enlazada con una relación`);

  for (const key of keys) {
    const def = campos[key];
    const en = `campos.${key}`;
    if (!KEY.test(key)) p(en, `la clave «${key}» no vale: usa minúsculas, números y guion bajo, empezando con letra`, `renómbrala, por ejemplo «${key.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^[^a-z]+/, "") || "campo"}»; la etiqueta sí puede llevar mayúsculas y acentos`);
    if (!isObject(def)) {
      p(en, `el campo «${key}» debe ser un objeto`, `escribe "${key}": ${EJ("texto")}`);
      continue;
    }
    for (const prop of Object.keys(def)) if (!PROPS.includes(prop)) p(`${en}.${prop}`, `el campo «${key}» no tiene la propiedad «${prop}»`, `quítala; las propiedades de un campo son ${PROPS.join(", ")}`);
    if (!FIELD_TYPES.includes(def.tipo as FieldType)) p(`${en}.tipo`, `el campo «${key}» tiene un tipo desconocido: ${String(def.tipo)}. Los tipos son ${FIELD_TYPES.join(", ")}`, `usa uno de: ${FIELD_TYPES.join(", ")}`);

    for (const flag of ["requerido", "alta", "oculto"]) {
      if (def[flag] !== undefined && typeof def[flag] !== "boolean") p(`${en}.${flag}`, `«${flag}» del campo «${key}» debe ser true o false`, `escribe ${flag}: true (sin comillas) o quítalo`);
    }
    if (def.etiqueta !== undefined && (typeof def.etiqueta !== "string" || def.etiqueta.trim() === "")) p(`${en}.etiqueta`, `la etiqueta del campo «${key}» debe ser un texto`, `escribe un texto no vacío, por ejemplo "Fecha del servicio", o quítala`);

    if (def.opciones !== undefined) {
      const o = def.opciones;
      if (def.tipo !== "texto") p(`${en}.opciones`, `«opciones» solo va en campos de texto («${key}» es ${String(def.tipo)})`, "quita «opciones» o cambia el tipo a «texto»");
      else if (!Array.isArray(o) || o.length === 0 || !o.every((x) => typeof x === "string" && x.trim() !== "")) p(`${en}.opciones`, `«opciones» del campo «${key}» debe ser una lista de textos, sin ninguno vacío`, `escribe "opciones": ["Aceite", "Frenos"]`);
    }
    if (def.propio !== undefined && typeof def.propio !== "boolean") p(`${en}.propio`, `«propio» del campo «${key}» debe ser true o false`, "escribe true (sin comillas) o quítalo");
    if (def.opciones_propias !== undefined) {
      if (typeof def.opciones_propias !== "boolean") p(`${en}.opciones_propias`, `«opciones_propias» del campo «${key}» debe ser true o false`, "escribe true (sin comillas) o quítalo");
      else if (def.tipo !== "texto" || def.opciones === undefined) p(`${en}.opciones_propias`, `«opciones_propias» solo va en campos de texto con «opciones» («${key}» no las tiene)`, "quita «opciones_propias» o añade «opciones» a un campo de texto");
    }
    if (def.moneda !== undefined) {
      if (def.tipo !== "dinero") p(`${en}.moneda`, `«moneda» solo va en campos de dinero («${key}» es ${String(def.tipo)})`, "quita «moneda» o cambia el tipo a «dinero»");
      else if (!isCurrency(def.moneda)) p(`${en}.moneda`, `la moneda del campo «${key}» no existe: ${String(def.moneda)}`, `usa "MXN" o "USD"`);
    }
    if (def.moneda_en !== undefined) {
      if (def.tipo !== "dinero") p(`${en}.moneda_en`, `«moneda_en» solo va en campos de dinero («${key}» es ${String(def.tipo)})`, "quita «moneda_en» o cambia el tipo a «dinero»");
      else if (typeof def.moneda_en !== "string" || !Object.hasOwn(campos, def.moneda_en)) p(`${en}.moneda_en`, `«moneda_en» del campo «${key}» apunta a un campo que no existe: ${String(def.moneda_en)}`, `usa la clave de otro campo de esta colección (${keys.filter((k) => k !== key).slice(0, 6).join(", ") || "añade uno"}) o fija «moneda»`);
    }
    if (def.tipo === "relacion") {
      if (typeof def.coleccion !== "string" || !KEY.test(def.coleccion)) p(`${en}.coleccion`, `el campo «${key}» es una relación y necesita «coleccion»: la clave de la colección a la que apunta`, `escribe ${EJ("relacion")} con la clave de una colección del área`);
    } else if (def.coleccion !== undefined) p(`${en}.coleccion`, `«coleccion» solo va en campos de relación («${key}» es ${String(def.tipo)})`, "quita «coleccion» o cambia el tipo a «relacion»");
    for (const bound of ["minimo", "maximo"]) {
      if (def[bound] === undefined) continue;
      if (typeof def[bound] !== "number" || !Number.isFinite(def[bound])) p(`${en}.${bound}`, `«${bound}» del campo «${key}» debe ser un número`, `escribe ${bound}: 0 (sin comillas) o quítalo`);
      else if (!["numero", "entero", "dinero"].includes(def.tipo as string)) p(`${en}.${bound}`, `«${bound}» solo va en campos numéricos («${key}» es ${String(def.tipo)})`, `quita «${bound}» o usa un campo numero, entero o dinero`);
    }
    if (typeof def.minimo === "number" && typeof def.maximo === "number" && def.minimo > def.maximo) p(`${en}.minimo`, `en el campo «${key}» el mínimo es mayor que el máximo`, "intercambia los dos valores");
  }
  if (schema.orden !== undefined) {
    const orden = schema.orden;
    if (!Array.isArray(orden) || orden.length !== keys.length || !keys.every((k) => orden.includes(k))) p("orden", "«orden» debe nombrar cada campo una sola vez, ocultos incluidos", `usa "orden": [${keys.map((k) => `"${k}"`).join(", ")}] o quita «orden»`);
  }
  return out;
}

/** Comprueba que el esquema de una colección esté bien armado y lo devuelve tipado. Lanza `invalido` con todos los problemas. */
export function validateCollectionSchema(schema: unknown): Schema {
  const problemas = problemasDeEsquema(schema);
  if (problemas.length) throw invalidoCon(problemas);
  return schema as unknown as Schema;
}

/** Los campos en el orden guardado; los que el orden no nombra van al final. */
export function orderedFields(schema: Schema): Record<string, FieldDef> {
  const keys = [...new Set([...(schema.orden ?? []), ...Object.keys(schema.campos)])].filter((k) => Object.hasOwn(schema.campos, k));
  return Object.fromEntries(keys.map((k) => [k, schema.campos[k]!]));
}

// Un enlace y una imagen guardan lo mismo (una dirección https): se puede pasar de uno a otro, en los dos sentidos.
const ENLACE_IMAGEN = new Set(["enlace", "imagen"]);

/**
 * Todo lo que impide que un esquema nuevo sustituya al actual sin romper los registros que ya existen
 * (docs/arquitectura.md §5), con su ruta y su arreglo. `propios` son los campos de un módulo: ninguno cambia.
 */
export function problemasDeCambio(actual: Schema, nuevo: unknown, propios: readonly string[] = []): Problema[] {
  const out = problemasDeEsquema(nuevo);
  if (out.length) return out;
  const next = nuevo as Schema;
  const p = (donde: string, mensaje: string, arreglo: string) => void out.push({ donde, mensaje, arreglo });
  for (const key of propios) {
    if (JSON.stringify(next.campos[key]) !== JSON.stringify(actual.campos[key])) p(`campos.${key}`, `el campo «${key}» es de la colección de un módulo y no se puede cambiar; sí se pueden añadir campos`, `deja «${key}» como estaba y añade los campos nuevos aparte`);
  }
  for (const [key, def] of Object.entries(actual.campos)) {
    const to = next.campos[key];
    if (!to) p(`campos.${key}`, `el campo «${key}» no puede desaparecer: sus datos siguen en los registros. Para retirarlo márcalo con oculto: true`, `vuelve a mandar «${key}» con "oculto": true, o usa «agregar» para mandar solo los campos nuevos`);
    else if (to.tipo !== def.tipo && !(ENLACE_IMAGEN.has(to.tipo) && ENLACE_IMAGEN.has(def.tipo))) p(`campos.${key}.tipo`, `el tipo del campo «${key}» no se puede cambiar (es ${def.tipo} y mandaste ${to.tipo})`, `deja «${key}» como ${def.tipo}; para otro tipo, crea un campo nuevo con otra clave y oculta este`);
    else if (def.tipo === "relacion" && to.coleccion !== def.coleccion) p(`campos.${key}.coleccion`, `el campo «${key}» apunta a «${def.coleccion}» y no se puede apuntar a otra colección`, `deja "coleccion": "${def.coleccion}"; para apuntar a otra, crea un campo nuevo y oculta este`);
  }
  for (const [key, def] of Object.entries(next.campos)) {
    if (!Object.hasOwn(actual.campos, key) && def.requerido && !def.oculto) {
      p(`campos.${key}.requerido`, `el campo nuevo «${key}» no puede ser «requerido»: los registros que ya existen no lo tienen. Usa alta: true para pedirlo solo al crear registros nuevos`, `cambia "requerido": true por "alta": true`);
    }
  }
  return out;
}

/** Decide si un esquema nuevo puede sustituir al actual; devuelve el esquema nuevo ya validado. Lanza `invalido` con todos los problemas. */
export function planSchemaChange(actual: Schema, nuevo: unknown, propios: readonly string[] = []): Schema {
  const problemas = problemasDeCambio(actual, nuevo, propios);
  if (problemas.length) throw invalidoCon(problemas);
  return nuevo as Schema;
}
