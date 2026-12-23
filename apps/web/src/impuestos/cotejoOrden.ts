// Las pestañas de Impuestos en el orden del diseño. «Cotejo» se crea al final (así un área anterior la gana sin mover nada) y aquí se
// coloca entre «Este año» y «Fechas y topes». Lo que no se conoce se queda después, en su orden.
const ORDEN = ["Este año", "Cotejo", "Fechas y topes", "Declaración", "Documentos"];
export function enOrdenDeImpuestos<T extends { nombre: string }>(lista: T[]): T[] {
  const lugar = (t: T) => {
    const i = ORDEN.indexOf(t.nombre);
    return i < 0 ? ORDEN.length : i;
  };
  return lista.map((t, i) => [t, i] as const).sort((a, b) => lugar(a[0]) - lugar(b[0]) || a[1] - b[1]).map(([t]) => t);
}
