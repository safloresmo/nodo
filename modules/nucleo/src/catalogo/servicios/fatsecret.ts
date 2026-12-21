import { defineConnector, sincronizadorDe } from "@nodo/plugin-sdk";
import { z } from "zod";

// FatSecret Platform API. Fuentes (documentación oficial vigente):
//  - https://platform.fatsecret.com/docs/guides/authentication : el catálogo de alimentos usa OAuth 2.0 de credenciales de
//    cliente, pero lo de una persona (su diario) usa OAuth 1.0 «con perfil»; Nodo solo necesita lo segundo.
//  - https://platform.fatsecret.com/docs/guides/authentication/oauth1/three-legged : request_token (POST), authorize (GET)
//    y access_token (GET), firmados con HMAC-SHA1; la vuelta trae `oauth_token` y `oauth_verifier`.
//  - https://platform.fatsecret.com/docs/v2/food_entries.get_month : `GET /rest/food-entries/month/v2?date=<días desde 1970>&format=json`.
// Sin documentar: si el token de acceso caduca o se puede revocar (no se revoca: se borra el de Nodo), si la lista de IP
// permitidas del panel alcanza a OAuth 1.0 y si el panel pide registrar la dirección de retorno (se manda en `oauth_callback`).

export default defineConnector({
  id: "fatsecret",
  nombre: "FatSecret",
  descripcion: "El total de cada día de tu diario de comidas de FatSecret: calorías, proteína, carbohidratos y grasa.",
  autorizacion: "oauth",
  alcance: "persona",
  sitio: "https://platform.fatsecret.com/docs",
  dondeConseguirla: "No se pega una llave: se inicia sesión en FatSecret desde Nodo. Hace falta una aplicación registrada en platform.fatsecret.com (el plan «Basic» es gratuito).",
  credencial: { tipo: "oauth1" },
  base: "https://platform.fatsecret.com",
  dominios: ["platform.fatsecret.com"],
  oauth1: {
    tokenDePeticion: "https://authentication.fatsecret.com/oauth/request_token",
    autorizar: "https://authentication.fatsecret.com/oauth/authorize",
    tokenDeAcceso: "https://authentication.fatsecret.com/oauth/access_token",
    metodo: "GET",
  },
  configurarAplicacion: [
    "Entra en platform.fatsecret.com con tu cuenta de desarrollador y abre «My Account», «API Keys».",
    "Si aún no tienes una aplicación, créala con el nombre «Nodo» (el plan «Basic» es gratuito). Allí están el «Consumer Key» (Client ID) y el «Consumer Secret» (Client secret).",
    "Si tu plan restringe el acceso por dirección IP, añade la IP pública desde la que sale tu servidor de Nodo a la lista de «Allowed IP addresses» del panel; sin eso las llamadas pueden rechazarse.",
    "Si el panel pide una dirección de retorno («Callback URL»), pon exactamente la que se muestra arriba; Nodo también la manda en cada autorización.",
    "Pega el Consumer Key como «Client ID» y el Consumer Secret como «Client secret» en los campos de abajo.",
  ],
  avisoDeAplicacion: "Algunos planes de FatSecret limitan el acceso por IP del servidor o por región (el plan gratuito solo cubre Estados Unidos y el inglés). FatSecret no avisa de datos nuevos: Nodo sincroniza cada 6 horas y con «Sincronizar ahora».",
  limites: { porMinuto: 20, porDia: 1000 },
  probar: { operacion: "diario_del_mes", entrada: () => ({ date: Math.floor(Date.now() / 86_400_000) }) },
  escribe: { modulo: "salud", colecciones: ["comidas"] },
  sincronizaciones: [
    {
      id: "comidas",
      descripcion: "El total de cada día de tu diario de comidas, cada 6 horas.",
      cadaMinutos: 360,
      coleccion: "comidas",
      // un total del día migrado sin su «momento»: se adopta el del mismo día (y se repara si ya se duplicó)
      sinInstante: { vacio: "momento", claves: ["fecha", "origen"], primero: true, reparar: true },
      traer: (ctx) => {
        const traer = sincronizadorDe("fatsecret.comidas");
        if (!traer) throw new Error("el módulo de Salud no está cargado: esta sincronización no tiene dónde escribir");
        return traer(ctx);
      },
    },
  ],
  verificacion: "Construido contra la documentación oficial y un FatSecret falso, sin probar con la aplicación real. Por confirmar: caducidad y revocación del token de acceso, la lista de IP del panel con OAuth 1.0, y el tipo (número o texto) de los totales en el JSON. Los días borrados en FatSecret no se quitan de Nodo.",
  operaciones: {
    diario_del_mes: {
      descripcion: "El total de cada día con comidas del mes que contiene la fecha (días desde 1970-01-01).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/rest/food-entries/month/v2",
      consultaFija: { format: "json" },
      entrada: z.strictObject({ date: z.number().int().min(1).describe("Días desde 1970-01-01 de cualquier día del mes.") }),
      respuesta: z.looseObject({}),
    },
  },
});
