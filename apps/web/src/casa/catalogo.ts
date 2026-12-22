/** Lo que se sugiere al armar la casa: la persona marca lo que quiera y cambia la frecuencia; nada se crea sin confirmar. */

export const FRECUENCIAS_DIAS: { dias: number; texto: string }[] = [
  { dias: 1, texto: "Todos los días" },
  { dias: 2, texto: "Cada 2 días" },
  { dias: 3, texto: "Cada 3 días" },
  { dias: 7, texto: "Cada semana" },
  { dias: 14, texto: "Cada 2 semanas" },
  { dias: 30, texto: "Cada mes" },
];

export interface QuehacerComun {
  tarea: string;
  dias: number;
  cuarto: string;
}
export const QUEHACERES_COMUNES: QuehacerComun[] = [
  { tarea: "Barrer y trapear", dias: 3, cuarto: "Sala" },
  { tarea: "Limpiar el baño", dias: 7, cuarto: "Baño" },
  { tarea: "Lavar la ropa", dias: 7, cuarto: "Lavandería" },
  { tarea: "Lavar los trastes", dias: 1, cuarto: "Cocina" },
  { tarea: "Sacar la basura", dias: 2, cuarto: "Toda la casa" },
  { tarea: "Cambiar las sábanas", dias: 14, cuarto: "Recámara" },
  { tarea: "Limpiar el refri", dias: 30, cuarto: "Cocina" },
  { tarea: "Regar las plantas", dias: 3, cuarto: "Patio" },
];

export interface Basico {
  producto: string;
  minimo: number;
}
export const BASICOS_DE_DESPENSA: Basico[] = [
  { producto: "Arroz", minimo: 1 },
  { producto: "Frijol", minimo: 1 },
  { producto: "Pasta", minimo: 2 },
  { producto: "Aceite", minimo: 1 },
  { producto: "Azúcar", minimo: 1 },
  { producto: "Sal", minimo: 1 },
  { producto: "Café", minimo: 1 },
  { producto: "Leche", minimo: 2 },
  { producto: "Huevo", minimo: 6 },
  { producto: "Papel de baño", minimo: 4 },
  { producto: "Jabón de trastes", minimo: 1 },
  { producto: "Detergente", minimo: 1 },
];

export interface MantenimientoComun {
  concepto: string;
  meses: number;
}
/** Revisiones de una casa y cada cuántos meses suelen tocar; la persona cambia la periodicidad. */
export const MANTENIMIENTOS_COMUNES: MantenimientoComun[] = [
  { concepto: "Limpiar el tinaco", meses: 6 },
  { concepto: "Cambiar el filtro del agua", meses: 6 },
  { concepto: "Revisar el tanque de gas", meses: 12 },
  { concepto: "Fumigar", meses: 6 },
  { concepto: "Revisar el boiler", meses: 12 },
  { concepto: "Revisar el extintor", meses: 12 },
];
export const PERIODOS_EN_MESES: { meses: number; texto: string }[] = [
  { meses: 1, texto: "Cada mes" },
  { meses: 3, texto: "Cada 3 meses" },
  { meses: 6, texto: "Cada 6 meses" },
  { meses: 12, texto: "Cada año" },
  { meses: 24, texto: "Cada 2 años" },
];
