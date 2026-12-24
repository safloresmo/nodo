import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosSalud } from "./avisos.ts";
import { traerDeFatSecret } from "./fatsecret.ts";
import { semanaSalud } from "./semana.ts";
import { anioSalud } from "./anio.ts";
import { traerDeHevy } from "./hevy.ts";
import { traerDeWithings } from "./withings.ts";
import { traerRelojDeWithings } from "./withings-reloj.ts";

// Hevy trae entrenamientos, ejercicios y series; Withings, pesajes y composición corporal; FatSecret, el total de cada día de comidas (los conversores puros están en servicios.ts).
export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosSalud, semana: semanaSalud, anio: anioSalud }, dinero: {
  gastos_de_salud: {
    concepto: "concepto", monto: "monto", fecha: "fecha", moneda: "moneda", de: "De tu salud", neutro: "Salud",
    categorias: ["salud", "medic", "doctor", "farmacia"], huella: "salud|gasto|",
    nuevo: (o) => ({ fecha: o.fecha, concepto: o.concepto, tipo: "Otro", monto: o.monto, moneda: o.moneda }),
  },
}, sincronizadores: { "hevy.entrenos": traerDeHevy, "withings.pesajes": traerDeWithings, "withings.reloj": traerRelojDeWithings, "fatsecret.comidas": traerDeFatSecret } });
