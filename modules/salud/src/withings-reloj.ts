import type { ContextoSync, ResultadoSync } from "@nodo/plugin-sdk";
import { type DiaDeActividadDeWithings, type ResumenDeSuenoDeWithings, convertirRelojDeWithings } from "./servicios.ts";

// La sincronización del reloj de Withings hacia Salud (conector `withings`, sincronización `reloj`): un registro por día en
// «metricas» con los pasos y la energía activa de `getactivity` y el sueño de `getsummary`. La huella es la fecha: traerlo otra
// vez no duplica y el día en curso va como parcial. La primera vez pide 90 días; después, 7 (un día se corrige al siguiente).

const DIAS_LA_PRIMERA_VEZ = 90;
const DIAS_DESPUES = 7;

const diaDe = (fecha: Date, zona: string): string => new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(fecha);
const restarDias = (dia: string, n: number): string => new Date(Date.parse(`${dia}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

interface Respuesta {
  status?: number;
  body?: { activities?: DiaDeActividadDeWithings[]; series?: ResumenDeSuenoDeWithings[] };
}

export async function traerRelojDeWithings(ctx: ContextoSync): Promise<ResultadoSync> {
  const hoy = diaDe(ctx.ahora, ctx.zona);
  const entrada = { startdateymd: restarDias(hoy, (ctx.posicion ? DIAS_DESPUES : DIAS_LA_PRIMERA_VEZ) - 1), enddateymd: hoy };
  const leer = async (operacion: string): Promise<NonNullable<Respuesta["body"]> | null> => {
    const r = (await ctx.llamar(operacion, entrada)) as Respuesta;
    return r.status === 0 ? (r.body ?? {}) : null;
  };
  // shortcut: no sigue `more`/`offset`; si Withings parte los 90 días de la primera vez, lo más viejo no llega
  const actividad = await leer("actividad");
  const sueno = await leer("sueno");
  // una conexión autorizada antes del permiso de actividad recibe un rechazo: no se trae nada y la posición no avanza, para no
  // tumbar los pesajes, que corren en la misma sincronización; al volver a autorizar llegan los 90 días
  if (!actividad || !sueno) return { registros: [] };
  return { registros: convertirRelojDeWithings(actividad.activities ?? [], sueno.series ?? [], hoy), posicion: { hasta: hoy } };
}
