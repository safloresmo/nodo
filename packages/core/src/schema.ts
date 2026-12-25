import { isCalendarDate } from "./dates.ts";
import { type Currency, formatMoney, isCents, isCurrency, pesosToCents } from "./money.ts";

export type FieldType = "texto" | "numero" | "entero" | "dinero" | "fecha" | "booleano" | "lista" | "enlace" | "imagen" | "relacion";

export interface FieldDef {
  tipo: FieldType;
  etiqueta?: string;
  requerido?: boolean;
  /** Obligatorio solo al crear: los registros viejos sin el campo se siguen editando. */
  alta?: boolean;
  /** Los únicos valores de un texto. */
  opciones?: string[];
  /** La persona puede cambiar la lista de `opciones` (nucleo.cambiar_opciones); el resto del campo sigue siendo del módulo. */
  opciones_propias?: boolean;
  /** Un campo que añadió la persona a la colección de un módulo (nucleo.campo_propio): ella lo renombra, cambia sus opciones o lo retira; el módulo lo ignora. */
  propio?: boolean;
  minimo?: number;
  maximo?: number;
  /** Para dinero: la moneda fija, o el campo del registro que la dice. */
  moneda?: Currency;
  moneda_en?: string;
  /** Para relación: la clave de la colección del mismo área a la que apunta; el valor es el id de uno de sus registros. */
  coleccion?: string;
  /** Campo retirado: sigue en los datos, pero ya no se pide ni se muestra. */
  oculto?: boolean;
}

export interface Schema {
  campos: Record<string, FieldDef>;
  /** Las claves de los campos en el orden en que se muestran: la base guarda los objetos sin orden propio. */
  orden?: string[];
}

export interface FieldError {
  key: string;
  code: "invalido";
  message: string;
}

export type ValidationResult = { ok: true; data: Record<string, unknown> } | { ok: false; errors: FieldError[] };

export interface ValidateOptions {
  /** Registro nuevo: también se piden los campos `alta`. */
  create?: boolean;
  /** Unidad de los campos de dinero que llegan. Sin ella, un dinero con valor se rechaza: un monto 100 veces menor no se nota hasta tarde. */
  unit?: "pesos" | "centavos";
}

const HELP: Record<FieldType, string> = {
  texto: "debe ser un texto de hasta 2000 caracteres",
  numero: "debe ser un número, sin comillas",
  entero: "debe ser un número entero, sin comillas ni decimales",
  dinero: "debe ser un entero en centavos, sin comillas ni decimales ($120.50 es 12050)",
  fecha: "debe ser una fecha que exista, como AAAA-MM-DD",
  booleano: "debe ser true o false, sin comillas",
  lista: "debe ser una lista de hasta 12 textos cortos (40 caracteres)",
  enlace: "debe ser una dirección https completa, sin espacios",
  imagen: "debe ser la dirección https de la imagen, completa, sin espacios ni usuario (hasta 2000 caracteres)",
  relacion: "debe ser el id (uuid) de un registro de la colección a la que apunta",
};

// Sin usuario ni contraseña: lo que se comparte no debe llevar credenciales.
export const isHttpsUrl = (v: unknown): v is string => {
  if (typeof v !== "string" || v.length > 2000 || !/^https:\/\/[^\s]+$/.test(v) || !URL.canParse(v)) return false;
  const url = new URL(v);
  return !url.username && !url.password;
};

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);

const isShortLabel = (t: unknown) => typeof t === "string" && t.trim().length >= 1 && t.trim().length <= 40;

const CHECKS: Record<Exclude<FieldType, "dinero">, (v: unknown) => boolean> = {
  texto: (v) => typeof v === "string" && v.length <= 2000,
  numero: (v) => typeof v === "number" && Number.isFinite(v),
  entero: (v) => Number.isSafeInteger(v),
  booleano: (v) => typeof v === "boolean",
  lista: (v) => Array.isArray(v) && v.length >= 1 && v.length <= 12 && v.every(isShortLabel),
  // solo https, para que nunca sea javascript: ni data:
  enlace: isHttpsUrl,
  // se guarda la dirección de origen; Nodo la baja una vez y la sirve desde su propio servidor
  imagen: isHttpsUrl,
  fecha: isCalendarDate,
  // que el registro exista y sea del mismo área lo comprueba la base: aquí solo la forma
  relacion: isUuid,
};

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Lleva un dinero entrante a centavos, o devuelve el motivo del rechazo. */
function toCents(v: unknown, unit: ValidateOptions["unit"]): { cents: number } | { why: string } {
  if (unit === undefined) {
    return { why: `es dinero: indica la unidad, "pesos" (acepta «$1,234.56») o "centavos" (un entero); sin ella no se guarda nada` };
  }
  if (unit === "centavos") return isCents(v) ? { cents: v } : { why: HELP.dinero };
  const cents = pesosToCents(v);
  return cents === null ? { why: "va en pesos: un número con a lo más 2 decimales o un texto como «$1,234.56»" } : { cents };
}

