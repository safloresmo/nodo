import type { BlockData, BlockType, DashboardDef } from "@nodo/blocks";

export type BloqueDef = DashboardDef["bloques"][number];
/** Los datos de un bloque que sí se pudieron calcular, por tipo. */
export type Ok<T extends BlockType> = Extract<BlockData, { estado: "ok"; tipo: T }>;
