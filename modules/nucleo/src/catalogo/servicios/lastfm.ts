import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

const periodo = z.enum(["7day", "1month", "3month", "6month", "12month", "overall"]).default("7day").describe("7day: la última semana; 1month: el último mes.");
const limite = (max: number, por: number) => z.number().int().min(1).max(max).default(por).describe(`Cuántos (hasta ${max}).`);

export default defineConnector({
  id: "lastfm",
  nombre: "Last.fm",
  descripcion: "La música que escuchas: tus artistas y canciones más escuchados de la semana y lo último que sonó. Se muestra en Ver y jugar.",
  aviso: "Last.fm es para uso no comercial. Solo se leen tus reproducciones («scrobbles»); para que haya datos, tu cuenta debe recibirlas (Spotify y otros se conectan desde last.fm/settings/applications) y tu perfil no debe ocultarlas.",
  autorizacion: "llave",
  alcance: "persona",
  sitio: "https://www.last.fm/api",
  dondeConseguirla: "Entra a last.fm/api/account/create con tu cuenta, ponle cualquier nombre y descripción a la aplicación (puedes dejar vacíos los demás datos) y pega aquí la «API key». En «Tu usuario» pon tu nombre de usuario de Last.fm.",
  ajustes: z.strictObject({
    usuario: z.string().trim().min(2).max(15).regex(/^[A-Za-z][A-Za-z0-9_-]*$/, "tu nombre de usuario de Last.fm: letras, números, guion y guion bajo").meta({ title: "Tu usuario de Last.fm", description: "El nombre con el que entras a Last.fm." }),
  }),
  credencial: { tipo: "consulta", nombre: "api_key" },
  base: "https://ws.audioscrobbler.com",
  dominios: ["ws.audioscrobbler.com"],
  limites: { porMinuto: 20, porDia: 2000 },
  probar: { operacion: "ultimas", entrada: { limit: 1 } },
  verificacion: "Construido contra la documentación conocida de la API de Last.fm (métodos user.getRecentTracks, getTopArtists y getTopTracks) y un Last.fm falso en las pruebas, sin probar con una llave real.",
  operaciones: {
    ultimas: {
      descripcion: "Lo último que sonó en tu cuenta; si algo suena ahora, viene primero con «@attr.nowplaying».",
      efecto: "lee",
      metodo: "GET",
      ruta: "/2.0/",
      entrada: z.strictObject({ limit: limite(10, 1) }),
      construir: (e, a) => ({ ruta: "/2.0/", consulta: { method: "user.getrecenttracks", user: String(a.usuario), limit: e.limit as number, format: "json" } }),
      respuesta: z.looseObject({}),
    },
    artistas: {
      descripcion: "Tus artistas más escuchados en un periodo.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/2.0/",
      entrada: z.strictObject({ period: periodo, limit: limite(20, 5) }),
      construir: (e, a) => ({ ruta: "/2.0/", consulta: { method: "user.gettopartists", user: String(a.usuario), period: e.period as string, limit: e.limit as number, format: "json" } }),
      respuesta: z.looseObject({}),
    },
    canciones: {
      descripcion: "Tus canciones más escuchadas en un periodo.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/2.0/",
      entrada: z.strictObject({ period: periodo, limit: limite(20, 5) }),
      construir: (e, a) => ({ ruta: "/2.0/", consulta: { method: "user.gettoptracks", user: String(a.usuario), period: e.period as string, limit: e.limit as number, format: "json" } }),
      respuesta: z.looseObject({}),
    },
  },
});
