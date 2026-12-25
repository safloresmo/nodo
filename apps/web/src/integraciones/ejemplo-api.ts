/** Un esquema JSON como lo trae /api/docs (solo lo que usan las acciones). */
export type Esquema = {
  type?: string | string[];
  properties?: Record<string, Esquema>;
  required?: string[];
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  items?: Esquema;
  anyOf?: Esquema[];
  oneOf?: Esquema[];
  format?: string;
  description?: string;
  minimum?: number;
};

const UUID = "00000000-0000-7000-8000-000000000000";

const porNombre: [RegExp, unknown][] = [
  [/motivo/, "Prueba desde la API"],
  [/nombre|titulo|concepto|texto|nota/, "Ejemplo"],
  [/monto|importe|precio|total/, "150.00"],
  [/fecha|dia/, "2026-12-24"],
  [/version/, 1],
];

/** Un cuerpo de ejemplo con valores verosímiles: los campos obligatorios y los que tienen valor por defecto. */
export function ejemploDe(e: Esquema | undefined, campo = ""): unknown {
  if (!e) return null;
  if (e.const !== undefined) return e.const;
  if (e.enum?.length) return e.enum[0];
  if (e.default !== undefined) return e.default;
  const variantes = e.oneOf ?? e.anyOf;
  if (variantes?.length) return ejemploDe(variantes.find((v) => v.type !== "null") ?? variantes[0], campo);
  const tipo = Array.isArray(e.type) ? (e.type.find((t) => t !== "null") ?? "null") : e.type;
  if (tipo === "object" || e.properties) {
    const pedidos = new Set(e.required ?? []);
    const salida: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(e.properties ?? {})) if (pedidos.has(k)) salida[k] = ejemploDe(v, k);
    return salida;
  }
  if (tipo === "array") return e.items ? [ejemploDe(e.items, campo)] : [];
  if (tipo === "boolean") return false;
  if (tipo === "integer" || tipo === "number") return (porNombre.find(([r]) => r.test(campo))?.[1] as number | undefined) ?? e.minimum ?? 1;
  if (tipo === "string") {
    if (e.format === "uuid" || /(^|_)(id|area|espacio|coleccion|registro|tablero)$/.test(campo)) return UUID;
    if (e.format === "date") return "2026-12-24";
    if (e.format === "date-time") return "2026-12-24T12:00:00Z";
    return (porNombre.find(([r]) => r.test(campo))?.[1] as string | undefined) ?? "Ejemplo";
  }
  return null;
}

export type Campo = { nombre: string; tipo: string; obligatorio: boolean; valores?: string[]; descripcion?: string };

const tipoDe = (e: Esquema): string => {
  if (e.enum) return "opción";
  const v = e.oneOf ?? e.anyOf;
  if (v?.length) return tipoDe(v.find((x) => x.type !== "null") ?? v[0]!);
  const t = Array.isArray(e.type) ? e.type.find((x) => x !== "null") : e.type;
  if (t === "array") return `lista de ${e.items ? tipoDe(e.items) : "valores"}`;
  return ({ string: "texto", integer: "entero", number: "número", boolean: "sí/no", object: "objeto" } as Record<string, string>)[t ?? ""] ?? "valor";
};

/** Los campos de primer nivel de una entrada, para mostrarlos en una lista. */
export function camposDe(e: Esquema | undefined): Campo[] {
  const pedidos = new Set(e?.required ?? []);
  return Object.entries(e?.properties ?? {}).map(([nombre, v]) => ({
    nombre,
    tipo: tipoDe(v),
    obligatorio: pedidos.has(nombre),
    valores: v.enum?.map(String),
    descripcion: v.description,
  }));
}
