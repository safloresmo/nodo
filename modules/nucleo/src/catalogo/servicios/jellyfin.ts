import { defineConnector, esNombreExterno } from "@nodo/plugin-sdk";
import { z } from "zod";

// Jellyfin es un servidor propio: cada persona pone el nombre del suyo al conectar (como el servicio genérico). Fuentes
// (verificadas el 2026-12-25): api.jellyfin.org (rutas y parámetros) y la guía de autenticación de Jellyfin.
const ajustes = z.strictObject({
  servidor: z
    .string()
    .trim()
    .toLowerCase()
    .refine(esNombreExterno, "escribe solo el nombre del servidor, sin https:// ni ruta, por ejemplo jellyfin.midominio.com")
    .meta({ title: "Servidor de Jellyfin", description: "El nombre público de tu servidor, sin https:// ni ruta. Debe responder por https." }),
});

const usuario = z.string().regex(/^[0-9a-f]{32}$|^[0-9a-f-]{36}$/i, "el id del usuario de Jellyfin (el que da «listar_usuarios»)");
const pagina = z.number().int().min(0).default(0).describe("Desde qué elemento (0 es el primero).");
const limite = z.number().int().min(1).max(50).default(10);

export default defineConnector({
  id: "jellyfin",
  nombre: "Jellyfin",
  descripcion: "Tu servidor Jellyfin: lo que ya viste, lo que sigues viendo y tus usuarios.",
  aviso: "Jellyfin es tu propio servidor: Nodo solo llega a él si tiene un nombre público con https (no direcciones de tu red local). La llave de Jellyfin es de administrador: úsala solo aquí.",
  autorizacion: "llave",
  alcance: "persona",
  sitio: "https://api.jellyfin.org",
  dondeConseguirla: "En el panel de tu Jellyfin: Panel › Claves API › «+», ponle «Nodo» y pega la clave. Al conectar, escribe también el nombre de tu servidor.",
  ajustes,
  // `X-Emby-Token` es la cabecera que solo lleva el token; la forma nueva (`Authorization: MediaBrowser Token="…"`) pide cerrar la comilla tras la llave y el modelo de credenciales no lo permite
  credencial: { tipo: "cabecera", nombre: "X-Emby-Token" },
  base: (a) => `https://${String(a.servidor)}`,
  dominios: (a) => (a.servidor ? [String(a.servidor)] : []),
  limites: { porMinuto: 30, porDia: 2000 },
  probar: { operacion: "listar_usuarios" },
  verificacion: "Verificado contra la documentación el 2026-12-25, sin probar con una llave real. Por confirmar: Jellyfin llama «obsoleta» a la cabecera X-Emby-Token y un servidor puede desactivarla; y que la llave de API sirva en las rutas por usuario (si da 401, lo que pasa en algunas versiones, no hay arreglo desde aquí).",
  operaciones: {
    listar_usuarios: {
      descripcion: "Los usuarios del servidor (nombre e id).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/Users",
      entrada: z.strictObject({}),
      respuesta: z.array(z.unknown()),
    },
    vistos_recientes: {
      descripcion: "Películas y capítulos que un usuario ya vio, del más reciente al más viejo.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/Items",
      entrada: z.strictObject({ userId: usuario, limit: limite, startIndex: pagina }),
      consultaFija: { isPlayed: "true", recursive: "true", includeItemTypes: "Movie,Episode", sortBy: "DatePlayed", sortOrder: "Descending", fields: "DateCreated" },
      respuesta: z.looseObject({ Items: z.array(z.unknown()) }),
    },
    seguir_viendo: {
      descripcion: "Lo que un usuario dejó a medias (para continuar).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/UserItems/Resume",
      entrada: z.strictObject({ userId: usuario, limit: limite }),
      respuesta: z.looseObject({ Items: z.array(z.unknown()) }),
    },
    buscar: {
      descripcion: "Busca películas, series y capítulos de la biblioteca por nombre.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/Items",
      entrada: z.strictObject({ userId: usuario, searchTerm: z.string().trim().min(1).max(200), limit: limite }),
      consultaFija: { recursive: "true", includeItemTypes: "Movie,Series,Episode" },
      respuesta: z.looseObject({ Items: z.array(z.unknown()) }),
    },
  },
});
