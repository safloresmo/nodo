import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

export default defineConnector({
  id: "perenual",
  nombre: "Perenual",
  descripcion: "Cuidado de plantas: cada cuántos días regarlas, cuánta luz piden y su nombre científico.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://perenual.com/docs/api",
  dondeConseguirla: "Crea una cuenta gratuita en perenual.com; la llave aparece en tu panel, en «API». Algunos campos son solo del plan de pago.",
  credencial: { tipo: "consulta", nombre: "key" },
  base: "https://perenual.com",
  dominios: ["perenual.com"],
  limites: { porMinuto: 20, porDia: 100 },
  probar: { operacion: "buscar_especie", entrada: { q: "monstera" } },
  verificacion: "Verificado contra la documentación (rutas v2, parámetros y campos), sin probar con una llave real. Los topes del plan gratuito están en la página de precios y no se aplican aquí.",
  operaciones: {
    buscar_especie: {
      descripcion: "Busca especies de plantas por nombre (en inglés o científico).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/v2/species-list",
      entrada: z.strictObject({ q: z.string().trim().min(2).max(60).describe("Nombre de la planta, por ejemplo monstera.") }),
      respuesta: z.looseObject({ data: z.array(z.looseObject({ id: z.number() })) }),
    },
    ver_especie: {
      descripcion: "El cuidado de una especie: riego, luz y más.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/v2/species/details/{id}",
      entrada: z.strictObject({ id: z.number().int().positive() }),
      respuesta: z.looseObject({ id: z.number() }),
    },
    guia_de_cuidado: {
      descripcion: "La guía de riego, luz y poda de una especie por su nombre común.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/api/species-care-guide-list",
      entrada: z.strictObject({ q: z.string().trim().min(2).max(60) }),
      respuesta: z.looseObject({ data: z.array(z.unknown()) }),
    },
  },
});
