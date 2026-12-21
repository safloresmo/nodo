import type { ContextoSync, RegistroExterno, ResultadoSync } from "@nodo/plugin-sdk";
import { type DiaDeFatSecret, convertirDiaDeFatSecret } from "./servicios.ts";

// La sincronización de FatSecret hacia Salud (conector `fatsecret`, sincronización `comidas`): el total de cada día del
// diario con sus macros, de `food_entries.get_month.v2` (https://platform.fatsecret.com/docs/v2/food_entries.get_month).
// Pide el mes en curso y el anterior (un total de ayer puede corregirse al día siguiente); la primera vez, tres meses. La
// huella es la fecha: traerlo otra vez no duplica, el total que cambió se aplica con la versión leída, y el día en curso
// va como parcial. Los días que FatSecret deja de tener no se quitan de Nodo (el mes solo lista los días con comidas).

const MESES_LA_PRIMERA_VEZ = 3;
const MESES_DESPUES = 2;

const diaDe = (fecha: Date, zona: string): string => new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(fecha);
/** Días desde 1970-01-01 del primer día de un mes (año, mes de 0 a 11). */
const diasDelMes = (anio: number, mes: number): number => Math.floor(Date.UTC(anio, mes, 1) / 86_400_000);

interface MesDeFatSecret {
  error?: { code?: unknown };
  month?: { day?: DiaDeFatSecret | DiaDeFatSecret[] };
}

export async function traerDeFatSecret(ctx: ContextoSync): Promise<ResultadoSync> {
  const hoy = diaDe(ctx.ahora, ctx.zona);
  const [anio, mes] = hoy.split("-").map(Number) as [number, number];
  const meses = ctx.posicion ? MESES_DESPUES : MESES_LA_PRIMERA_VEZ;
  const registros: RegistroExterno[] = [];
  for (let i = 0; i < meses; i++) {
    const r = (await ctx.llamar("diario_del_mes", { date: diasDelMes(anio, mes - 1 - i) })) as MesDeFatSecret;
    // FatSecret contesta 200 aun con error: el código va en el cuerpo
    if (r.error) throw new Error(`FatSecret respondió el error ${typeof r.error.code === "number" || typeof r.error.code === "string" ? String(r.error.code).slice(0, 10) : "desconocido"}`);
    // un solo día puede venir como objeto en vez de lista
    for (const d of ([] as DiaDeFatSecret[]).concat(r.month?.day ?? [])) {
      const c = convertirDiaDeFatSecret(d, hoy);
      if (c) registros.push(c);
    }
  }
  return { registros, posicion: { hasta: hoy } };
}
