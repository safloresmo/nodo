import { defineConnector, sincronizadorDe } from "@nodo/plugin-sdk";
import { z } from "zod";

const usuario = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_.-]+$/, "solo letras, números, punto, guion y guion bajo");
const lista = z.array(z.looseObject({}));

export default defineConnector({
  id: "trakt",
  nombre: "Trakt",
  descripcion: "Lo que viste en Trakt (series y películas), lo que vas viendo y tu lista de pendientes. Llegan a Ver y jugar como títulos de tipo Serie o Película.",
  aviso: "Nodo solo lee tu perfil público de Trakt con la llave de tu aplicación: no entra a tu cuenta ni cambia nada allá. Si tu perfil es privado, no devuelve nada. No es un servicio de Trakt ni cuenta con su aval.",
  autorizacion: "llave",
  alcance: "persona",
  sitio: "https://trakt.tv/oauth/applications",
  dondeConseguirla: "Entra a trakt.tv/oauth/applications, crea una aplicación (en «Redirect uri» pon urn:ietf:wg:oauth:2.0:oob) y pega aquí su «Client ID». En «Tu usuario» pon tu nombre de usuario de Trakt, el de trakt.tv/users/<nombre>. Tu perfil debe estar en público.",
  ajustes: z.strictObject({
    usuario: usuario.meta({ title: "Tu usuario de Trakt", description: "El nombre de tu perfil: trakt.tv/users/nombre." }),
  }),
  credencial: { tipo: "cabecera", nombre: "trakt-api-key" },
  cabeceras: { "trakt-api-version": "2" },
  base: "https://api.trakt.tv",
  dominios: ["api.trakt.tv"],
  limites: { porMinuto: 20, porDia: 1000 },
  probar: { operacion: "perfil", entrada: (a) => ({ usuario: String(a.usuario ?? "") }) },
  escribe: { modulo: "ver", colecciones: ["titulos"] },
  sincronizaciones: [
    {
      id: "titulos",
      descripcion: "Lo que viste, lo que vas viendo y tu lista de pendientes, cada 6 horas.",
      cadaMinutos: 360,
      coleccion: "titulos",
      traer: (ctx) => {
        const traer = sincronizadorDe("trakt.titulos");
        if (!traer) throw new Error("el módulo de Ver y jugar no está cargado: esta sincronización no tiene dónde escribir");
        return traer(ctx);
      },
    },
  ],
  verificacion: "Construido contra la documentación conocida de la API v2 de Trakt (rutas, cabeceras y campos) y un Trakt falso en las pruebas, sin probar con una llave real.",
  operaciones: {
    perfil: {
      descripcion: "El perfil público de un usuario (sirve para comprobar la llave y el usuario).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/users/{usuario}",
      entrada: z.strictObject({ usuario }),
      respuesta: z.looseObject({}),
    },
    series_vistas: {
      descripcion: "Las series que vio, con sus temporadas y episodios vistos y la última vez («last_watched_at»). Con «extended=full» trae los episodios emitidos.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/users/{usuario}/watched/shows",
      entrada: z.strictObject({ usuario }),
      consultaFija: { extended: "full" },
      respuesta: lista,
    },
    peliculas_vistas: {
      descripcion: "Las películas que vio, con la última vez que las vio.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/users/{usuario}/watched/movies",
      entrada: z.strictObject({ usuario }),
      respuesta: lista,
    },
    pendientes_series: {
      descripcion: "Las series de su lista de pendientes («watchlist»).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/users/{usuario}/watchlist/shows",
      entrada: z.strictObject({ usuario }),
      respuesta: lista,
    },
    pendientes_peliculas: {
      descripcion: "Las películas de su lista de pendientes («watchlist»).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/users/{usuario}/watchlist/movies",
      entrada: z.strictObject({ usuario }),
      respuesta: lista,
    },
  },
});
