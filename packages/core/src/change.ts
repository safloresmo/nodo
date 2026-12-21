import { DomainError } from "./errors.ts";
import { type FieldDef, type Schema, type ValidateOptions, validateRecord } from "./schema.ts";

/** El estado de un registro en un momento: lo que se guarda en el libro como «antes» y «después». */
export interface Snapshot {
  data: Record<string, unknown>;
  version: number;
  archived: boolean;
}

export type Change =
  | { kind: "create"; data: Record<string, unknown> }
  | { kind: "update"; patch: Record<string, unknown>; version: number }
  | { kind: "archive"; version: number }
  | { kind: "restore"; version: number };

export interface Plan {
  action: Change["kind"] | "undo";
  before: Snapshot | null;
  after: Snapshot;
}

function requireReason(reason: unknown): void {
  if (typeof reason !== "string" || reason.trim() === "") {
    throw new DomainError("invalido", "falta el motivo: toda escritura dice por qué se hace");
  }
}

function validated(schema: Schema, data: unknown, options: ValidateOptions): Record<string, unknown> {
  const result = validateRecord(schema, data, options);
  if (!result.ok) throw new DomainError("invalido", result.errors.map((e) => e.message).join("; "), result.errors);
  return result.data;
}

/**
 * Decide qué escribir para un cambio, sin tocar la base. Lanza DomainError si no procede.
 * `current` es el registro tal como está hoy, o null al crear.
 */
export function planChange(schema: Schema, current: Snapshot | null, change: Change, reason: unknown, unit?: ValidateOptions["unit"]): Plan {
  requireReason(reason);

  if (change.kind === "create") {
    return { action: "create", before: null, after: { data: validated(schema, change.data, { create: true, unit }), version: 1, archived: false } };
  }

  if (!current) throw new DomainError("no_existe", "el registro no existe o no lo puedes ver");
  if (change.version !== current.version) {
    throw new DomainError("conflicto", `el registro va en la versión ${current.version} y mandaste la ${change.version}: vuelve a leerlo`, { version: current.version });
  }
  const next = (patch: Partial<Snapshot>): Snapshot => ({ ...current, ...patch, version: current.version + 1 });

  if (change.kind === "archive") {
    if (current.archived) throw new DomainError("invalido", "el registro ya está archivado");
    return { action: "archive", before: current, after: next({ archived: true }) };
  }
  if (change.kind === "restore") {
    if (!current.archived) throw new DomainError("invalido", "el registro no está archivado");
    return { action: "restore", before: current, after: next({ archived: false }) };
  }

  if (current.archived) throw new DomainError("invalido", "el registro está archivado: restáuralo antes de cambiarlo");
  const keys = Object.keys(change.patch ?? {});
  if (keys.length === 0) throw new DomainError("invalido", "no mandaste ningún campo que cambiar");

  // Primera pasada: solo los campos que llegan, en su unidad. La moneda de un dinero puede
  // no venir en el parche, así que aquí no se exige; se comprueba con el registro completo.
  const partial: Record<string, FieldDef> = {};
  for (const key of keys) {
    const def = schema.campos[key];
    if (def) partial[key] = { ...def, moneda_en: undefined };
  }
  const patch = validated({ campos: partial }, change.patch, { unit });
  // Segunda pasada: el registro entero, que ya está en centavos.
  const data = validated(schema, { ...current.data, ...patch }, { unit: "centavos" });
  return { action: "update", before: current, after: next({ data }) };
}

/** Lo que dejó un renglón del libro, para poder invertirlo. */
export interface LedgerEntry {
  before: Snapshot | null;
  after: Snapshot;
}

/**
 * Decide cómo deshacer un renglón. Solo procede si el registro sigue como lo dejó ese renglón:
 * deshacer algo que otro cambio ya pisó borraría ese otro cambio.
 */
export function planUndo(entry: LedgerEntry, current: Snapshot | null, reason: unknown): Plan {
  requireReason(reason);
  if (!current) throw new DomainError("no_existe", "el registro no existe o no lo puedes ver");
  if (current.version !== entry.after.version) {
    throw new DomainError("conflicto", "el registro cambió después de ese renglón: deshaz primero lo más reciente", { version: current.version });
  }
  const version = current.version + 1;
  // lo creado no se borra: se archiva
  const after: Snapshot = entry.before ? { ...entry.before, version } : { ...current, archived: true, version };
  return { action: "undo", before: current, after };
}
