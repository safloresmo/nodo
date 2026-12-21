import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

const coordenadas = { lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) };
const unidades = z.enum(["standard", "metric", "imperial"]).default("metric").describe("metric da grados Celsius y metros por segundo.");
const idioma = z.string().regex(/^[a-z]{2}(_[A-Za-z]{2})?$/).default("es").describe("Idioma de las descripciones, por ejemplo es.");

export default defineConnector({
  id: "openweathermap",
  nombre: "OpenWeather",
  descripcion: "El clima de ahora y el pronóstico de cinco días de cualquier ciudad, y la búsqueda de una ciudad por su nombre.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://openweathermap.org/api",
  dondeConseguirla: "Crea una cuenta gratuita en openweathermap.org; la llave está en tu cuenta, pestaña «API keys». Puede tardar un rato en activarse.",
  credencial: { tipo: "consulta", nombre: "appid" },
  base: "https://api.openweathermap.org",
  dominios: ["api.openweathermap.org"],
  limites: { porMinuto: 30, porDia: 1000 },
  probar: { operacion: "buscar_ciudad", entrada: { q: "Ciudad de México", limit: 1 } },
  verificacion: "Verificado contra la documentación (rutas, parámetros y campos de las tres operaciones), sin probar con una llave real. Los topes del plan gratuito no constan en esas páginas.",
  operaciones: {
    clima_actual: {
      descripcion: "El clima de ahora en unas coordenadas.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/data/2.5/weather",
      entrada: z.strictObject({ ...coordenadas, units: unidades, lang: idioma }),
      respuesta: z.looseObject({ main: z.looseObject({ temp: z.number() }), weather: z.array(z.unknown()), name: z.string() }),
    },
    pronostico: {
      descripcion: "El pronóstico de cinco días, cada tres horas, en unas coordenadas.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/data/2.5/forecast",
      entrada: z.strictObject({ ...coordenadas, units: unidades, lang: idioma, cnt: z.number().int().min(1).max(40).optional().describe("Cuántos cortes de tres horas devolver.") }),
      respuesta: z.looseObject({ list: z.array(z.unknown()), city: z.looseObject({ name: z.string() }) }),
    },
    buscar_ciudad: {
      descripcion: "Las coordenadas de una ciudad por su nombre (para usarlas en el clima).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/geo/1.0/direct",
      entrada: z.strictObject({ q: z.string().trim().min(2).max(100).describe("Ciudad, y opcionalmente estado y país separados por comas, por ejemplo Monterrey,MX."), limit: z.number().int().min(1).max(5).default(1) }),
      respuesta: z.array(z.looseObject({ name: z.string(), lat: z.number(), lon: z.number() })),
    },
  },
});
