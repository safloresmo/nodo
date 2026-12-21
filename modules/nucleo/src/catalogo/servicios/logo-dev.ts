import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

// Documentación oficial (consultada el 2026-12-14):
//   https://www.logo.dev/docs/platform/api-keys     llave publicable (pk_, solo para img.logo.dev) y secreta (sk_, solo para api.logo.dev)
//   https://www.logo.dev/docs/platform/self-hosting  guardar logos: GET https://api.logo.dev/v2/brands/logo?domain=… con «Authorization: Bearer sk_…»
//   https://www.logo.dev/docs/platform/fair-use      un servidor no debe bajar imágenes de img.logo.dev para servirlas: se guardan con la API
//   https://www.logo.dev/docs/platform/attribution   el enlace a logo.dev solo lo piden los proyectos comerciales del plan gratuito
// Por eso este conector usa la llave SECRETA y la API, no la publicable ni la CDN. Sin confirmar: la forma exacta de la
// respuesta (se asume `data.url` y `data.etag`, como en el ejemplo de la guía), el costo en créditos de cada consulta y
// si el plan gratuito basta (la tabla de precios dice que sí; una página sobre la API de marcas habla de Pro).
// La operación solo da la dirección temporal de la imagen: la descarga la hace el proceso de trabajos
// (apps/worker/src/logos.ts) con las defensas de red, sin la llave, y la sanea antes de guardarla.

export default defineConnector({
  id: "logo_dev",
  nombre: "Logo.dev",
  descripcion: "Los logotipos de marcas, bancos y suscripciones. Con tu llave, Nodo los pide aquí primero y los guarda: cada logotipo se pide una sola vez.",
  aviso:
    "Cada logotipo se pide una sola vez y se guarda en tu Nodo. Logo.dev solo recibe el dominio de la marca y la dirección del servidor, nunca datos de nadie. Si eres el operador de esta instancia, tu conexión sirve a todas las cuentas; si no, solo a tus propias búsquedas. Si usas el plan gratuito en un proyecto comercial, Logo.dev pide un enlace público hacia logo.dev (dentro de Nodo no cuenta); para uso personal no hace falta.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://www.logo.dev",
  dondeConseguirla: "Crea una cuenta gratuita en logo.dev; en «API keys» copia la llave SECRETA (empieza con sk_), no la publicable (pk_). No le pongas restricción de dominios.",
  credencial: { tipo: "cabecera", nombre: "Authorization", prefijo: "Bearer " },
  base: "https://api.logo.dev",
  dominios: ["api.logo.dev"],
  limites: { porMinuto: 30, porDia: 2000 },
  probar: { operacion: "logo", entrada: { domain: "logo.dev" } },
  verificacion: "Verificado contra la documentación pública de Logo.dev, sin probar con una llave real. La prueba gasta una consulta de tu plan.",
  operaciones: {
    logo: {
      descripcion: "La dirección temporal del logotipo de un dominio (la imagen se descarga aparte y se guarda).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v2/brands/logo",
      entrada: z.strictObject({ domain: z.string().regex(/^([a-z0-9-]+\.)+[a-z]{2,24}$/, "un dominio, por ejemplo netflix.com").max(80) }),
      respuesta: z.looseObject({ data: z.looseObject({ url: z.url(), etag: z.string().optional() }) }),
    },
  },
});
