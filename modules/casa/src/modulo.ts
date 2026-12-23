import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosCasa } from "./avisos.ts";
import { semanaCasa } from "./semana.ts";
import { anioCasa } from "./anio.ts";

// La plantilla genérica «casa» (en el núcleo) sigue siendo la que se elige al crear un área; un área hecha con ella se
// convierte con `casa.convertir_area` (la web lo ofrece con «Activar»), y `casa.crear_casa` crea una ya del módulo.
const DE_CASA = "De tu casa";
const DE_LA_CASA = ["casa", "hogar", "vivienda", "servicios", "renta"];

export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosCasa, semana: semanaCasa, anio: anioCasa }, dinero: {
  pagos_hechos: {
    concepto: "concepto", monto: "monto", fecha: "fecha", moneda: "moneda", de: DE_CASA, categorias: DE_LA_CASA, huella: "casa|pago|",
    nuevo: (o) => ({ concepto: o.concepto, fecha: o.fecha, monto: o.monto, moneda: o.moneda }),
  },
  arreglos: { concepto: "que", monto: "costo", fecha: "fecha", de: DE_CASA, categorias: DE_LA_CASA, huella: "casa|arreglo|" },
  // lo que salió de la cuenta de quien pagó, no su parte: el reparto vive en Casa y su monto se corrige allá
  gastos: { concepto: "concepto", monto: "monto", fecha: "fecha", moneda: "moneda", quien: "pago", montoFijo: true, de: DE_CASA, categorias: DE_LA_CASA, huella: "casa|gasto|" },
} });
