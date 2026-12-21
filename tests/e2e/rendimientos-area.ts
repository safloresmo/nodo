import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Datos de ejemplo: cuatro cuentas con tasa o sin ella, tres meses de interés y un cargo por vencer.
export const HOY = "2026-12-20";
export const reloj = () => new Date(`${HOY}T18:00:00Z`);

export async function prepararRendimientos(entorno: Entorno, viewport: { width: number; height: number }) {
  const contexto = await entorno.contexto({ viewport });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("rend"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  const cuenta = (nombre: string, clase: string) => accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre, clase, moneda: "MXN" }, motivo: "cuenta" });
  for (const [nombre, clase] of [["Ahorro Plus", "ahorro"], ["Ahorro Diario", "ahorro"], ["Ahorro Base", "ahorro"], ["Efectivo", "efectivo"], ["Débito", "corriente"]] as const) await cuenta(nombre, clase);
  const saldo = (c: string, s: string) => accion(page, "finanzas.saldo_inicial", { area, cuenta: c, saldo: s, fecha: "2026-06-01", motivo: "arranque" });
  await saldo("Ahorro Plus", "15000.00");
  await saldo("Ahorro Diario", "30000.00");
  await saldo("Efectivo", "10000.00");
  await saldo("Débito", "5000.00");
  await accion(page, "finanzas.definir_condiciones", { area, cuenta: "Ahorro Plus", desde: "2026-01-01", tramos: [{ tasa: 13 }], tope_aportacion: 20000, motivo: "tasa" });
  await accion(page, "finanzas.definir_condiciones", { area, cuenta: "Ahorro Diario", desde: "2026-01-01", tramos: [{ hasta: "20000", tasa: 13 }, { hasta: "1000000", tasa: 7 }, { tasa: 4.5 }], retencion: 0.9, motivo: "tramos" });
  await accion(page, "finanzas.definir_condiciones", { area, cuenta: "Ahorro Base", desde: "2026-01-01", tramos: [{ tasa: 6.25 }], motivo: "tasa" });
  const interes = (c: string, desde: string, hasta: string, bruto: string, retencion?: string) => accion(page, "finanzas.registrar_rendimiento", { area, cuenta: c, desde, hasta, bruto, ...(retencion ? { retencion } : {}), motivo: "interés del mes" });
  await interes("Ahorro Plus", "2026-09-01", "2026-09-30", "150.00");
  await interes("Ahorro Plus", "2026-10-01", "2026-10-31", "160.00");
  await interes("Ahorro Plus", "2026-11-01", "2026-11-30", "155.00");
  await interes("Ahorro Diario", "2026-10-01", "2026-10-31", "240.00", "15.00");
  await interes("Ahorro Diario", "2026-11-01", "2026-11-30", "250.00", "16.00");
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.recurrentes, datos: { nombre: "Renta", monto: "3000.00", moneda: "MXN", frecuencia: "mensual", dia: 25, siguiente_fecha: "2026-12-25", estado: "activo" }, unidad: "pesos", motivo: "cargo fijo" });
  return { page, area };
}
export { levantar };
