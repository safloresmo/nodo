import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

const serie = z.string().regex(/^[A-Z]{2}\d{1,8}$/, "el identificador de una serie del Banco de México, por ejemplo SF43718").describe("Identificador de la serie. SF43718 es el dólar FIX (fecha de determinación).");
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "una fecha AAAA-MM-DD");
const forma = z.looseObject({ bmx: z.looseObject({ series: z.array(z.looseObject({ idSerie: z.string() })) }) });

export default defineConnector({
  id: "banxico",
  nombre: "Banco de México",
  descripcion: "Tipo de cambio (dólar FIX), tasas, inflación y las demás series del Sistema de Información Económica del Banco de México.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://www.banxico.org.mx/SieAPIRest/service/v1/",
  dondeConseguirla: "En la página del servicio SIE API del Banco de México, «Solicitar token»: te lo da gratis al momento, de 64 caracteres.",
  credencial: { tipo: "cabecera", nombre: "Bmx-Token" },
  base: "https://www.banxico.org.mx",
  dominios: ["www.banxico.org.mx"],
  limites: { porMinuto: 20, porDia: 1000 },
  probar: { operacion: "dato_oportuno", entrada: { serie: "SF43718" } },
  verificacion: "Verificado contra la documentación (rutas, formato de fechas y cabecera del token), sin probar con una llave real. Los topes de consultas están en la página «límites de consulta» del servicio y no se aplican aquí.",
  operaciones: {
    dato_oportuno: {
      descripcion: "El último dato publicado de una serie (por ejemplo, el dólar FIX de hoy).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/SieAPIRest/service/v1/series/{serie}/datos/oportuno",
      entrada: z.strictObject({ serie }),
      respuesta: forma,
    },
    datos_por_fechas: {
      descripcion: "Los datos de una serie entre dos fechas.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/SieAPIRest/service/v1/series/{serie}/datos/{desde}/{hasta}",
      entrada: z.strictObject({ serie, desde: fecha, hasta: fecha }),
      respuesta: forma,
    },
    ver_serie: {
      descripcion: "Qué es una serie: título, periodicidad y unidad.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/SieAPIRest/service/v1/series/{serie}",
      entrada: z.strictObject({ serie }),
      respuesta: forma,
    },
  },
});
