// Lo que la página de «Integraciones» enseña para conectar asistentes y herramientas de programación al servidor MCP de Nodo.
// `{url}` en un texto es la dirección del servidor; lo que va entre `comillas invertidas` se pinta como código.

const aBase64 = (texto: string) => btoa(texto);
const config = (url: string) => JSON.stringify({ url });

/** Botón de un clic de Cursor: la configuración va en base64url dentro del enlace. */
export function enlaceCursor(url: string): string {
  const b64 = aBase64(config(url)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=nodo&config=${b64}`;
}

/** Botón de un clic de LM Studio: base64 y luego codificado para la dirección. */
export function enlaceLmStudio(url: string): string {
  return `lmstudio://add_mcp?name=nodo&config=${encodeURIComponent(aBase64(config(url)))}`;
}

export const comandoVsCode = (url: string) => `code --add-mcp '${JSON.stringify({ name: "nodo", type: "http", url })}'`;

export interface Asistente {
  id: string;
  nombre: string;
  /** Pantalla exacta donde se añade el conector, si existe una dirección fija. */
  abrir?: { url: string; texto: string };
  /** Cómo inicia sesión: no hace falta llave cuando es OAuth confirmado. */
  sesion: string;
  pasos: string[];
  /** Comandos para copiar (asistentes que corren en un servidor propio). */
  comandos?: string[];
  nota?: string;
}

const AUTO = "Inicio de sesión automático (OAuth): no hace falta crear una llave";

export const ASISTENTES: Asistente[] = [
  {
    id: "claude",
    nombre: "Claude y Claude Duet",
    abrir: { url: "https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Nodo&connectorUrl={url}", texto: "Añadir a Claude" },
    sesion: AUTO,
    pasos: ["El botón abre Claude con el nombre y la dirección ya puestos.", "Revisa y pulsa «Add».", "Pulsa «Connect» y elige las áreas que verá."],
    nota: "Claude Duet usa los conectores de tu cuenta de Claude. Una vez añadido, funciona también en el móvil.",
  },
  {
    id: "chatgpt",
    nombre: "ChatGPT y Dots",
    abrir: { url: "https://chatgpt.com/plugins", texto: "Abrir conectores" },
    sesion: AUTO,
    pasos: ["Pulsa «+» y elige «Add custom MCP server».", "Escribe un nombre y pega la dirección.", "Crea y conecta; entra con tu cuenta de Nodo."],
    nota: "Solo en la web y en cuentas Business o Enterprise. Dots usa los plugins de ChatGPT: después dale acceso al de Nodo.",
  },
  {
    id: "grok",
    nombre: "Grok y Grok Bot",
    abrir: { url: "https://grok.com/connectors", texto: "Abrir conectores" },
    sesion: "Inicio de sesión automático sin confirmar: si no te lo pide, crea una llave",
    pasos: ["Pulsa «New Connector» y elige «Custom».", "Pega la dirección de Nodo.", "Guarda y conecta."],
    nota: "Grok Bot no tiene pantalla: escríbele «añade un servidor personalizado» con la dirección y autoriza en la tarjeta que te muestra.",
  },
  {
    id: "muse",
    nombre: "Muse (Meta)",
    sesion: "No inicia sesión sola: si te pide una llave, créala",
    pasos: ["No tiene pantalla de conectores: copia este mensaje y pégalo en su chat.", "Sigue lo que te indique."],
  },
  {
    id: "gemini",
    nombre: "Gemini (app)",
    abrir: { url: "https://gemini.google.com/apps", texto: "Abrir apps conectadas" },
    sesion: "Inicio de sesión automático sin confirmar",
    pasos: ["Pulsa «Add a custom app».", "Pega la dirección de Nodo y pulsa Next.", "Sigue las instrucciones para entrar a Nodo."],
    nota: "Solo en cuentas personales de EE. UU. y en inglés. Para otras cuentas usa Gemini CLI, abajo.",
  },
  {
    id: "lechat",
    nombre: "Le Chat (Mistral)",
    abrir: { url: "https://chat.mistral.ai", texto: "Abrir Le Chat" },
    sesion: "Inicio de sesión automático sin confirmar",
    pasos: ["Entra en Connectors y pulsa «+ Add Connector».", "Elige «Custom MCP Connector».", "Pega la dirección de Nodo."],
  },
  {
    id: "perplexity",
    nombre: "Perplexity",
    abrir: { url: "https://www.perplexity.ai/computer/plugins", texto: "Abrir conectores" },
    sesion: AUTO,
    pasos: ["Pulsa «Add custom» y luego «Add MCP connector».", "Elige «Remote» y pega la dirección de Nodo.", "Pulsa «Connect» para entrar a Nodo."],
  },
  {
    id: "hermes",
    nombre: "Hermes Agent y OpenBot",
    sesion: AUTO,
    pasos: ["Hermes Agent corre en tu servidor: ejecuta este comando allí; abre el inicio de sesión solo.", "OpenBot usa los agentes de terminal de «Programación», en su servidor."],
    comandos: ["hermes mcp add nodo --url {url} --auth oauth"],
  },
];

export interface Herramienta {
  id: string;
  nombre: string;
  /** Comandos para copiar, en orden. */
  comandos?: string[];
  /** Qué hacer después de pegar el comando. */
  despues?: string;
  /** Una línea de dónde se añade, cuando no hay comando ni botón. */
  donde?: string;
  /** Botón de un clic: dirección ya construida. */
  boton?: (url: string) => { href: string; texto: string };
}

export const HERRAMIENTAS: Herramienta[] = [
  { id: "claude-code", nombre: "Claude Code", comandos: ["claude mcp add --transport http nodo {url}"], despues: "Dentro de Claude Code escribe /mcp para iniciar sesión." },
  { id: "codex", nombre: "Codex", comandos: ["codex mcp add nodo --url {url}", "codex mcp login nodo"], despues: "El segundo comando abre el inicio de sesión." },
  { id: "gemini-cli", nombre: "Gemini CLI", comandos: ["gemini mcp add --transport http nodo {url}"], despues: "Dentro de Gemini CLI escribe /mcp auth nodo para iniciar sesión." },
  { id: "cursor", nombre: "Cursor", boton: (u) => ({ href: enlaceCursor(u), texto: "Añadir a Cursor" }), despues: "Cursor se abre y te pide confirmar; luego inicia sesión." },
  { id: "lmstudio", nombre: "LM Studio", boton: (u) => ({ href: enlaceLmStudio(u), texto: "Añadir a LM Studio" }), despues: "LM Studio se abre y te pide confirmar." },
  { id: "vscode", nombre: "VS Code", comandos: [comandoVsCode("{url}")], despues: "Luego inicia sesión desde la lista de servidores MCP." },
  { id: "zed", nombre: "Zed", donde: "Settings → AI → MCP Servers → Add Server → Add Remote Server, pega la dirección; Zed inicia sesión solo." },
  { id: "windsurf", nombre: "Windsurf", donde: "En ~/.codeium/windsurf/mcp_config.json, dentro de «mcpServers», añade «nodo» con su «serverUrl»." },
];

export const poner = (texto: string, url: string) => texto.replaceAll("{url}", url);
