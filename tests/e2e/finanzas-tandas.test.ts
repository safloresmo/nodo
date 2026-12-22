import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { revisar } from "./revisar-pantalla.ts";

// Tandas a 390 y 1280 px, en claro y oscuro: cifras redondas e inventadas, y el dinero de cada paso comprobado contra el resumen.
// Con CAPTURAS=<carpeta> deja una imagen de cada vista.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const VISTAS = [{ ancho: 1280, alto: 900 }, { ancho: 390, alto: 844 }] as const;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const sumar = (f: string, dias: number) => iso(new Date(new Date(`${f}T12:00:00`).getTime() + dias * 86_400_000));
const ultimoDia = (y: number, m: number) => new Date(y, m, 0).getDate();
/** La próxima quincena (el 15 o el último día) después de hoy, y la de `atras` quincenas antes. */
function quincena(hoy: string, atras: number): string {
  const [y0, m0, d0] = hoy.split("-").map(Number) as [number, number, number];
  let f: [number, number, number] = d0 < 15 ? [y0, m0, 15] : d0 < ultimoDia(y0, m0) ? [y0, m0, ultimoDia(y0, m0)] : [m0 === 12 ? y0 + 1 : y0, m0 === 12 ? 1 : m0 + 1, 15];
  for (let k = 0; k < atras; k++) {
    const [y, m, d] = f;
    const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
    f = d === 15 ? [py, pm, ultimoDia(py, pm)] : [y, m, 15];
  }
  return `${f[0]}-${String(f[1]).padStart(2, "0")}-${String(f[2]).padStart(2, "0")}`;
}

/** El tema se pone como lo hace el botón de la barra. Y el aviso de la acción anterior ya se fue. */
async function ponerTema(page: Page, tema: "claro" | "oscuro") {
  await page.evaluate((t) => { document.documentElement.dataset.tema = t; }, tema);
  await page.locator(".aviso.ver").waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
}

const NOMBRES = ["Rosa", "Tomás", "Elena", "Iván", "Lucía", "Daniel", "Tú", "Nora", "Óscar", "Julia"];
const FAMILIA = ["Mariana", "Hugo", "Irma", "Pablo", "Carmen", "Sofía", "Raúl", "Tere"];

async function prepararArea(page: Page, nombre: string) {
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), nombre, motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Banco", clase: "corriente", moneda: "MXN" }, unidad: "pesos", motivo: "cuenta de prueba" });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Banco", saldo: "50000.00", fecha: "2026-01-01", motivo: "saldo de prueba" });
  return f as { area: string; colecciones: Record<string, string> };
}
const resumen = async (page: Page, area: string) => {
  const r = await accion(page, "finanzas.resumen", { area, campos: ["por_moneda", "cuentas", "puedes_gastar"] });
  const t = r.por_moneda.MXN;
  const saldo = (n: string) => r.cuentas.find((c: any) => c.nombre === n)?.saldo as string | undefined;
  return { neto: t.neto as string, gasto: t.gasto_mes as string, ingreso: t.ingreso_mes as string, banco: saldo("Banco")!, tanda: saldo("Tanda Oficina") ?? saldo("Tanda Familia") ?? saldo("Tanda Cajita"), libre: (Number(t.disponible) - Number(t.deuda)).toFixed(2) };
};
const hoyDe = async (page: Page, area: string) => (await accion(page, "finanzas.ver_tandas", { area })).hoy as string;

