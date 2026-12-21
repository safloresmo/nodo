// El cargador que se pega una sola vez en Scriptable: baja de Nodo el guion vigente del widget (GET /w/scriptable.js),
// lo guarda y lo corre; sin red usa la última copia. El enlace del widget no está aquí: va en «Parameter» del widget.
export function cargadorScriptable(origen: string): string {
  return `// Cargador del widget de Nodo. El enlace del widget va en «Parameter», no aquí.
const SITIO = ${JSON.stringify(origen)};
const archivos = FileManager.local();
const copia = archivos.joinPath(archivos.documentsDirectory(), "nodo-widget.js");
let codigo = null;
try {
  const r = new Request(SITIO + "/w/scriptable.js");
  r.timeoutInterval = 15;
  const texto = await r.loadString();
  if (r.response && r.response.statusCode === 200 && texto.includes("Script.setWidget")) {
    archivos.writeString(copia, texto);
    codigo = texto;
  }
} catch (e) {}
if (!codigo && archivos.fileExists(copia)) codigo = archivos.readString(copia);
if (codigo) {
  await new Function("return (async () => {\\n" + codigo + "\\n})();")();
} else {
  const w = new ListWidget();
  w.addText("No se pudo bajar el widget de Nodo y no hay copia guardada.").font = Font.systemFont(12);
  w.url = SITIO;
  if (config.runsInWidget) Script.setWidget(w);
  else await w.presentSmall();
  Script.complete();
}
`;
}