/**
 * Valida los datos de un registro contra el esquema de su colección. Devuelve el registro con todos los campos
 * del esquema (lo que falta queda en null, nunca inventado) o la lista de errores, cada uno con la clave del campo.
 */
export function validateRecord(schema: Schema, data: unknown, options: ValidateOptions = {}): ValidationResult {
  if (!isObject(data)) return { ok: false, errors: [{ key: "", code: "invalido", message: "el registro debe ser un objeto" }] };
  const errors: FieldError[] = [];
  const fail = (key: string, message: string) => void errors.push({ key, code: "invalido", message });
  for (const key of Object.keys(data)) if (!Object.hasOwn(schema.campos, key)) fail(key, `el campo «${key}» no está en el esquema`);

  const clean: Record<string, unknown> = {};
  for (const [key, def] of Object.entries(schema.campos)) {
    let value: unknown = (Object.hasOwn(data, key) ? data[key] : null) ?? null;
    // una cadena en blanco es lo mismo que no saber
    if (def.tipo === "texto" && typeof value === "string" && value.trim() === "") value = null;
    // una opción escrita con otras mayúsculas o espacios se guarda como la opción
    if (def.opciones && typeof value === "string") {
      const wanted = value.trim().toLowerCase();
      value = def.opciones.find((o) => o.trim().toLowerCase() === wanted) ?? value;
    }
    if (value === null) {
      if (def.requerido && !def.oculto) fail(key, `falta el campo «${key}»`);
      else if (options.create && def.alta && !def.oculto) fail(key, `falta el campo «${key}»${def.etiqueta ? ` (${def.etiqueta})` : ""}: los registros nuevos de esta colección lo piden`);
      clean[key] = null;
      continue;
    }
    if (!Object.hasOwn(CHECKS, def.tipo) && def.tipo !== "dinero") {
      fail(key, `el campo «${key}» tiene un tipo desconocido: ${String(def.tipo)}`);
      continue;
    }
    if (def.tipo === "dinero") {
      const converted = toCents(value, options.unit);
      if ("why" in converted) {
        fail(key, `el campo «${key}» ${converted.why}`);
        continue;
      }
      value = converted.cents;
      if (!isCents(value)) {
        fail(key, `el campo «${key}» es demasiado grande para guardarse: revisa que los ceros estén bien`);
        continue;
      }
    } else if (!CHECKS[def.tipo](value)) {
      fail(key, `el campo «${key}» no es de tipo ${def.tipo}: ${HELP[def.tipo]}`);
      continue;
    }
    if (def.opciones && !def.opciones.includes(value as string)) {
      fail(key, `el campo «${key}» es uno de: ${def.opciones.join(", ")}`);
      continue;
    }
    const shown = (n: number) => (def.tipo === "dinero" ? formatMoney(n, "MXN").replace(/ MXN$/, "") : String(n));
    if (typeof def.minimo === "number" && (value as number) < def.minimo) {
      fail(key, `el campo «${key}» debe ser de al menos ${shown(def.minimo)}`);
      continue;
    }
    if (typeof def.maximo === "number" && (value as number) > def.maximo) {
      fail(key, `el campo «${key}» debe ser de a lo más ${shown(def.maximo)}`);
      continue;
    }
    if (def.moneda_en && !isCurrency(data[def.moneda_en])) {
      fail(key, `el campo «${key}» necesita su moneda en «${def.moneda_en}»`);
      continue;
    }
    clean[key] = value;
  }
  return errors.length ? { ok: false, errors } : { ok: true, data: clean };
}