test("Tandas: participas y organizas, en claro y oscuro, a 390 y 1280 px; el dinero no es gasto ni ingreso", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await registrarse(page, usuarioNuevo("tandas"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await prepararArea(page, "Finanzas");
  const area = f.area;
  const hoy = await hoyDe(page, area);

  // Oficina: participas, quincenal; hoy va el turno 5 y el tuyo es el 7
  await accion(page, "finanzas.crear_tanda", { area, nombre: "Oficina", rol: "participo", aportacion: "1000.00", frecuencia: "quincenal", primera_fecha: quincena(hoy, 4), participantes: NOMBRES.map((nombre) => ({ nombre, tuyo: nombre === "Tú" })), organiza: "Rosa", cuenta_pago: "Banco", motivo: "tanda de prueba" });
  // Familia: organizas, semanal; ya se entregaron 4 turnos y el 5 es de Carmen
  const viernes5 = sumar(hoy, 3);
  await accion(page, "finanzas.crear_tanda", { area, nombre: "Familia", rol: "organizo", aportacion: "500.00", frecuencia: "semanal", primera_fecha: sumar(viernes5, -28), participantes: FAMILIA.map((nombre) => ({ nombre, tuyo: nombre === "Mariana" })), cuenta_pago: "Banco", motivo: "tanda de prueba" });
  for (let turno = 1; turno <= 4; turno++) {
    const dia = sumar(viernes5, -7 * (5 - turno));
    for (const quien of FAMILIA) await accion(page, "finanzas.anotar_pago_de_tanda", { area, tanda: "Familia", lugar: quien, turno, sin_movimiento: true, fecha: dia, motivo: "preparo" });
    await accion(page, "finanzas.entregar_tanda", { area, tanda: "Familia", sin_movimiento: true, fecha: dia, motivo: "preparo" });
  }
  for (const quien of ["Mariana", "Hugo", "Irma", "Pablo", "Carmen"]) await accion(page, "finanzas.anotar_pago_de_tanda", { area, tanda: "Familia", lugar: quien, turno: 5, sin_movimiento: true, fecha: sumar(viernes5, -3), motivo: "preparo" });
  // Oficina: cuatro pagos tuyos y lo que ya pusieron los demás en el turno que va
  for (let turno = 1; turno <= 4; turno++) await accion(page, "finanzas.anotar_pago_de_tanda", { area, tanda: "Oficina", turno, sin_movimiento: true, motivo: "preparo" });
  for (const quien of ["Rosa", "Tomás", "Elena", "Iván", "Lucía", "Daniel"]) await accion(page, "finanzas.anotar_pago_de_tanda", { area, tanda: "Oficina", lugar: quien, turno: 5, sin_movimiento: true, motivo: "preparo" });

  const antes = await resumen(page, area);
  await page.goto(`/a/${area}/finanzas/tandas`);
  await page.getByRole("heading", { level: 1, name: "Tandas" }).waitFor();
  await page.getByRole("button", { name: /^Ya pagué la del/ }).waitFor();

  // --- participas: la rueda, tu turno y lo que te toca
  await page.getByText(/^Te tocan \$10,000 el \d+ de /).waitFor();
  await page.getByText("Entrada esperada, no cuenta como sueldo").waitFor();
  await page.getByText(/Pones \$10,000 en total y recibes \$10,000\. No ganas ni pierdes: lo juntas\./).waitFor();
  const faltas: string[] = [];
  for (const tema of ["claro", "oscuro"] as const) {
    await ponerTema(page, tema);
    for (const v of VISTAS) {
      await page.setViewportSize({ width: v.ancho, height: v.alto });
      await page.getByRole("heading", { name: "Los diez turnos" }).waitFor();
      faltas.push(...(await revisar(page, `participo ${tema} ${v.ancho}px`)));
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/tandas-participo-${v.ancho}-${tema}.png`, fullPage: true });
    }
  }
  await ponerTema(page, "claro");
  await page.setViewportSize({ width: 1280, height: 900 });

  // ya pagué la del día: sale de Banco contra la tanda, una sola vez
  await page.getByRole("button", { name: /^Ya pagué la del/ }).click();
  await page.getByRole("button", { name: "Anotar pago" }).dblclick();
  await page.getByText("Pago anotado").waitFor();
  const puse = await resumen(page, area);
  assert.equal(puse.banco, "49000.00", "un doble toque anota un solo pago");
  assert.equal(puse.tanda, "5000.00", "lo puesto antes (marcado sin movimiento) y lo de ahora");
  assert.deepEqual([puse.neto, puse.gasto, puse.ingreso], [antes.neto, "0.00", "0.00"], "poner no es gasto ni baja el patrimonio");
  assert.equal(puse.libre, "49000.00");
  await page.getByRole("button", { name: "Deshacer" }).click();
  await page.getByText("Deshecho").waitFor();
  assert.deepEqual(await resumen(page, area), antes, "deshacer deja todo como estaba");

  // --- organizas
  await page.getByRole("button", { name: /^Familia/ }).click();
  await page.getByText(/^Toca a cada quien cuando te dé su parte\./).waitFor();
  await page.getByText(/Faltan Sofía, Raúl y Tere: \$1,500\./).waitFor();
  await page.getByText("Es dinero de la tanda. No suma a tu patrimonio.").waitFor();
  await page.getByText("El mensaje lo mandas tú. Nodo no les escribe.").waitFor();
  assert.match((await page.locator("blockquote").innerText()).trim(), /^Hola, Sofía\. Falta tu parte de la tanda, \$500, para el \S+ \d+\. Gracias\.$/);
  for (const tema of ["claro", "oscuro"] as const) {
    await ponerTema(page, tema);
    for (const v of VISTAS) {
      await page.setViewportSize({ width: v.ancho, height: v.alto });
      await page.getByRole("heading", { name: "El orden" }).waitFor();
      faltas.push(...(await revisar(page, `organizo ${tema} ${v.ancho}px`)));
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/tandas-organizo-${v.ancho}-${tema}.png`, fullPage: true });
    }
  }
  await ponerTema(page, "claro");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Copiar mensaje" }).click();
  await page.getByText("Mensaje copiado").waitFor();

  // tocar a Sofía: entra su parte a Banco contra la tanda, sin ser ingreso; tocarla otra vez lo quita
  const base = await resumen(page, area);
  await page.getByRole("button", { name: /^Sofía, turno 6.*Falta/ }).click();
  await page.getByRole("button", { name: /^Sofía, turno 6.*Pagó/ }).waitFor();
  const juntando = await resumen(page, area);
  assert.equal(juntando.banco, "50500.00");
  assert.deepEqual([juntando.neto, juntando.libre, juntando.gasto, juntando.ingreso], [base.neto, base.libre, "0.00", "0.00"], "lo que juntas no suma a tu patrimonio ni a tu dinero libre");
  await page.getByRole("button", { name: /^Sofía, turno 6.*Pagó/ }).click();
  await page.getByRole("button", { name: /^Sofía, turno 6.*Falta/ }).waitFor();
  assert.deepEqual(await resumen(page, area), base);

  // entregar a Carmen lo reunido: sale de Banco contra la tanda
  await page.getByRole("button", { name: /^Sofía, turno 6.*Falta/ }).click();
  await page.getByRole("button", { name: /^Sofía, turno 6.*Pagó/ }).waitFor();
  await page.getByRole("button", { name: /^Raúl, turno 7.*Falta/ }).click();
  await page.getByRole("button", { name: /^Raúl, turno 7.*Pagó/ }).waitFor();
  await page.getByRole("button", { name: /^Tere, turno 8.*Falta/ }).click();
  await page.getByText("Ya pagaron todos.").waitFor();
  await page.getByRole("button", { name: "Entregar a Carmen" }).click();
  await page.getByRole("button", { name: "Entregar", exact: true }).dblclick();
  await page.getByText("Entregado a Carmen").waitFor();
  const entregado = await resumen(page, area);
  assert.equal(entregado.banco, "47500.00", "entró lo de tres personas ($1,500) y salieron los $4,000 del turno, con tu parte");
  // de los $4,000, $2,500 los habían dado «sin movimiento» (fuera de Nodo): ese dinero nunca estuvo en tus cuentas y al salir de ellas baja el patrimonio, sin ser gasto
  assert.deepEqual([entregado.neto, entregado.gasto, entregado.ingreso], [(Number(base.neto) - 2500).toFixed(2), "0.00", "0.00"]);
  const ver = (await accion(page, "finanzas.ver_tandas", { area })).tandas.find((t: any) => t.nombre === "Familia");
  assert.equal(ver.turno_actual, 6, "el doble toque entregó una sola vez");

  // cambiar el orden: el turno que va ya no se mueve, Raúl baja
  await page.getByRole("button", { name: "Bajar a Raúl" }).click();
  await page.getByText("Orden cambiado").waitFor();
  const orden = (await accion(page, "finanzas.ver_tandas", { area })).tandas.find((t: any) => t.nombre === "Familia").lugares.map((l: any) => l.nombre);
  assert.deepEqual(orden.slice(4), ["Carmen", "Sofía", "Tere", "Raúl"]);

  // «ocultar datos»: ni los nombres ni los montos se leen
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await page.reload();
  await page.getByRole("heading", { name: "Tandas" }).waitFor();
  await page.getByRole("button", { name: /^oculto/ }).first().waitFor();
  const visible = await page.locator("main").innerText();
  assert.doesNotMatch(visible, /\$\d|Rosa|Tomás|Carmen|Sofía|Mariana/, "con los datos ocultos no queda ningún nombre ni monto");
  await page.evaluate(() => localStorage.removeItem("nodo.oculto"));

  assert.deepEqual(faltas, []);
  assert.deepEqual(errores, []);
  await ctx.close();
});

