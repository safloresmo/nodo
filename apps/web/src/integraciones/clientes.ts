// Catálogo de asistentes que se pueden conectar a Nodo. Añadir uno es añadir una entrada: la guía de «Integraciones» se pinta de aquí.
// Los pasos salen de la documentación oficial de cada uno. En los pasos,
// `{url}` es la dirección del servidor MCP, `{openapi}` la del esquema y `{llave}` el lugar de la llave; lo que va entre `comillas
// invertidas` se pinta como código. La llave nunca va en la dirección: siempre en una cabecera.

export type Via = "oauth" | "llave" | "openapi";

export interface Metodo {
  via: Via;
  /** Qué hace este camino, en pocas palabras. */
  titulo: string;
  pasos: string[];
  /** Un comando o archivo para copiar tal cual. */
  ejemplo?: { etiqueta: string; texto: string };
}

export interface ClienteDeAgente {
  id: string;
  nombre: string;
  /** Si se conecta como servidor MCP remoto; si no, solo por acciones OpenAPI. */
  mcp: boolean;
  /** Plan de pago o rol que pide, tal como lo dice el proveedor. */
  plan: string;
  /** Si se puede añadir desde el teléfono. */
  movil: string;
  metodos: Metodo[];
  nota?: string;
  /** Página oficial donde se confirmó. */
  fuente: string;
}

export const VIAS: Record<Via, string> = { oauth: "Con inicio de sesión", llave: "Con llave", openapi: "Con OpenAPI" };

