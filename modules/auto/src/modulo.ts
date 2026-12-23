import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosAuto } from "./avisos.ts";
import { semanaAuto } from "./semana.ts";
import { anioAuto } from "./anio.ts";

const DEL_AUTO = { campo: "auto", coleccion: "autos", nombre: "nombre" };

export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosAuto, semana: semanaAuto, anio: anioAuto }, dinero: {
  cargas: { concepto: (d) => String(d.energia), monto: "costo", fecha: "fecha", moneda: "moneda", cosa: DEL_AUTO, de: "De", categorias: ["gasolina", "auto", "vehiculo", "transporte"], huella: "auto|carga|" },
  gastos: {
    concepto: (d) => (d.que === "Servicio" && d.nota ? String(d.nota) : String(d.que)), monto: "costo", fecha: "fecha", moneda: "moneda",
    cosa: DEL_AUTO, de: "De", categorias: ["auto", "vehiculo", "transporte", "gasolina"], huella: "auto|gasto|",
    nuevo: (o) => ({ auto: o.cosa, fecha: o.fecha, que: "Otro", costo: o.monto, moneda: o.moneda, nota: o.concepto }),
  },
} });
