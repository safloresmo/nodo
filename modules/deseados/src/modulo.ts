import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosDeseados } from "./avisos.ts";
import { semanaDeseados } from "./semana.ts";
import { anioDeseados } from "./anio.ts";

// La plantilla genérica «deseados» (en el núcleo) sigue siendo la que se elige al crear un área; un área hecha con ella se
// convierte con `deseados.convertir_deseados` (la web lo ofrece con «Activar»), y `deseados.crear_deseados` crea una ya del módulo.
export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosDeseados, semana: semanaDeseados, anio: anioDeseados }, dinero: {
  deseados: { concepto: "cosa", monto: "precio_pagado", fecha: "comprado_el", moneda: "moneda", de: "De lo que querías comprar", categorias: ["compras", "ropa", "gustos", "personal"], huella: "deseado|" },
} });
