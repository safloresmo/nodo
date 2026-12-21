import type { z } from "zod";

const TIPOS: Record<string, string> = { string: "un texto", number: "un número", int: "un número entero", boolean: "verdadero o falso", array: "una lista", object: "un objeto", date: "una fecha", bigint: "un número entero", null: "nulo" };
const tipo = (t: unknown) => TIPOS[String(t)] ?? String(t);

/** Un renglón en español por cada problema de la entrada; los textos propios de cada acción (`custom`) se respetan. */
export function mensajeDeEntrada(issues: readonly z.core.$ZodIssue[]): string {
  return issues
    .map((i) => {
      const donde = i.path.length ? `«${i.path.join(".")}»` : "La petición";
      const dato = i as unknown as Record<string, unknown>;
      // el texto que puso quien definió la acción (un `.regex(…, "…")`, un `.refine`) ya es el que hay que mostrar
      if (!/^(Invalid|Too |Unrecognized|Input )/.test(i.message)) return `${donde}: ${i.message}`;
      switch (i.code) {
        case "invalid_type": {
          const recibido = /received (\w+)/.exec(i.message)?.[1];
          return recibido === "undefined" ? `${donde}: falta este dato (debe ser ${tipo(dato.expected)})` : `${donde}: debe ser ${tipo(dato.expected)}`;
        }
        case "unrecognized_keys":
          return `${donde}: no existe ${(dato.keys as string[]).length === 1 ? "el campo" : "los campos"} ${(dato.keys as string[]).map((k) => `«${k}»`).join(", ")}`;
        case "too_small": {
          const n = dato.minimum;
          if (dato.origin === "string") return `${donde}: necesita al menos ${n} ${n === 1 ? "carácter" : "caracteres"}`;
          if (dato.origin === "array" || dato.origin === "set") return `${donde}: necesita al menos ${n} ${n === 1 ? "elemento" : "elementos"}`;
          return `${donde}: debe ser ${dato.inclusive === false ? "mayor que" : "al menos"} ${n}`;
        }
        case "too_big": {
          const n = dato.maximum;
          if (dato.origin === "string") return `${donde}: admite como máximo ${n} caracteres`;
          if (dato.origin === "array" || dato.origin === "set") return `${donde}: admite como máximo ${n} elementos`;
          return `${donde}: debe ser ${dato.inclusive === false ? "menor que" : "como máximo"} ${n}`;
        }
        case "invalid_value":
          return `${donde}: debe ser uno de ${(dato.values as unknown[]).map((v) => `«${v}»`).join(", ")}`;
        case "invalid_format":
          return `${donde}: no tiene el formato esperado${dato.format === "uuid" ? " (un identificador)" : ""}`;
        case "custom":
          return `${donde}: ${i.message}`;
        default:
          return `${donde}: el valor no es válido`;
      }
    })
    .join("\n");
}
