import { defineConnector, firmaHmacValida, sincronizadorDe } from "@nodo/plugin-sdk";
import { z } from "zod";

const pagina = z.number().int().min(1).default(1).describe("Número de página, desde 1.");
const tamano = (max: number) => z.number().int().min(1).max(max).default(5).describe(`Cuántos por página (hasta ${max}).`);

export default defineConnector({
  id: "hevy",
  nombre: "Hevy",
  descripcion: "Tus entrenamientos, rutinas y plantillas de ejercicios de la app de entrenamiento Hevy.",
  // Dos formas de conectar: iniciar sesión en Hevy (OAuth, para cualquier cuenta) o pegar tu llave personal (solo con Hevy Pro).
  autorizacion: "ambas",
  alcance: "persona",
  sitio: "https://developers.hevy.com",
  dondeConseguirla: "Con tu llave personal: en developers.hevy.com, botón «View my public API key» (Hevy la ofrece solo con su suscripción Pro). Sin llave: «Conectar con Hevy» te lleva a iniciar sesión en Hevy.",
  credencial: { tipo: "cabecera", nombre: "api-key" },
  // Fuente: https://developers.hevy.com/authentication (direcciones, canje, renovación, caducidad y avisos) y
  // https://developers.hevy.com/rate-limits. No hay PKCE ni revocación documentados: por confirmar.
  oauth2: {
    autorizar: "https://hevy.com/oauth/authorize",
    token: "https://hevy.com/api/token",
    // los alcances se eligen al crear la aplicación en Hevy y la documentación no muestra el parámetro `scope`: no se manda
    // (por confirmar). Son los que Nodo usa; `read-routine` está disponible si se añaden rutinas.
    alcances: ["read-workout", "read-exercise", "read-body-measurement", "read-profile"],
    enviarAlcances: false,
    // el ejemplo de la documentación no lleva `response_type`
    parametrosDeAutorizar: {},
    cliente: "cuerpo",
    // el token de acceso dura 1 hora y cada token de renovación sirve una sola vez (la respuesta trae el siguiente)
    duracionPorOmisionS: 3600,
    margenS: 300,
    rotaElRefresh: true,
  },
  configurarAplicacion: [
    "Entra en developers.hevy.com con tu cuenta de Hevy (crear una aplicación pide Hevy Pro) y abre «OAuth apps».",
    "Pulsa «Create an app». Ponle el nombre «Nodo» (puede llevar «Hevy» si dice que es un complemento).",
    "En «Redirect URIs» escribe exactamente la dirección de retorno que se muestra arriba, sin añadir ni quitar nada.",
    "En «Scopes» marca read-workout, read-exercise, read-body-measurement y read-profile (solo lectura; read-routine es opcional).",
    "Si quieres que Hevy avise a Nodo al guardar un entrenamiento, pon en «Webhook URL» la dirección de aviso que se muestra arriba. Es opcional.",
    "Guarda. Hevy te muestra el «Client ID» y el «Client secret» una sola vez: pégalos en los campos de abajo.",
  ],
  avisoDeAplicacion: "Con hasta 10 cuentas de Hevy funciona sin revisión. Para abrirla a más personas, Hevy revisa la aplicación («Apply for review»).",
  // https://developers.hevy.com/authentication, «App webhooks»: POST con {type, workoutId, userId} y `Hevy-Signature:
  // sha256=<HMAC-SHA256 hex del cuerpo, con el secreto del cliente>`. Responder 200 en 5 segundos.
  webhook: {
    sincronizacion: "entrenos",
    verificar: (cuerpo, cabeceras, secreto) => firmaHmacValida(secreto, cuerpo, cabeceras["hevy-signature"]),
    identificar: (cuerpo) => {
      const c = cuerpo as { type?: unknown; userId?: unknown } | null;
      return c?.type === "workout.created" && typeof c.userId === "string" && c.userId.length <= 80 ? c.userId : null;
    },
  },
  base: "https://api.hevyapp.com",
  dominios: ["api.hevyapp.com"],
  limites: { porMinuto: 30, porDia: 2000 },
  probar: { operacion: "contar_entrenos" },
  // trae los entrenamientos al área de Salud: el cuerpo lo pone el módulo (la librería no importa de los módulos)
  escribe: { modulo: "salud", colecciones: ["entrenos", "ejercicios", "series"] },
  sincronizaciones: [
    {
      id: "entrenos",
      descripcion: "Tus entrenamientos con sus ejercicios y series, cada 30 minutos.",
      cadaMinutos: 30,
      coleccion: "entrenos",
      // un entrenamiento migrado sin hora de inicio: se adopta el del mismo día y nombre en vez de crear otro
      sinInstante: { vacio: "inicio", claves: ["fecha", "origen"], texto: "actividad" },
      traer: (ctx) => {
        const traer = sincronizadorDe("hevy.entrenos");
        if (!traer) throw new Error("el módulo de Salud no está cargado: esta sincronización no tiene dónde escribir");
        return traer(ctx);
      },
    },
  ],
  verificacion: "Con llave: verificado contra la documentación (cabecera, rutas y paginación), sin probar con una llave real. Con OAuth: construido contra la documentación de developers.hevy.com y un Hevy falso, sin probar con la aplicación real; por confirmar: si Hevy revoca tokens, si admite PKCE y si la petición de autorización acepta `scope`.",
  operaciones: {
    contar_entrenos: {
      descripcion: "Cuántos entrenamientos tienes en Hevy.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v1/workouts/count",
      entrada: z.strictObject({}),
      respuesta: z.looseObject({ workout_count: z.number() }),
    },
    listar_entrenos: {
      descripcion: "Tus entrenamientos, del más reciente al más viejo, de a pocos.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v1/workouts",
      entrada: z.strictObject({ page: pagina, pageSize: tamano(10) }),
      respuesta: z.looseObject({ page: z.number(), page_count: z.number(), workouts: z.array(z.unknown()) }),
    },
    ver_entreno: {
      descripcion: "Un entrenamiento con sus ejercicios y series.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v1/workouts/{id}",
      entrada: z.strictObject({ id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/, "el id de un entrenamiento de Hevy") }),
      respuesta: z.looseObject({ id: z.string() }),
    },
    cambios_desde: {
      descripcion: "Entrenamientos creados, cambiados o borrados desde una fecha.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v1/workouts/events",
      entrada: z.strictObject({ page: pagina, pageSize: tamano(10), since: z.iso.datetime().describe("Fecha y hora ISO 8601, por ejemplo 2026-12-01T00:00:00Z.") }),
      respuesta: z.looseObject({ page: z.number(), page_count: z.number(), events: z.array(z.unknown()) }),
    },
    listar_rutinas: {
      descripcion: "Tus rutinas guardadas.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v1/routines",
      entrada: z.strictObject({ page: pagina, pageSize: tamano(10) }),
      respuesta: z.looseObject({ page: z.number(), page_count: z.number(), routines: z.array(z.unknown()) }),
    },
    listar_ejercicios: {
      descripcion: "Las plantillas de ejercicios (las de Hevy y las tuyas).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v1/exercise_templates",
      entrada: z.strictObject({ page: pagina, pageSize: tamano(100) }),
      respuesta: z.looseObject({ page: z.number(), page_count: z.number(), exercise_templates: z.array(z.unknown()) }),
    },
  },
});
