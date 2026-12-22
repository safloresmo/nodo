// Una celda de CSV, la misma para la exportación de datos y para lo que la web descarga.

/** Una celda: comillas si hace falta, y un texto nunca como fórmula (= + - @) para quien lo abra en una hoja de cálculo. Un número no es texto. */
export function celdaCsv(valor: unknown, esTexto = true): string {
  if (valor === null || valor === undefined) return "";
  let texto = typeof valor === "string" ? valor : String(valor);
  if (esTexto && typeof valor === "string" && /^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[",\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}
