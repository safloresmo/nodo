import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

const id = z.number().int().min(1).describe("El id de MyAnimeList que dan las búsquedas.");
const campos = z.string().regex(/^[a-z_,]{1,300}$/).default("id,title,main_picture,num_episodes,status,start_date,average_episode_duration,mean").describe("Los campos que se piden, separados por comas.");

export default defineConnector({
  id: "myanimelist",
  nombre: "MyAnimeList",
  descripcion: "Anime y manga de MyAnimeList: búsqueda, portada, capítulos y calificación general. Solo datos públicos, no tu lista.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://myanimelist.net/apiconfig/references/api/v2",
  dondeConseguirla: "En myanimelist.net › Ajustes › API crea una aplicación (tipo «other») y pega su «Client ID».",
  credencial: { tipo: "cabecera", nombre: "X-MAL-CLIENT-ID" },
  base: "https://api.myanimelist.net",
  dominios: ["api.myanimelist.net"],
  limites: { porMinuto: 20, porDia: 1000 },
  probar: { operacion: "buscar_anime", entrada: { q: "Naruto", limit: 1 } },
  verificacion: "Verificado contra la documentación (rutas, parámetros y la cabecera del Client ID), sin probar con una llave real. Sin autorización de persona solo se leen datos públicos.",
  operaciones: {
    buscar_anime: {
      descripcion: "Busca anime por nombre.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v2/anime",
      entrada: z.strictObject({ q: z.string().trim().min(3).max(100).describe("Al menos tres letras."), limit: z.number().int().min(1).max(20).default(5), fields: campos }),
      respuesta: z.looseObject({ data: z.array(z.unknown()) }),
    },
    ver_anime: {
      descripcion: "La ficha de un anime por su id.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v2/anime/{id}",
      entrada: z.strictObject({ id, fields: campos }),
      respuesta: z.looseObject({ id: z.number() }),
    },
    buscar_manga: {
      descripcion: "Busca manga por nombre.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v2/manga",
      entrada: z.strictObject({ q: z.string().trim().min(3).max(100).describe("Al menos tres letras."), limit: z.number().int().min(1).max(20).default(5), fields: z.string().regex(/^[a-z_,]{1,300}$/).default("id,title,main_picture,num_volumes,num_chapters,status,mean") }),
      respuesta: z.looseObject({ data: z.array(z.unknown()) }),
    },
  },
});
