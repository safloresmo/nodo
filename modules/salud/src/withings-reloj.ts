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
  body?: { activities?: DiaDeActividadDeWithings[]; series?: ResumenDeSuenoDeWithings[]; more?: boolean | number; offset?: number };
}

export async function traerRelojDeWithings(ctx: ContextoSync): Promise<ResultadoSync> {
  const hoy = diaDe(ctx.ahora, ctx.zona);
  const entrada = { startdateymd: restarDias(hoy, (ctx.posicion ? DIAS_DESPUES : DIAS_LA_PRIMERA_VEZ) - 1), enddateymd: hoy };
  // tope de páginas: un `more` que no se apaga no debe dejar la sincronización dando vueltas
  const leer = async (operacion: string): Promise<{ activities: DiaDeActividadDeWithings[]; series: ResumenDeSuenoDeWithings[] } | null> => {
    const activities: DiaDeActividadDeWithings[] = [];
    const series: ResumenDeSuenoDeWithings[] = [];
    let offset: number | undefined;
    for (let pagina = 0; pagina < 10; pagina++) {
      const r = (await ctx.llamar(operacion, offset === undefined ? entrada : { ...entrada, offset })) as Respuesta;
      if (r.status !== 0) return null;
      activities.push(...(r.body?.activities ?? []));
      series.push(...(r.body?.series ?? []));
      if (!r.body?.more || typeof r.body.offset !== "number") break;
      offset = r.body.offset;
    }
    return { activities, series };
  };
  const actividad = await leer("actividad");
  const sueno = await leer("sueno");
  // una conexión autorizada antes del permiso de actividad recibe un rechazo: no se trae nada y la posición no avanza, para no
  // tumbar los pesajes, que corren en la misma sincronización; al volver a autorizar llegan los 90 días
  if (!actividad || !sueno) return { registros: [] };
  return { registros: convertirRelojDeWithings(actividad.activities, sueno.series, hoy), posicion: { hasta: hoy } };
}
