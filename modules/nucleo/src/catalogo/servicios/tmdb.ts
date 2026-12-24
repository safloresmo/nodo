import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

const idioma = z.string().regex(/^[a-z]{2}-[A-Z]{2}$/).default("es-MX").describe("Idioma de los textos, por ejemplo es-MX.");
const id = z.number().int().min(1).describe("El id de TMDB que dan las búsquedas.");
const consulta = z.string().trim().min(1).max(200).describe("Parte del nombre.");
const lista = z.looseObject({ results: z.array(z.unknown()) });
const ficha = z.looseObject({ id: z.number() });
const donde = z.looseObject({ id: z.number(), results: z.record(z.string(), z.unknown()) });

export default defineConnector({
  id: "tmdb",
  nombre: "TMDB",
  descripcion: "Películas y series: búsqueda, ficha con pósters, capítulos en total y próximo capítulo, y en qué plataformas verlas (en México: el país «MX» de la respuesta).",
  aviso: "Este producto usa la API de TMDB pero no está avalado ni certificado por TMDB. Su licencia gratuita es solo para uso personal y no comercial; sus datos no sirven para entrenar modelos.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://developer.themoviedb.org/docs",
  dondeConseguirla: "Crea una cuenta gratis en themoviedb.org; en Ajustes › API pide la llave de desarrollador y pega la «Clave de API» (la corta, de 32 caracteres), no el «Token de acceso».",
  credencial: { tipo: "consulta", nombre: "api_key" },
  base: "https://api.themoviedb.org",
  dominios: ["api.themoviedb.org"],
  limites: { porMinuto: 30, porDia: 2000 },
  probar: { operacion: "buscar_serie", entrada: { query: "Dark" } },
  verificacion: "Verificado contra la documentación (rutas y parámetros), sin probar con una llave real. Los pósters se arman con https://image.tmdb.org/t/p/w342 más el «poster_path»; ese servidor de imágenes no pasa por esta conexión.",
  operaciones: {
    buscar_pelicula: {
      descripcion: "Busca películas por nombre: id, título, año, resumen y «poster_path».",
      efecto: "lee",
      metodo: "GET",
      ruta: "/3/search/movie",
      entrada: z.strictObject({ query: consulta, language: idioma }),
      respuesta: lista,
    },
    buscar_serie: {
      descripcion: "Busca series por nombre: id, nombre, primer capítulo y «poster_path».",
      efecto: "lee",
      metodo: "GET",
      ruta: "/3/search/tv",
      entrada: z.strictObject({ query: consulta, language: idioma }),
      respuesta: lista,
    },
    ver_serie: {
      descripcion: "La ficha de una serie: temporadas, capítulos en total, estado y «next_episode_to_air».",
      efecto: "lee",
      metodo: "GET",
      ruta: "/3/tv/{id}",
      entrada: z.strictObject({ id, language: idioma }),
      respuesta: ficha,
    },
    ver_pelicula: {
      descripcion: "La ficha de una película: duración, estado y «poster_path».",
      efecto: "lee",
      metodo: "GET",
      ruta: "/3/movie/{id}",
      entrada: z.strictObject({ id, language: idioma }),
      respuesta: ficha,
    },
    donde_ver_pelicula: {
      descripcion: "En qué plataformas se ve una película, por país: lo de México está en results.MX (flatrate = incluida, rent = renta, buy = compra).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/3/movie/{id}/watch/providers",
      entrada: z.strictObject({ id }),
      respuesta: donde,
    },
    donde_ver_serie: {
      descripcion: "En qué plataformas se ve una serie, por país: lo de México está en results.MX.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/3/tv/{id}/watch/providers",
      entrada: z.strictObject({ id }),
      respuesta: donde,
    },
  },
});
