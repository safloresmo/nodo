import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosViajes } from "./avisos.ts";

export const modulo = defineModule({ ...base, acciones, avisos: avisosViajes, dinero: {
  gastos: {
    concepto: "concepto", monto: "monto", fecha: "fecha", moneda: "moneda",
    cosa: { campo: "viaje", coleccion: "viajes", nombre: "destino" },
    de: "De tu viaje a", categorias: ["viaje", "vacacion", "paseo"], huella: "viajes|gasto|",
    nuevo: (o) => ({ viaje: o.cosa, concepto: o.concepto, categoria: "Otro", monto: o.monto, moneda: o.moneda, fecha: o.fecha }),
  },
} });
