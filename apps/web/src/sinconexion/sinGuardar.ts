/** ¿Hay algo escrito que se perdería al recargar? Un diálogo abierto o un campo con texto sin enviar. */
export function hayAlgoSinGuardar(doc: Document = document): boolean {
  if (doc.querySelector("dialog[open]")) return true;
  for (const c of doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea")) {
    if (c.value !== c.defaultValue) return true;
  }
  return false;
}
