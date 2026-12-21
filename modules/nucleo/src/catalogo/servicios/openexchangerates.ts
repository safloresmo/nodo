import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

const simbolos = z.string().regex(/^[A-Z]{3}(,[A-Z]{3}){0,29}$/, "códigos de tres letras separados por comas, por ejemplo MXN,EUR").optional().describe("Qué monedas devolver, separadas por comas. Sin él, todas.");

export default defineConnector({
  id: "openexchangerates",
  nombre: "Open Exchange Rates",
  descripcion: "Tipos de cambio de más de 170 monedas frente al dólar, de hoy o de una fecha pasada.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://docs.openexchangerates.org",
  dondeConseguirla: "Crea una cuenta en openexchangerates.org; el «App ID» está en tu panel. El plan gratuito da los precios frente al dólar.",
  credencial: { tipo: "consulta", nombre: "app_id" },
  base: "https://openexchangerates.org",
  dominios: ["openexchangerates.org"],
  limites: { porMinuto: 20, porDia: 30, porPersonaPorDia: 30 },
  probar: { operacion: "ultimos", entrada: { symbols: "MXN" } },
  verificacion: "Verificado contra la documentación (rutas, parámetros y campos), sin probar con una llave real; la lista de monedas (currencies.json) no se contrastó hoy. Cambiar la moneda base y las fechas pasadas con símbolos dependen del plan de pago del servicio y no se ofrecen aquí.",
  operaciones: {
    ultimos: {
      descripcion: "Los tipos de cambio más recientes frente al dólar.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/latest.json",
      entrada: z.strictObject({ symbols: simbolos }),
      respuesta: z.looseObject({ base: z.string(), timestamp: z.number(), rates: z.record(z.string(), z.number()) }),
    },
    historicos: {
      descripcion: "Los tipos de cambio frente al dólar de un día pasado.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/historical/{fecha}.json",
      entrada: z.strictObject({ fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "una fecha AAAA-MM-DD") }),
      respuesta: z.looseObject({ base: z.string(), timestamp: z.number(), rates: z.record(z.string(), z.number()) }),
    },
    monedas: {
      descripcion: "La lista de monedas que el servicio conoce, con su nombre.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/currencies.json",
      entrada: z.strictObject({}),
      respuesta: z.record(z.string(), z.string()),
    },
  },
});
