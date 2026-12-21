import { type Metodo, defineConnector, esNombreExterno, rutaSegura } from "@nodo/plugin-sdk";
import { z } from "zod";

// Para un servicio que no está en la librería: la persona dice el dominio y dónde va la llave. Solo llega a ese
// dominio, solo por https y nunca a una red interna (las mismas protecciones que todos). Cada petición dice solo la
// ruta: no puede cambiar de servidor.

const PROHIBIDAS = new Set(["host", "content-length", "content-type", "transfer-encoding", "connection", "cookie", "set-cookie", "accept-encoding", "upgrade", "te", "trailer", "expect"]);
const ruta = z.string().min(1).max(500).refine(rutaSegura, "la ruta debe empezar con / y no llevar «..», «?», «#» ni «\\»; los parámetros van en «consulta»").describe("Ruta dentro del dominio de la conexión, por ejemplo /v1/cosas/12.");
const consulta = z.record(z.string().max(60), z.union([z.string().max(500), z.number(), z.boolean()])).optional().describe("Parámetros de la dirección (lo que va tras el signo de interrogación).");

const ajustes = z.strictObject({
  dominio: z.string().trim().toLowerCase().refine(esNombreExterno, "escribe solo el nombre del servidor, sin https:// ni ruta, por ejemplo api.ejemplo.com").meta({ title: "Dominio del servicio", description: "El servidor al que se llama, sin https:// ni ruta." }),
  cabecera: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9-]{0,39}$/, "el nombre de la cabecera solo lleva letras, números y guiones").refine((n) => !PROHIBIDAS.has(n.toLowerCase()), "esa cabecera no se puede usar").default("Authorization").meta({ title: "Cabecera de la llave", description: "La cabecera donde va la llave, por ejemplo Authorization o X-Api-Key." }),
  prefijo: z.string().max(20).regex(/^[\x20-\x7e]*$/, "el prefijo solo lleva texto simple").default("Bearer ").meta({ title: "Prefijo de la llave", description: "Lo que va antes de la llave en esa cabecera, por ejemplo «Bearer » (con su espacio). Vacío si va sola." }),
  rutaDePrueba: z.string().refine(rutaSegura, "la ruta debe empezar con /").default("/").meta({ title: "Ruta para probar", description: "Una ruta de lectura para el botón «Probar»." }),
});

const conCuerpo = (metodo: Exclude<Metodo, "GET">, descripcion: string) => ({
  descripcion,
  efecto: "escribe" as const,
  metodo,
  ruta: "(la que indiques)",
  entrada: z.strictObject({ ruta, consulta, cuerpo: z.unknown().optional().describe("El cuerpo en JSON.") }),
  respuesta: z.unknown(),
  construir: (e: Record<string, unknown>) => ({ ruta: e.ruta as string, consulta: e.consulta as Record<string, unknown> | undefined, cuerpo: e.cuerpo }),
});

export default defineConnector({
  id: "api_con_llave",
  nombre: "Otro servicio con llave",
  descripcion: "Cualquier servicio que se use con una llave: dices su dominio y dónde va la llave. Solo para servicios que no están en la librería.",
  autorizacion: "llave",
  alcance: "persona",
  dondeConseguirla: "En el sitio del servicio, en su sección de desarrolladores o de API; busca «API key» o «token».",
  ajustes,
  credencial: (a) => ({ tipo: "cabecera", nombre: String(a.cabecera ?? "Authorization"), prefijo: String(a.prefijo ?? "") }),
  base: (a) => `https://${String(a.dominio)}`,
  dominios: (a) => (a.dominio ? [String(a.dominio)] : []),
  limites: { porMinuto: 20, porDia: 500 },
  probar: { operacion: "obtener", entrada: (a) => ({ ruta: String(a.rutaDePrueba ?? "/") }) },
  verificacion: "Genérico: no habla con un servicio concreto, así que no hay documentación que contrastar; la prueba la haces tú con «Probar».",
  operaciones: {
    obtener: {
      descripcion: "Lee algo del servicio (GET). Nodo no puede garantizar que el servicio no cambie nada por una dirección GET: úsala solo con rutas que lean.",
      efecto: "lee",
      metodo: "GET",
      ruta: "(la que indiques)",
      entrada: z.strictObject({ ruta, consulta }),
      respuesta: z.unknown(),
      construir: (e) => ({ ruta: e.ruta as string, consulta: e.consulta as Record<string, unknown> | undefined }),
    },
    crear: conCuerpo("POST", "Manda datos nuevos al servicio (POST). Cambia cosas fuera de Nodo: pide confirmación."),
    reemplazar: conCuerpo("PUT", "Reemplaza algo del servicio (PUT). Cambia cosas fuera de Nodo: pide confirmación."),
    modificar: conCuerpo("PATCH", "Modifica algo del servicio (PATCH). Cambia cosas fuera de Nodo: pide confirmación."),
    borrar: {
      descripcion: "Borra algo del servicio (DELETE). Cambia cosas fuera de Nodo: pide confirmación.",
      efecto: "escribe",
      metodo: "DELETE",
      ruta: "(la que indiques)",
      entrada: z.strictObject({ ruta, consulta }),
      respuesta: z.unknown(),
      construir: (e) => ({ ruta: e.ruta as string, consulta: e.consulta as Record<string, unknown> | undefined }),
    },
  },
});
