import { defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";

export default defineConnector({
  id: "google_books",
  nombre: "Google Books",
  descripcion: "Libros: búsqueda por título, autor o ISBN, con portada, páginas y sinopsis.",
  aviso: "Los datos y portadas son de Google Books; la cuota la fija tu proyecto de Google y su consola la muestra. Las portadas («imageLinks») están en books.google.com, que no pasa por esta conexión.",
  autorizacion: "llave",
  alcance: "instalacion",
  sitio: "https://developers.google.com/books/docs/v1/using",
  dondeConseguirla: "En console.cloud.google.com crea un proyecto, activa «Books API» y crea una credencial «Clave de API»; pega esa clave.",
  credencial: { tipo: "consulta", nombre: "key" },
  base: "https://www.googleapis.com",
  dominios: ["www.googleapis.com"],
  limites: { porMinuto: 20, porDia: 500 },
  probar: { operacion: "buscar_libro", entrada: { q: "isbn:9780141036144", maxResults: 1 } },
  verificacion: "Verificado contra la documentación el 2026-12-25, sin probar con una llave real. La página de uso no publica la cuota diaria.",
  operaciones: {
    buscar_libro: {
      descripcion: "Busca libros: «q» lleva texto libre o «isbn:…», «intitle:…», «inauthor:…».",
      efecto: "lee",
      metodo: "GET",
      ruta: "/books/v1/volumes",
      entrada: z.strictObject({
        q: z.string().trim().min(1).max(200),
        maxResults: z.number().int().min(1).max(40).default(5),
        startIndex: z.number().int().min(0).default(0),
        langRestrict: z.string().regex(/^[a-z]{2}$/).optional().describe("Idioma de dos letras, por ejemplo es."),
        printType: z.enum(["all", "books", "magazines"]).default("books"),
      }),
      respuesta: z.looseObject({ totalItems: z.number() }),
    },
    ver_libro: {
      descripcion: "La ficha de un libro por su id de Google Books.",
      efecto: "lee",
      metodo: "GET",
      ruta: "/books/v1/volumes/{id}",
      entrada: z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, "el id del libro que dan las búsquedas") }),
      respuesta: z.looseObject({ id: z.string() }),
    },
    buscar_por_isbn: {
      descripcion: "El libro de un ISBN (10 o 13 dígitos, sin guiones).",
      efecto: "lee",
      metodo: "GET",
      ruta: "/books/v1/volumes",
      entrada: z.strictObject({ isbn: z.string().regex(/^(\d{9}[\dXx]|\d{13})$/, "ISBN de 10 o 13 dígitos, sin guiones") }),
      construir: (e) => ({ ruta: "/books/v1/volumes", consulta: { q: `isbn:${String(e.isbn)}`, maxResults: 1 } }),
      respuesta: z.looseObject({ totalItems: z.number() }),
    },
  },
});
