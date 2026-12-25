import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

const busqueda = (ejemplo: string) => z.string().trim().min(1).max(200).regex(/^[\w .:"()-]+$/, "texto simple, sin «+», «&» ni «%»").describe(`Búsqueda de openFDA, por ejemplo ${ejemplo}.`);
const limite = z.number().int().min(1).max(25).default(5);

export default defineConnector({
  id: "openfda",
  nombre: "openFDA",
  descripcion: "Medicinas en Estados Unidos: etiquetas oficiales (usos, advertencias, interacciones), reacciones adversas reportadas y retiros del mercado. Textos en inglés.",
  aviso: "Son datos de la FDA de Estados Unidos, en inglés y solo informativos: no sustituyen a tu médico ni a la información de la medicina que compras en México.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://open.fda.gov/apis/",
  dondeConseguirla: "En open.fda.gov/apis/authentication pulsa «Get your API key», escribe tu correo y pega la llave que te llega.",
  credencial: { tipo: "consulta", nombre: "api_key" },
  base: "https://api.fda.gov",
  dominios: ["api.fda.gov"],
  limites: { porMinuto: 30, porDia: 2000 },
  probar: { operacion: "buscar_etiqueta", entrada: { search: "openfda.generic_name:ibuprofen", limit: 1 } },
  verificacion: "Verificado contra la documentación el 2026-12-25, sin probar con una llave real. Con llave: 240 consultas por minuto y 120,000 al día. Las rutas de «reacciones_adversas» y «retiros» son las de los demás puntos de openFDA, por confirmar con una llave real.",
  operaciones: {
    buscar_etiqueta: {
      descripcion: "Etiquetas de medicinas: «search» como openfda.generic_name:ibuprofen.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/drug/label.json",
      entrada: z.strictObject({ search: busqueda("openfda.generic_name:ibuprofen"), limit: limite }),
      respuesta: z.looseObject({ results: z.array(z.unknown()) }),
    },
    reacciones_adversas: {
      descripcion: "Reportes de reacciones adversas de una medicina: «search» como patient.drug.medicinalproduct:ibuprofen.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/drug/event.json",
      entrada: z.strictObject({ search: busqueda("patient.drug.medicinalproduct:ibuprofen"), limit: limite }),
      respuesta: z.looseObject({ results: z.array(z.unknown()) }),
    },
    retiros: {
      descripcion: "Retiros de medicinas del mercado: «search» como product_description:ibuprofen.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/drug/enforcement.json",
      entrada: z.strictObject({ search: busqueda("product_description:ibuprofen"), limit: limite }),
      respuesta: z.looseObject({ results: z.array(z.unknown()) }),
    },
  },
});
