import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

export default defineConnector({
  id: "openxbl",
  nombre: "Xbox (OpenXBL)",
  descripcion: "Tu cuenta de Xbox: gamertag, puntos de logro, juegos recientes y logros, a través del servicio de terceros OpenXBL.",
  aviso: "OpenXBL no es de Microsoft: es un servicio de terceros que puede cambiar, cobrar o desaparecer. Su plan gratis permite 150 consultas por hora.",
  autorizacion: "llave",
  alcance: "persona",
  sitio: "https://xbl.io",
  dondeConseguirla: "Entra en xbl.io, inicia sesión con tu cuenta de Microsoft, verifica tu teléfono y copia la llave que aparece en tu panel.",
  credencial: { tipo: "cabecera", nombre: "X-Authorization" },
  base: "https://api.xbl.io",
  dominios: ["api.xbl.io"],
  limites: { porMinuto: 5, porDia: 300 },
  probar: { operacion: "ver_cuenta" },
  verificacion: "Verificado contra la documentación el 2026-12-25, sin probar con una llave real. Confirmadas en su guía: la cabecera, «ver_cuenta» y «buscar_jugador». Por confirmar: las rutas de «mis_logros» y «juegos_recientes» (su página de documentación se dibuja con JavaScript y no se pudo leer; el servidor no las rechaza como inexistentes).",
  operaciones: {
    ver_cuenta: {
      descripcion: "Tu gamertag, tu XUID (el id que piden las demás), tu puntaje de logros y tu foto.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v2/account",
      entrada: z.strictObject({}),
      respuesta: z.looseObject({}),
    },
    buscar_jugador: {
      descripcion: "Busca un jugador por gamertag y da su XUID.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v2/friends/search",
      entrada: z.strictObject({ gt: z.string().trim().min(1).max(30).describe("El gamertag.") }),
      respuesta: z.looseObject({}),
    },
    mis_logros: {
      descripcion: "Tus logros recientes.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v2/achievements",
      entrada: z.strictObject({}),
      respuesta: z.looseObject({}),
    },
    juegos_recientes: {
      descripcion: "Los juegos que un jugador abrió hace poco, por su XUID.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v2/player/titleHistory/{xuid}",
      entrada: z.strictObject({ xuid: z.string().regex(/^\d{8,20}$/, "el XUID: solo dígitos") }),
      respuesta: z.looseObject({}),
    },
  },
});