export const CLIENTES: ClienteDeAgente[] = [
  {
    id: "claude",
    nombre: "Claude (web, escritorio y móvil)",
    mcp: true,
    plan: "Free (un conector), Pro, Max, Ultra, Team y Enterprise. En Team y Enterprise lo añade un Owner.",
    movil: "Se añade desde claude.ai o la app de escritorio; una vez añadido, también funciona en la app del teléfono.",
    metodos: [
      {
        via: "oauth",
        titulo: "Con inicio de sesión (recomendado)",
        pasos: [
          "Abre `claude.ai/customize/connectors` en el navegador y elige Add, luego Add custom connector.",
          "Pega `{url}` y pulsa Continue. No le añadas nada detrás.",
          "Deja el inicio de sesión que Claude marca como Detected (OAuth con registro automático) y pulsa Add, luego Connect.",
          "Nodo te pedirá entrar si no lo has hecho. Elige las áreas y el nivel que verá Claude y pulsa Autorizar.",
        ],
      },
      {
        via: "llave",
        titulo: "Con llave",
        pasos: [
          "Crea una llave en esta página y cópiala.",
          "En Add custom connector pega `{url}` y pulsa Continue.",
          "En el método de acceso elige API key, en Send as elige Authorization: Bearer y pega solo la llave, sin escribir Bearer.",
          "Pulsa Add. Claude no deja editar las credenciales después: si te equivocas, borra el conector y créalo otra vez.",
        ],
      },
    ],
    nota: "Claude llama desde la nube de Anthropic, no desde tu teléfono: Nodo debe poder abrirse desde internet. Nunca pongas la llave en la dirección.",
    fuente: "https://claude.com/docs/connectors/custom/add-unlisted.md",
  },
  {
    id: "claude-code",
    nombre: "Claude Code",
    mcp: true,
    plan: "Cualquiera.",
    movil: "No aplica: corre en tu computadora.",
    metodos: [
      {
        via: "oauth",
        titulo: "Con inicio de sesión",
        pasos: ["Ejecuta el comando de abajo.", "Dentro de Claude Code escribe `/mcp`, elige nodo y autentica: se abre el navegador para entrar a Nodo y elegir las áreas."],
        ejemplo: { etiqueta: "Comando", texto: "claude mcp add --transport http nodo {url}" },
      },
      {
        via: "llave",
        titulo: "Con llave",
        pasos: ["Crea una llave en esta página y cambia TU_LLAVE por ella."],
        ejemplo: { etiqueta: "Comando", texto: 'claude mcp add --transport http nodo {url} --header "Authorization: Bearer {llave}"' },
      },
    ],
    fuente: "https://code.claude.com/docs/en/mcp",
  },
  {
    id: "chatgpt",
    nombre: "ChatGPT",
    mcp: true,
    plan: "Business: solo admins y owners. Enterprise y Edu: admins y owners, o miembros con permiso. Free, Plus y Pro: OpenAI no lo dice en su ayuda.",
    movil: "No: solo desde la web.",
    metodos: [
      {
        via: "oauth",
        titulo: "Con inicio de sesión",
        pasos: [
          "En chatgpt.com abre Plugins, pulsa + y elige Add custom MCP server.",
          "Pon un nombre y, en Connection, pega `{url}`.",
          "En autenticación elige OAuth. Marca la casilla de que entiendes y pulsa Create as a plugin.",
          "Instala el plugin y entra a Nodo cuando te lo pida, eligiendo las áreas que verá.",
        ],
      },
    ],
    nota: "La documentación de OpenAI no describe pegar una llave en la interfaz de ChatGPT, así que aquí solo vale el inicio de sesión. OpenAI retira los GPT con acciones (OpenAPI): su ayuda da el 11 de diciembre de 2026 como fecha estándar.",
    fuente: "https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt",
  },
  {
    id: "gemini",
    nombre: "Gemini (app web)",
    mcp: true,
    plan: "Cuenta de Google personal (no de trabajo ni de escuela), mayor de 18 años, en Estados Unidos y con la app en inglés; Google no menciona planes de pago.",
    movil: "No se añade desde el teléfono; una vez añadido funciona también ahí.",
    metodos: [
      {
        via: "oauth",
        titulo: "Con inicio de sesión",
        pasos: [
          "En gemini.google.com abre Settings, Connected Apps, y en Custom apps pulsa Add a custom app.",
          "Pega `{url}` y pulsa Next. Gemini se registra solo y te lleva a Nodo para entrar y elegir áreas.",
          "En una conversación llámalo escribiendo `@` y su nombre. Gemini pide confirmación antes de escribir.",
        ],
      },
    ],
    nota: "Google no describe llaves ni cabeceras fijas en la app. Para desarrolladores existe gemini.google.com/devmode, con registro dinámico o con un identificador de cliente manual.",
    fuente: "https://support.google.com/gemini/answer/17209137",
  },
  {
    id: "gemini-cli",
    nombre: "Gemini CLI",
    mcp: true,
    plan: "Cualquiera.",
    movil: "No aplica: corre en tu computadora.",
    metodos: [
      {
        via: "llave",
        titulo: "Con llave",
        pasos: ["Crea una llave en esta página.", "Añade esto a `settings.json` de Gemini CLI, cambiando TU_LLAVE. Su página dice que fue reemplazada por Antigravity CLI el 18 de junio de 2026; confirma ahí el archivo."],
        ejemplo: { etiqueta: "settings.json", texto: '{\n  "mcpServers": {\n    "nodo": {\n      "httpUrl": "{url}",\n      "headers": { "Authorization": "Bearer {llave}" }\n    }\n  }\n}' },
      },
    ],
    fuente: "https://geminicli.com/docs/tools/mcp-server/",
  },
  {
    id: "grok",
    nombre: "Grok (xAI)",
    mcp: true,
    plan: "La app dice estar disponible para todos los usuarios; en Business y Enterprise un administrador debe aprovisionar el conector.",
    movil: "No confirmado.",
    metodos: [
      {
        via: "oauth",
        titulo: "En la app, con inicio de sesión",
        pasos: ["En grok.com abre Connectors, pulsa New Connector, elige Custom y pega `{url}`.", "Si pide entrar, inicia sesión en Nodo y elige las áreas."],
      },
      {
        via: "llave",
        titulo: "En la API, con llave",
        pasos: ["La herramienta `mcp` de la API de Responses acepta `server_url` con `{url}` y el campo `authorization` con tu llave (viaja como cabecera Authorization)."],
      },
    ],
    nota: "xAI no dice si la app admite pegar una llave: sin confirmar.",
    fuente: "https://docs.grok.com/grok/connectors",
  },
  {
    id: "mistral",
    nombre: "Mistral (Le Chat)",
    mcp: true,
    plan: "Solo administradores; en Free y Pro lo es el dueño de la cuenta. Team y Enterprise: no confirmado.",
    movil: "No confirmado.",
    metodos: [
      {
        via: "llave",
        titulo: "Con llave",
        pasos: [
          "Crea una llave en esta página.",
          "En Le Chat abre Connectors, pulsa Add Connector y la pestaña Custom MCP Connector.",
          "Pon un nombre sin espacios, pega `{url}` como dirección del servidor y elige autenticación con token Bearer: pega tu llave.",
          "Pulsa Connect. Le Chat pide permiso en cada llamada; Always allow lo evita por función.",
        ],
      },
      {
        via: "oauth",
        titulo: "Con inicio de sesión",
        pasos: ["En el mismo formulario deja que Le Chat detecte la autenticación: Nodo ofrece OAuth con registro dinámico y te llevará a entrar y elegir áreas."],
      },
    ],
    fuente: "https://docs.mistral.ai/le-chat/knowledge-integrations/connectors/mcp-connectors",
  },
  {
    id: "copilot-studio",
    nombre: "Microsoft Copilot Studio",
    mcp: true,
    plan: "No confirmado en la página de Microsoft; las políticas de datos de Power Platform pueden limitarlo.",
    movil: "No confirmado.",
    metodos: [
      {
        via: "llave",
        titulo: "Con llave",
        pasos: [
          "Crea una llave en esta página.",
          "En tu agente abre Tools, Add a tool, New tool, Model Context Protocol.",
          "Pon nombre, descripción y `{url}`. En autenticación elige API key en cabecera, con el nombre de cabecera `Authorization` y el valor `Bearer ` seguido de tu llave.",
        ],
      },
      {
        via: "oauth",
        titulo: "Con inicio de sesión",
        pasos: ["En autenticación elige OAuth 2.0 con Dynamic discovery: Copilot Studio descubre y registra el cliente él solo."],
      },
    ],
    nota: "Solo admite Streamable HTTP, que es el que usa Nodo.",
    fuente: "https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-add-existing-server-to-agent",
  },
  {
    id: "github-copilot",
    nombre: "GitHub Copilot (VS Code)",
    mcp: true,
    plan: "Free, Pro, Pro+ y Max sin restricción. En Business y Enterprise la política «MCP servers in Copilot» viene desactivada.",
    movil: "No aplica: corre en VS Code.",
    metodos: [
      {
        via: "llave",
        titulo: "Con llave",
        pasos: ["Crea una llave en esta página.", "Guarda esto en `.vscode/mcp.json` (o en el archivo de usuario). VS Code te pedirá la llave al arrancar y no la escribe en el archivo."],
        ejemplo: {
          etiqueta: "mcp.json",
          texto: '{\n  "servers": {\n    "nodo": {\n      "type": "http",\n      "url": "{url}",\n      "headers": { "Authorization": "Bearer ${input:nodo-llave}" }\n    }\n  },\n  "inputs": [\n    { "id": "nodo-llave", "type": "promptString", "description": "Llave de Nodo", "password": true }\n  ]\n}',
        },
      },
    ],
    fuente: "https://code.visualstudio.com/docs/agents/reference/mcp-configuration",
  },
  {
    id: "openclaw",
    nombre: "OpenClaw",
    mcp: true,
    plan: "Ninguno: es de código abierto y corre en tu equipo.",
    movil: "No confirmado.",
    metodos: [
      {
        via: "llave",
        titulo: "Con llave",
        pasos: ["Crea una llave en esta página y ponla en la variable de entorno `MCP_TOKEN` del equipo donde corre OpenClaw.", "Registra el servidor con el comando de abajo."],
        ejemplo: { etiqueta: "Comando", texto: 'openclaw mcp set nodo \'{"url":"{url}","transport":"streamable-http","headers":{"Authorization":"Bearer ${MCP_TOKEN}"}}\'' },
      },
      {
        via: "oauth",
        titulo: "Con inicio de sesión",
        pasos: ["Registra el servidor con `\"auth\": \"oauth\"` en lugar de las cabeceras y ejecuta `openclaw mcp login nodo`. Si el navegador está en otro dispositivo, la ayuda de OpenClaw explica cómo completar con `--callback-url`."],
      },
    ],
    fuente: "https://docs.openclaw.ai/cli/mcp/transports",
  },
  {
    id: "perplexity",
    nombre: "Perplexity",
    mcp: true,
    plan: "En una organización hace falta ser administrador. El plan de pago no lo nombra su página.",
    movil: "No: las apps solo muestran los conectores ya instalados.",
    metodos: [
      {
        via: "oauth",
        titulo: "Con inicio de sesión",
        pasos: ["En Plugins elige Add custom, luego Add MCP connector, Remote.", "Pon nombre y `{url}`, elige OAuth y entra a Nodo cuando lo pida."],
      },
      {
        via: "llave",
        titulo: "Con llave",
        pasos: ["En el mismo formulario elige API Key y pega tu llave. La página no dice qué cabecera usa: si Nodo la rechaza, usa el inicio de sesión."],
      },
    ],
    fuente: "https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors",
  },
  {
    id: "raycast",
    nombre: "Raycast",
    mcp: true,
    plan: "Raycast Pro.",
    movil: "Sí: en iOS, Avatar, AI, MCP Servers y +.",
    metodos: [
      {
        via: "llave",
        titulo: "Con llave",
        pasos: ["Crea una llave en esta página.", "Añade un servidor con nombre y `{url}`. En HTTP Headers añade `Authorization` con el valor `Bearer ` seguido de tu llave."],
      },
      {
        via: "oauth",
        titulo: "Con inicio de sesión",
        pasos: ["Sin cabeceras, Raycast ofrece OAuth dinámico: te lleva a Nodo para entrar y elegir áreas."],
      },
    ],
    fuente: "https://manual.raycast.com/ai/model-context-protocol",
  },
  {
    id: "zed",
    nombre: "Zed",
    mcp: true,
    plan: "Cualquiera.",
    movil: "No aplica.",
    metodos: [
      {
        via: "llave",
        titulo: "Con llave",
        pasos: ["Crea una llave en esta página.", "En Settings, AI, MCP Servers, Add Server, Add Remote Server, o en `context_servers` de tu configuración:"],
        ejemplo: { etiqueta: "settings.json", texto: '{\n  "context_servers": {\n    "nodo": {\n      "url": "{url}",\n      "headers": { "Authorization": "Bearer {llave}" }\n    }\n  }\n}' },
      },
      {
        via: "oauth",
        titulo: "Con inicio de sesión",
        pasos: ["Sin la cabecera Authorization, Zed ofrece iniciar sesión con OAuth."],
      },
    ],
    fuente: "https://zed.dev/docs/ai/mcp",
  },
  {
    id: "open-webui",
    nombre: "Open WebUI",
    mcp: true,
    plan: "Ninguno: se instala en tu propio servidor.",
    movil: "Depende de tu instalación.",
    metodos: [
      {
        via: "llave",
        titulo: "Con llave",
        pasos: ["Crea una llave en esta página.", "En Settings, Admin, Integrations, + Add Connection, elige el tipo MCP (Streamable HTTP), pega `{url}` y como autenticación Bearer pega tu llave."],
      },
      {
        via: "openapi",
        titulo: "Con OpenAPI",
        pasos: ["Si prefieres las herramientas OpenAPI de Open WebUI, añade `{openapi}` como servidor de herramientas y usa tu llave como autenticación Bearer."],
      },
    ],
    fuente: "https://docs.openwebui.com/features/extensibility/mcp",
  },
  {
    id: "lm-studio",
    nombre: "LM Studio",
    mcp: true,
    plan: "Ninguno; versión 0.3.17 o posterior.",
    movil: "No aplica.",
    metodos: [
      {
        via: "llave",
        titulo: "Con llave",
        pasos: ["Crea una llave en esta página.", "En Program, Install, Edit mcp.json añade:"],
        ejemplo: { etiqueta: "mcp.json", texto: '{\n  "mcpServers": {\n    "nodo": {\n      "url": "{url}",\n      "headers": { "Authorization": "Bearer {llave}" }\n    }\n  }\n}' },
      },
    ],
    fuente: "https://lmstudio.ai/docs/app/mcp",
  },
  {
    id: "cline",
    nombre: "Cline",
    mcp: true,
    plan: "Ninguno.",
    movil: "No aplica.",
    metodos: [
      {
        via: "llave",
        titulo: "Con llave",
        pasos: ["Crea una llave en esta página y cambia TU_LLAVE por ella."],
        ejemplo: { etiqueta: "Comando", texto: 'cline mcp add nodo {url} --transport http --header "Authorization: Bearer {llave}" --yes' },
      },
    ],
    fuente: "https://docs.cline.bot/mcp/adding-and-configuring-servers",
  },
  {
    id: "openapi",
    nombre: "Otro asistente con acciones por OpenAPI",
    mcp: false,
    plan: "Depende del asistente.",
    movil: "Depende del asistente.",
    metodos: [
      {
        via: "openapi",
        titulo: "Con OpenAPI y llave",
        pasos: [
          "Crea una llave en esta página.",
          "Importa el esquema desde `{openapi}` (OpenAPI 3.1). Cada acción es una operación; su nombre es el mismo que en MCP.",
          "Como autenticación elige Bearer (o una cabecera `Authorization`) y pega tu llave.",
        ],
      },
    ],
    nota: "Úsalo con asistentes que no admiten MCP remoto pero sí importar un esquema. El esquema trae solo las acciones que una llave puede ejecutar.",
    fuente: "https://spec.openapis.org/oas/v3.1.0",
  },
];

/** Cambia los marcadores de un texto por las direcciones reales. */
export function rellenar(texto: string, direcciones: { url: string; openapi: string }): string {
  return texto.replaceAll("{url}", direcciones.url).replaceAll("{openapi}", direcciones.openapi).replaceAll("{llave}", "TU_LLAVE");
}