test("Tandas: sin tandas, el alta en pasos y una tanda terminada", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await registrarse(page, usuarioNuevo("tandas"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { area } = await prepararArea(page, "Finanzas");
  const hoy = await hoyDe(page, area);
  const faltas: string[] = [];

  await page.goto(`/a/${area}/finanzas/tandas`);
  await page.getByText("Todavía no tienes tandas").waitFor();
  for (const tema of ["claro", "oscuro"] as const) {
    await ponerTema(page, tema);
    for (const v of VISTAS) {
      await page.setViewportSize({ width: v.ancho, height: v.alto });
      faltas.push(...(await revisar(page, `vacío ${tema} ${v.ancho}px`)));
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/tandas-vacio-${v.ancho}-${tema}.png`, fullPage: true });
    }
  }
  await ponerTema(page, "claro");
  await page.setViewportSize({ width: 1280, height: 900 });

  // el alta, en tres pasos cortos
  await page.getByRole("button", { name: "Anotar mi primera tanda" }).click();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByText("Ponle un nombre a la tanda").waitFor();
  await page.getByLabel("Nombre de la tanda").fill("Cajita");
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByText("Escribe cuánto pone cada número").waitFor();
  await page.getByLabel("Cuánto pone cada número en cada turno").fill("200");
  await page.getByLabel("Cada cuánto").selectOption("semanal");
  await page.getByLabel("Día del primer turno").fill(sumar(hoy, -21));
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByLabel("Nombre del turno 2").fill("Ana");
  await page.getByLabel("Nombre del turno 3").fill("Beto");
  await page.getByText(/^Son 3 números: cada turno se cobran \$600\./).waitFor();
  // el primer turno ya pasó: se pregunta qué de eso ya se hizo
  await page.getByText("Ya pasaron 3 turnos").waitFor();
  await page.getByLabel("Ya puse mis pagos de esos turnos").check();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/tandas-nueva-1280-claro.png` });
  faltas.push(...(await revisar(page, "nueva tanda")));
  await page.getByRole("button", { name: "Crear tanda" }).click();
  await page.getByText("Tanda anotada").waitFor();
  // lo marcado no movió ninguna cuenta; el cobro sigue pendiente y la tanda no está terminada
  await page.getByText(/^Te tocan \$600 el \d+ de /).waitFor();
  const marcado = await resumen(page, area);
  assert.equal(marcado.banco, "50000.00");
  assert.equal((await accion(page, "finanzas.ver_tandas", { area })).tandas[0].terminada, false);
  await accion(page, "finanzas.cobrar_tanda", { area, tanda: "Cajita", sin_movimiento: true, motivo: "cobro" });
  const fin = await resumen(page, area);
  assert.equal(fin.tanda, "0.00", "al terminar, la cuenta de la tanda queda en cero");
  await page.reload();
  await page.getByText("Esta tanda terminó").waitFor();
  for (const tema of ["claro", "oscuro"] as const) {
    await ponerTema(page, tema);
    for (const v of VISTAS) {
      await page.setViewportSize({ width: v.ancho, height: v.alto });
      faltas.push(...(await revisar(page, `terminada ${tema} ${v.ancho}px`)));
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/tandas-terminada-${v.ancho}-${tema}.png`, fullPage: true });
    }
  }
  assert.deepEqual(faltas, []);
  assert.deepEqual(errores, []);
  await ctx.close();
});
