import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

const titulo = z.string().trim().min(1).max(200);

export default defineConnector({
  id: "omdb",
  nombre: "OMDb",
  descripcion: "La calificación de IMDb, la duración, el reparto y el póster de una película o serie, por su título o su código de IMDb.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://www.omdbapi.com/",
  dondeConseguirla: "En omdbapi.com › API Key pide una llave gratis con tu correo (hasta 1,000 consultas al día) y actívala con el enlace que te llega.",
  credencial: { tipo: "consulta", nombre: "apikey" },
  base: "https://www.omdbapi.com",
  dominios: ["www.omdbapi.com"],
  limites: { porMinuto: 20, porDia: 900 },
  probar: { operacion: "por_titulo", entrada: { t: "Dark" } },
  verificacion: "Verificado contra la documentación (parámetros s, t, i y type), sin probar con una llave real. OMDb contesta 200 aun con error: «Response» dice «False» y «Error» la causa.",
  operaciones: {
    buscar: {
      descripcion: "Busca títulos por nombre: título, año, tipo (movie, series, episode), «imdbID» y póster.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/",
      entrada: z.strictObject({ s: titulo, type: z.enum(["movie", "series", "episode"]).optional() }),
      respuesta: z.looseObject({ Response: z.string() }),
    },
    por_titulo: {
      descripcion: "La ficha de un título exacto, con «imdbRating», duración y número de temporadas.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/",
      entrada: z.strictObject({ t: titulo, y: z.string().regex(/^\d{4}$/).optional().describe("Año, para distinguir homónimos."), type: z.enum(["movie", "series", "episode"]).optional() }),
      respuesta: z.looseObject({ Response: z.string() }),
    },
    por_imdb: {
      descripcion: "La ficha de un título por su código de IMDb (por ejemplo tt5753856).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/",
      entrada: z.strictObject({ i: z.string().regex(/^tt\d{5,10}$/, "un código de IMDb como tt5753856") }),
      respuesta: z.looseObject({ Response: z.string() }),
    },
  },
});
