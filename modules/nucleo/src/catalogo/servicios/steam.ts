import { defineConnector, sincronizadorDe } from "@nodo/plugin-sdk";
import { z } from "zod";

const steamid = z.string().regex(/^\d{17}$/, "el SteamID64 son 17 dígitos");

export default defineConnector({
  id: "steam",
  nombre: "Steam",
  descripcion: "Tus juegos de Steam con las horas que llevas, y lo que jugaste en las últimas dos semanas. Llegan a Ver y jugar como títulos de tipo Juego.",
  aviso: "Steam solo comparte tus juegos si tu perfil y los «Detalles del juego» están en público (Steam > tu perfil > Editar perfil > Privacidad). La llave es personal: no la compartas. Nodo usa tus datos solo para ti y no sugiere aval de Valve.",
  autorizacion: "llave",
  alcance: "persona",
  sitio: "https://steamcommunity.com/dev/apikey",
  dondeConseguirla: "Entra a steamcommunity.com/dev/apikey con tu cuenta, escribe cualquier dominio (por ejemplo nodo.local) y pega aquí la llave que te da. En «Tu usuario» pon tu SteamID64 (17 dígitos) o el nombre de tu perfil, el que sale en steamcommunity.com/id/<nombre>.",
  ajustes: z.strictObject({
    usuario: z.string().trim().min(2).max(64).regex(/^[A-Za-z0-9_-]+$/, "solo letras, números, guion y guion bajo: tu SteamID64 o el nombre de tu perfil").meta({ title: "Tu usuario de Steam", description: "Tu SteamID64 (17 dígitos) o el nombre de tu perfil (steamcommunity.com/id/nombre)." }),
  }),
  credencial: { tipo: "consulta", nombre: "key" },
  base: "https://api.steampowered.com",
  dominios: ["api.steampowered.com"],
  limites: { porMinuto: 20, porDia: 1000 },
  probar: { operacion: "resolver_nombre", entrada: (a) => ({ vanityurl: String(a.usuario ?? "") }) },
  escribe: { modulo: "ver", colecciones: ["titulos"] },
  sincronizaciones: [
    {
      id: "juegos",
      descripcion: "Tus juegos con sus horas y lo que jugaste hace poco, cada 6 horas.",
      cadaMinutos: 360,
      coleccion: "titulos",
      traer: (ctx) => {
        const traer = sincronizadorDe("steam.juegos");
        if (!traer) throw new Error("el módulo de Ver y jugar no está cargado: esta sincronización no tiene dónde escribir");
        return traer(ctx);
      },
    },
  ],
  verificacion: "Construido contra la documentación conocida de la Web API de Steam (rutas, parámetros y campos) y un Steam falso en las pruebas, sin probar con una llave real.",
  operaciones: {
    resolver_nombre: {
      descripcion: "El SteamID64 de un nombre de perfil (la parte de steamcommunity.com/id/<nombre>).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/ISteamUser/ResolveVanityURL/v0001/",
      entrada: z.strictObject({ vanityurl: z.string().trim().min(1).max(64) }),
      respuesta: z.looseObject({ response: z.looseObject({}) }),
    },
    juegos: {
      descripcion: "Los juegos de la cuenta con sus minutos jugados («playtime_forever») y la última vez que se jugaron. Con perfil privado responde vacío.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/IPlayerService/GetOwnedGames/v0001/",
      entrada: z.strictObject({ steamid }),
      consultaFija: { include_appinfo: "1", include_played_free_games: "1", format: "json" },
      respuesta: z.looseObject({ response: z.looseObject({}) }),
    },
    recientes: {
      descripcion: "Los juegos que se jugaron en las últimas dos semanas, con los minutos de esas dos semanas («playtime_2weeks»).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/IPlayerService/GetRecentlyPlayedGames/v0001/",
      entrada: z.strictObject({ steamid }),
      consultaFija: { format: "json" },
      respuesta: z.looseObject({ response: z.looseObject({}) }),
    },
  },
});
