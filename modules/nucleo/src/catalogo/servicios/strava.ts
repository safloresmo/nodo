import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

// Strava. Fuentes (verificadas el 2026-12-25): developers.strava.com/docs/authentication, /docs/reference, /docs/rate-limits,
// /guidelines y strava.com/legal/api.
const pagina = z.number().int().min(1).default(1).describe("Número de página, desde 1.");

export default defineConnector({
  id: "strava",
  nombre: "Strava",
  descripcion: "Tus actividades de Strava (correr, pedalear, caminar…): distancia, tiempo, ritmo y desnivel, y tus totales.",
  aviso: "Strava solo permite mostrar tus datos a ti mismo y, según su política vigente desde junio de 2026, no deben usarse en funciones de inteligencia artificial. Por eso no los uses con el asistente ni los pases a un agente. Al enlazar a una actividad, usa «View on Strava».",
  autorizacion: "oauth",
  alcance: "persona",
  sitio: "https://developers.strava.com",
  dondeConseguirla: "No se pega una llave: se inicia sesión en Strava desde Nodo. Hace falta una aplicación propia en strava.com/settings/api (gratis).",
  credencial: { tipo: "oauth2" },
  base: "https://www.strava.com",
  dominios: ["www.strava.com"],
  oauth2: {
    autorizar: "https://www.strava.com/oauth/authorize",
    token: "https://www.strava.com/oauth/token",
    alcances: ["read", "activity:read_all", "profile:read_all"],
    separadorDeAlcances: ",",
    parametrosDeAutorizar: { response_type: "code", approval_prompt: "auto" },
    cliente: "cuerpo",
    // el token de acceso dura 6 horas y cada renovación da un token nuevo que invalida el anterior
    duracionPorOmisionS: 21600,
    margenS: 3600,
    rotaElRefresh: true,
  },
  configurarAplicacion: [
    "Entra en strava.com/settings/api con tu cuenta de Strava y crea una aplicación («My API Application»).",
    "Ponle de nombre «Nodo» (sin la palabra Strava) y una categoría y un sitio web cualquiera.",
    "En «Authorization Callback Domain» escribe solo el dominio de la dirección de retorno que se muestra arriba, sin https:// ni ruta.",
    "Guarda. Strava te muestra el «Client ID» y el «Client Secret»: pégalos en los campos de abajo.",
  ],
  avisoDeAplicacion: "Una aplicación nueva de Strava admite una sola cuenta (la tuya) hasta que Strava la revisa; para uso personal alcanza. Al desconectar, Nodo borra sus tokens pero no los revoca en Strava: hazlo en strava.com/settings/apps.",
  limites: { porMinuto: 6, porDia: 900 },
  probar: { operacion: "ver_perfil" },
  verificacion: "Verificado contra la documentación el 2026-12-25, sin probar con una llave real. Límites de Strava por omisión: 100 lecturas cada 15 minutos y 1,000 al día. Por confirmar: el máximo de «per_page» (se limita a 50) y que Strava acepte «approval_prompt».",
  operaciones: {
    ver_perfil: {
      descripcion: "Tu perfil de Strava (nombre, ciudad, id).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/v3/athlete",
      entrada: z.strictObject({}),
      respuesta: z.looseObject({ id: z.number() }),
    },
    listar_actividades: {
      descripcion: "Tus actividades, de la más reciente a la más vieja. «after» y «before» son segundos Unix.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/v3/athlete/activities",
      entrada: z.strictObject({
        page: pagina,
        per_page: z.number().int().min(1).max(50).default(10),
        after: z.number().int().min(0).optional().describe("Solo las posteriores a este instante (segundos Unix)."),
        before: z.number().int().min(0).optional().describe("Solo las anteriores a este instante (segundos Unix)."),
      }),
      respuesta: z.array(z.unknown()),
    },
    ver_actividad: {
      descripcion: "Una actividad con su detalle.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/v3/activities/{id}",
      entrada: z.strictObject({ id: z.number().int().min(1).describe("El id de la actividad.") }),
      respuesta: z.looseObject({ id: z.number() }),
    },
    ver_totales: {
      descripcion: "Tus totales (recientes, del año y de siempre) por tipo de actividad. Hace falta tu id de atleta, que da «ver_perfil».",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/v3/athletes/{id}/stats",
      entrada: z.strictObject({ id: z.number().int().min(1).describe("Tu id de atleta de Strava.") }),
      respuesta: z.looseObject({}),
    },
  },
});
