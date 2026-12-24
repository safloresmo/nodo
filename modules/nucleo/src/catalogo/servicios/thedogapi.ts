import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

export default defineConnector({
  id: "thedogapi",
  nombre: "TheDogAPI",
  descripcion: "Fichas de razas de perros: origen, temperamento, años de vida y peso.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://thedogapi.com/",
  dondeConseguirla: "Crea una cuenta gratuita en thedogapi.com; te mandan la llave por correo.",
  credencial: { tipo: "cabecera", nombre: "x-api-key" },
  base: "https://api.thedogapi.com",
  dominios: ["api.thedogapi.com"],
  limites: { porMinuto: 20, porDia: 500 },
  probar: { operacion: "buscar_raza", entrada: { q: "labrador" } },
  verificacion: "Verificado contra la documentación (ruta, parámetro y campos de la ficha de raza), sin probar con una llave real. Los topes del plan gratuito no constan en la página, así que no se aplican aquí.",
  operaciones: {
    buscar_raza: {
      descripcion: "La ficha de una raza por su nombre: origen, temperamento, años de vida y peso.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v1/breeds/search",
      entrada: z.strictObject({ q: z.string().trim().min(2).max(60).describe("El nombre de la raza, en inglés, por ejemplo labrador.") }),
      respuesta: z.array(z.looseObject({ name: z.string() })),
    },
    ver_raza: {
      descripcion: "La ficha de una raza por su identificador.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v1/breeds/{id}",
      entrada: z.strictObject({ id: z.union([z.string().regex(/^[A-Za-z0-9]{1,12}$/), z.number().int().positive()]) }),
      respuesta: z.looseObject({ name: z.string() }),
    },
    listar_razas: {
      descripcion: "Las razas que conoce el servicio, de a poco.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/v1/breeds",
      entrada: z.strictObject({ limit: z.number().int().min(1).max(100).default(20), page: z.number().int().min(0).max(100).default(0) }),
      respuesta: z.array(z.looseObject({ name: z.string() })),
    },
  },
});
