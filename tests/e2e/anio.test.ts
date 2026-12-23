import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// El reloj fijo: lunes 21 de diciembre de 2026, así «Tu año» se ofrece solo en Inicio.
let entorno: Entorno;
before(async () => { entorno = await levantar({ ahora: () => new Date("2026-12-21T16:00:00Z") }); });
after(() => entorno?.parar());

test("Tu año: con poco dice cuánto falta, con datos dibuja cada área, tapa los importes y cabe en teléfono", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("anio"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.goto("/anio");
  await page.getByRole("heading", { name: "Tu año", exact: true }).waitFor();
  await page.getByText("Todavía no hay nada de 2026").waitFor();
  assert.equal(await page.locator(".anio-veinte rect.anio-a").count(), 0);
  // sin nada del año anterior no hay botón para verlo
  assert.equal(await page.getByRole("button", { name: "2025" }).count(), 0);

  const espacio = await espacioPersonal(page);
  const f = await accion<{ area: string; colecciones: Record<string, string> }>(page, "finanzas.crear_finanzas", { espacio, motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "50000.00", fecha: "2026-01-01", motivo: "saldo" });
  const mov = (concepto: string, monto: string, fecha: string, clase = "gasto") => accion(page, "finanzas.registrar_movimiento", { area: f.area, cuenta: "Nómina", concepto, monto, fecha, clase, motivo: "prueba" });
  for (let m = 1; m <= 10; m++) await mov(`Renta ${m}`, m === 8 ? "4000.00" : "2000.00", `2026-${String(m).padStart(2, "0")}-05`);
  await mov("Sueldo", "10000.00", "2026-03-01", "ingreso");
  await mov("Viejo", "100.00", "2025-06-01");
  // en diciembre y enero se ofrece sola desde Inicio (con al menos un área)
  await page.goto("/");
  await page.getByRole("link", { name: /^Tu año \d{4}$/ }).click();
  await page.getByText("Llevas 11 registros de 2026").waitFor();
  assert.equal(await page.locator(".anio-veinte rect.anio-a").count(), 11);

  const s = await accion<{ area: string }>(page, "salud.crear_salud", { espacio, motivo: "mi salud" });
  for (let d = 1; d <= 10; d++) await accion(page, "salud.registrar_entreno", { area: s.area, fecha: `2026-02-${String(d).padStart(2, "0")}`, actividad: "Pierna", minutos: 50, motivo: "entreno" });
  await page.reload();
  await page.getByRole("heading", { name: "Tu dinero" }).waitFor();
  const dinero = page.locator("section.anio-lamina").filter({ hasText: "Tu dinero" });
  await dinero.getByText("Salió más de lo que entró, y tu mes más caro fue agosto.").waitFor();
  await dinero.locator(".anio-cifra.neg").getByText(/12,000\.00/).waitFor();
  // el dibujo refleja el dato: doce meses, dos columnas por mes y agosto con la más alta
  assert.equal(await dinero.locator("svg rect").count(), 24);
  const altos = await dinero.locator("svg rect.anio-b").evaluateAll((r) => r.map((x) => Number(x.getAttribute("height"))));
  assert.equal(altos.indexOf(Math.max(...altos)), 7);
  // el tejido de Salud: 365 cuadritos, diez llenos
  const salud = page.locator("section.anio-lamina").filter({ hasText: "Tu cuerpo" });
  await salud.getByText("Entrenaste 10 días. Tu mejor racha fue en febrero, de 10 días seguidos.").waitFor();
  // enero es antes de tu primer entreno: no son ceros, son «aún no anotabas»
  assert.equal(await salud.locator("svg rect.anio-aun-celda").count(), 31);
  await salud.getByText("Aún no anotabas antes de febrero").waitFor();
  assert.equal(await salud.locator("svg rect").count(), 365);
  assert.equal(await salud.locator("svg rect.anio-a").count(), 10);
  await page.getByText(/Anotaste 21 cosas en 2 áreas\. El mes en que más anotaste fue febrero, con 11/).waitFor();
  assert.equal(await page.locator(".anio-portada svg rect").count() > 0, true);
  await page.waitForTimeout(450); // que termine la entrada de las láminas
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/anio-1280.png`, fullPage: true });

  // sin huecos a 1280: la última fila de láminas ocupa todo el ancho
  const cajas = await page.locator(".anio-laminas > section").evaluateAll((e) => e.map((x) => x.getBoundingClientRect()).map((r) => ({ x: r.x, w: r.width, y: r.y })));
  const ultimaFila = cajas.filter((c) => Math.abs(c.y - cajas.at(-1)!.y) < 2);
  const contenedor = await page.locator(".anio-laminas").evaluate((e) => e.getBoundingClientRect().width);
  assert.ok(Math.abs(ultimaFila.reduce((a, c) => a + c.w, 0) - contenedor) < 30, "la última fila deja un hueco");

  // oscuro
  await page.evaluate(() => document.documentElement.setAttribute("data-tema", "oscuro"));
  await page.waitForTimeout(900); // que termine el cambio de tema
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/anio-1280-oscuro.png`, fullPage: true });
  await page.evaluate(() => document.documentElement.removeAttribute("data-tema"));

  // el año anterior ya se ofrece porque hay algo de ese año; con uno solo es una hoja que lo dice
  await page.getByRole("button", { name: "2025" }).click();
  await page.getByText("Llevas 1 registro de 2025").waitFor();
  await page.getByRole("button", { name: "2026" }).click();
  await page.getByRole("heading", { name: "Tu dinero" }).waitFor();

  // teléfono: nada se sale y las láminas se deslizan una por pantalla
  await page.setViewportSize({ width: 390, height: 844 });
  const ancho = await page.evaluate(() => ({ contenido: document.documentElement.scrollWidth, ventana: innerWidth }));
  assert.ok(ancho.contenido <= ancho.ventana, `desbordamiento horizontal: ${ancho.contenido} > ${ancho.ventana}`);
  assert.equal(await page.locator(".anio-laminas").evaluate((e) => getComputedStyle(e).scrollSnapType), "x mandatory");
  // cada lámina llena la pantalla visible y hay un punto por lámina
  const alto = await page.locator("section.anio-lamina").first().evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(alto >= 460 && alto <= 844, `la lámina mide ${alto}`);
  assert.equal(await page.locator(".anio-puntos i").count(), 4);
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/anio-390.png` });

  // con los importes ocultos no queda ninguna cifra de dinero y las columnas se igualan
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await page.reload();
  await page.getByRole("heading", { name: "Tu dinero" }).waitFor();
  assert.equal(await page.getByText(/12,000|\$/).count(), 0);
  const alturas = await page.locator("section.anio-lamina").filter({ hasText: "Tu dinero" }).locator("svg rect").evaluateAll((r) => [...new Set(r.map((x) => x.getAttribute("height")))]);
  assert.equal(alturas.length, 1);
});
