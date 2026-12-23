import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { anioMascotas } from "./anio.ts";
import { avisosMascotas } from "./avisos.ts";

const DE_LA_MASCOTA = { campo: "mascota", coleccion: "mascotas", nombre: "nombre" };

export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosMascotas, anio: anioMascotas }, dinero: {
  cuidados: {
    concepto: (d) => (d.nombre ? `${d.que} ${d.nombre}` : String(d.que)), monto: "costo", fecha: "fecha",
    cosa: DE_LA_MASCOTA, de: "De", categorias: ["mascota", "veterinari", "perro", "gato"], huella: "mascotas|cuidado|",
    nuevo: (o) => ({ mascota: o.cosa, que: "Otro", nombre: o.concepto, fecha: o.fecha, costo: o.monto }),
  },
  alimento: { concepto: "nombre", monto: "costo", fecha: "abierto", cosa: DE_LA_MASCOTA, de: "De", categorias: ["mascota", "veterinari", "perro", "gato"], huella: "mascotas|alimento|" },
} });
