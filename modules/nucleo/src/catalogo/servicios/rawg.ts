import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

export default defineConnector({
  id: "rawg",
  nombre: "RAWG",
  descripcion: "Videojuegos: búsqueda, portada, fecha de lanzamiento, plataformas y calificación.",
  aviso: "RAWG pide que lo cites con un enlace a rawg.io donde se muestren sus datos, y su plan gratuito es solo para uso personal y no comercial (20,000 consultas al mes).",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://rawg.io/apidocs",
  dondeConseguirla: "Crea una cuenta gratis en rawg.io y pide la llave en rawg.io/apidocs; pega esa «key».",
  credencial: { tipo: "consulta", nombre: "key" },
  base: "https://api.rawg.io",
  dominios: ["api.rawg.io"],
  limites: { porMinuto: 20, porDia: 600 },
  probar: { operacion: "buscar_juego", entrada: { search: "Celeste", page_size: 1 } },
  verificacion: "Verificado contra la documentación (rutas y parámetros), sin probar con una llave real. Las portadas («background_image») están en media.rawg.io, que no pasa por esta conexión.",
  operaciones: {
    buscar_juego: {
      descripcion: "Busca juegos por nombre: id, nombre, fecha de lanzamiento, «background_image», plataformas y calificación.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/games",
      entrada: z.strictObject({ search: z.string().trim().min(1).max(200), page_size: z.number().int().min(1).max(20).default(5) }),
      respuesta: z.looseObject({ results: z.array(z.unknown()) }),
    },
    ver_juego: {
      descripcion: "La ficha de un juego por su id o «slug»: descripción, plataformas, tiendas y duración típica.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/games/{id}",
      entrada: z.strictObject({ id: z.string().regex(/^[a-z0-9-]{1,100}$/, "el id numérico o el «slug» del juego") }),
      respuesta: z.looseObject({ id: z.number() }),
    },
    ver_capturas: {
      descripcion: "Las capturas de pantalla de un juego por su id o «slug».",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/games/{id}/screenshots",
      entrada: z.strictObject({ id: z.string().regex(/^[a-z0-9-]{1,100}$/, "el id numérico o el «slug» del juego") }),
      respuesta: z.looseObject({ results: z.array(z.unknown()) }),
    },
  },
});
