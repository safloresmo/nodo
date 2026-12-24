import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

/** El mes completo de hace `n` meses, en UTC (la zona de la cuenta nueva), con los días hábiles que tiene. */
function mes(n: number) {
  const hoy = new Date();
  const desde = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - n, 1));
  const hasta = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - n + 1, 0));
  let habiles = 0;
  for (let d = new Date(desde); d <= hasta; d = new Date(d.getTime() + 86_400_000)) if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) habiles++;
  const f = (d: Date) => d.toISOString().slice(0, 10);
  return { desde: f(desde), hasta: f(hasta), habiles };
}

test("precio en horas: la línea bajo el precio, la hoja que explica, el interruptor y ocultar importes", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("horas"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  const { area: trabajo } = await accion(page, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes: ["turnos", "nomina"], motivo: "mi trabajo" });
  await accion(page, "trabajo.definir_empleo", { area: trabajo, nombre: "Oficina", moneda: "MXN", periodo_pago: "Mensual", jornada_horas: 8, motivo: "prueba" });
  // a $125 la hora neta: el neto de cada mes es sus horas por 125
  for (const n of [1, 2]) {
    const m = mes(n);
    await accion(page, "trabajo.registrar_recibo", { area: trabajo, empleo: "Oficina", periodo_desde: m.desde, periodo_hasta: m.hasta, fecha_pago: m.hasta, percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: `${m.habiles * 8 * 125}.00`, exento: "0.00" }], motivo: "prueba" });
  }
  const { area } = await accion(page, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo: "mi lista" });
  await accion(page, "deseados.desear", { area, cosa: "Audífonos", precio: "2500.00", prioridad: "Alta", motivo: "prueba" });
  await accion(page, "deseados.desear", { area, cosa: "Dron", precio: "10000.00", prioridad: "Media", motivo: "prueba" });
  await accion(page, "deseados.desear", { area, cosa: "Lápiz", precio: "50.00", prioridad: "Baja", motivo: "prueba" });
  await accion(page, "deseados.desear", { area, cosa: "Maleta", precio: "100.00", moneda: "USD", motivo: "prueba" });
  await accion(page, "deseados.apartar", { area, deseado: "Audífonos", ahorrado: "1000.00", motivo: "prueba" });

  const carpeta = process.env.CAPTURAS;
  if (carpeta) mkdirSync(carpeta, { recursive: true });
  const fotos = async (nombre: string) => {
    if (!carpeta) return;
    for (const [ancho, alto, tema] of [[1280, 900, "claro"], [1280, 900, "oscuro"], [390, 844, "claro"], [390, 844, "oscuro"]] as const) {
      await page.setViewportSize({ width: ancho, height: alto });
      await page.evaluate((t) => (document.documentElement.dataset.tema = t), tema);
      await page.waitForTimeout(450);
      await page.screenshot({ path: `${carpeta}/${nombre}-${ancho}-${tema}.png` });
    }
    await page.evaluate(() => (document.documentElement.dataset.tema = "claro"));
    await page.setViewportSize({ width: 1280, height: 900 });
  };

  const lectura = await accion(page, "deseados.valor_de_la_hora", { area });
  assert.equal(lectura.valores[0].por_hora, "125.00");

  await page.goto(`/a/${area}`);
  const panel = page.getByRole("region", { name: "Lo de hoy en Por comprar" });
  await panel.getByRole("button", { name: "20 horas de tu trabajo" }).waitFor();
  await panel.getByRole("button", { name: "80 horas de tu trabajo" }).waitFor();
  await panel.getByRole("button", { name: "24 minutos de tu trabajo" }).waitFor();
  assert.equal(await panel.locator(".des-fila", { hasText: "Maleta" }).locator(".des-horas").count(), 0, "otra moneda: sin línea");
  assert.match(await panel.locator(".des-pie").innerText(), /Una hora de tu trabajo te deja \$125\.00, ya con descuentos\. Cómo se calcula/);
  await fotos("horas-lista");

  await panel.getByRole("button", { name: "20 horas de tu trabajo" }).click();
  const hoja = page.getByRole("dialog", { name: "Cuánto trabajo es" });
  await hoja.waitFor();
  const texto = await hoja.innerText();
  assert.match(texto, /20 horas/);
  assert.match(texto, /Dos turnos y medio, a \$2,500\.00/);
  assert.match(texto, /Te deja cada hora, ya con descuentos\s+\$125\.00/);
  assert.match(texto, /Recibos de \S+ a \S+/);
  assert.match(texto, /Ya apartaste \$1,000\.00\s+Te faltan 12 horas/);
  assert.equal(await hoja.locator(".turnos i").count(), 3);
  for (const b of await hoja.locator(".boton, .interruptor").all()) assert.ok((await b.boundingBox())!.height >= 44);
  await fotos("horas-hoja");

  // apagar: la línea se va, y sigue apagado al volver; el pie ofrece encenderlo
  await hoja.getByRole("button", { name: /Ver mis deseos en horas/ }).click();
  await page.keyboard.press("Escape");
  assert.equal(await panel.locator(".des-horas").count(), 0);
  await page.reload();
  await panel.getByText("Audífonos").first().waitFor();
  await panel.getByRole("button", { name: "Ver mis deseos en horas" }).waitFor();
  assert.equal(await panel.locator(".des-horas").count(), 0);
  await panel.getByRole("button", { name: "Ver mis deseos en horas" }).click();
  await panel.getByRole("button", { name: "20 horas de tu trabajo" }).waitFor();

  // ocultar importes tapa también las horas y el valor de la hora
  await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
  const nota = page.getByRole("status").filter({ hasText: "Solo se ocultan en esta pantalla" });
  if (await nota.count()) await nota.getByRole("button", { name: "Entendido" }).click();
  await panel.locator(".des-horas").first().waitFor();
  for (const chip of await panel.locator(".des-horas").all()) assert.ok((await chip.boundingBox())!.height >= 44, "«horas de tu trabajo» mide menos de 44 px");
  const visible = await panel.innerText();
  assert.doesNotMatch(visible, /20 horas|80 horas|24 minutos|\$125/);
  assert.match(visible, /de tu trabajo/);
  await panel.locator(".des-horas").first().click();
  const tapada = await page.getByRole("dialog", { name: "Cuánto trabajo es" }).innerText();
  assert.doesNotMatch(tapada, /20 horas|\$125|\$2,500/);
  await contexto.close();
});

test("quien no tiene Trabajo no ve horas ni el valor de nadie", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("sinhoras"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { area } = await accion(page, "deseados.crear_deseados", { espacio: await espacioPersonal(page), nombre: "Por comprar", motivo: "mi lista" });
  await accion(page, "deseados.desear", { area, cosa: "Audífonos", precio: "2500.00", motivo: "prueba" });
  await page.goto(`/a/${area}`);
  const panel = page.getByRole("region", { name: "Lo de hoy en Por comprar" });
  await panel.getByText("Audífonos").waitFor();
  await page.waitForTimeout(800);
  assert.equal(await panel.locator(".des-horas, .des-pie").count(), 0);
  assert.deepEqual((await accion(page, "deseados.valor_de_la_hora", { area })).valores, []);
  await contexto.close();
});
