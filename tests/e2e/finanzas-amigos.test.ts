import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { revisar } from "./revisar-pantalla.ts";

// Cuentas entre amigos a 390 y 1280 px, en claro y oscuro: cifras redondas e inventadas y el dinero de cada paso comprobado contra el resumen.
// Con CAPTURAS=<carpeta> deja una imagen de cada vista.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const VISTAS = [{ ancho: 1280, alto: 900 }, { ancho: 390, alto: 844 }] as const;

async function ponerTema(page: Page, tema: "claro" | "oscuro") {
  await page.evaluate((t) => { document.documentElement.dataset.tema = t; }, tema);
  await page.locator(".aviso.ver").waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
}

/** La pantalla de ahora en claro y oscuro, a 390 y 1280 px: revisa nombres, contraste y desbordes, y deja la captura. */
async function ver(page: Page, nombre: string, faltas: string[], { completa = true }: { completa?: boolean } = {}) {
  for (const tema of ["claro", "oscuro"] as const) {
    await ponerTema(page, tema);
    for (const v of VISTAS) {
      await page.setViewportSize({ width: v.ancho, height: v.alto });
      faltas.push(...(await revisar(page, `${nombre} ${tema} ${v.ancho}px`)));
      const ancho = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (ancho > 0) faltas.push(`${nombre} ${tema} ${v.ancho}px: desborda ${ancho}px a lo ancho`);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/amigos-${nombre}-${v.ancho}-${tema}.png`, fullPage: completa });
    }
  }
  await ponerTema(page, "claro");
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function prepararArea(page: Page, nombre: string) {
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), nombre, motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Banco", clase: "corriente", moneda: "MXN" }, unidad: "pesos", motivo: "cuenta de prueba" });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Banco", saldo: "50000.00", fecha: "2026-01-01", motivo: "saldo de prueba" });
  return f as { area: string; colecciones: Record<string, string> };
}
const resumen = async (page: Page, area: string) => {
  await page.waitForTimeout(400);
  const r = await accion(page, "finanzas.resumen", { area, campos: ["por_moneda", "cuentas"] });
  const t = r.por_moneda.MXN;
  const saldo = (n: string) => r.cuentas.find((c: any) => c.nombre === n)?.saldo as string | undefined;
  return { neto: t.neto as string, gasto: t.gasto_mes as string, ingreso: t.ingreso_mes as string, banco: saldo("Banco")! };
};
const cuenta = async (page: Page, area: string) => (await accion(page, "finanzas.ver_cuentas_de_amigos", { area })).cuentas[0];
const pesos = (n: string) => `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: Number(n) % 1 ? 2 : 0 })}`;

test("Cuentas entre amigos: el alta, los tres repartos, el enlace, los avisos y el dinero contra el resumen", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: entorno.url });
  const page = await ctx.newPage();
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await registrarse(page, usuarioNuevo("amigos"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { area } = await prepararArea(page, "Finanzas");
  const faltas: string[] = [];
  const antes = await resumen(page, area);

  // --- sin cuentas
  // se llega desde la portada de Finanzas, sin saber que existe
  await page.goto(`/a/${area}`);
  const mas = page.getByRole("region", { name: "Más de tu dinero" });
  await mas.waitFor();
  assert.equal(await mas.getByRole("link").count(), 10);
  await ver(page, "portada", faltas);
  await mas.getByRole("link", { name: /Entre amigos/ }).click();
  await page.getByRole("heading", { level: 1, name: "Entre amigos" }).waitFor();
  await page.getByText("Todavía no tienes cuentas entre amigos").waitFor();
  await ver(page, "vacio", faltas);

  // --- la alta
  await page.getByRole("button", { name: "Abrir mi primera cuenta" }).click();
  await page.getByRole("button", { name: "Abrir cuenta" }).click();
  await page.getByText("Ponle un nombre a la cuenta").waitFor();
  await page.getByLabel("Cómo se llama").fill("Fin de semana en la playa");
  await page.getByLabel("Tu nombre").fill("Mariana");
  // el campo tiene lugar para escribir un nombre
  assert.ok((await page.getByLabel("Nombre del amigo 1").boundingBox())!.width > 200, "el campo del amigo se ve");
  await page.getByLabel("Nombre del amigo 1").fill("Bruno");
  await page.getByLabel("Nombre del amigo 2").fill("Celia");
  await page.getByRole("button", { name: "Añadir amigo" }).click();
  await page.getByLabel("Nombre del amigo 3").fill("Diego");
  await page.getByLabel("Del (opcional)").fill("2026-12-18");
  await page.getByLabel("Al (opcional)").fill("2026-12-20");
  await ver(page, "nueva-cuenta", faltas, { completa: false });
  await page.getByRole("button", { name: "Abrir cuenta" }).click();
  await page.getByRole("heading", { level: 1, name: "Fin de semana en la playa" }).waitFor();
  await page.getByText("Añade el primer gasto para ver quién le debe a quién.").waitFor();

  // --- gasto 1: por igual, lo pagaste tú y lo anotas: sale todo de Banco y solo tu parte es gasto
  await page.getByRole("button", { name: "Añadir gasto" }).first().click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Qué fue").fill("Casa en la playa");
  await d.getByLabel("Cuánto", { exact: true }).fill("4000");
  await d.getByText("A cada quien le toca $1,000.").waitFor();
  await d.getByRole("button", { name: "Guardar gasto" }).dblclick();
  await page.getByText("Gasto anotado").waitFor();
  let r = await resumen(page, area);
  assert.equal(r.banco, "46000.00", "un doble toque anota un solo gasto y sale lo que pagaste");
  assert.equal(r.gasto, "1000.00", "en el gasto del mes cuenta solo tu parte");
  assert.equal(r.neto, (Number(antes.neto) - 1000).toFixed(2), "el patrimonio baja solo tu parte");
  assert.equal((await cuenta(page, area)).gastos.length, 1);

  // --- gasto 2: por partes (Diego lleva dos), lo pagó Celia y lo anotas: tu parte es gasto tuyo y queda como deuda
  await page.getByRole("button", { name: "Añadir gasto" }).first().click();
  await d.getByLabel("Qué fue").fill("Súper");
  await d.getByLabel("Cuánto", { exact: true }).fill("2000");
  await d.getByRole("group", { name: "Quién pagó" }).getByRole("button", { name: "Celia" }).click();
  await d.getByRole("button", { name: "Por partes" }).click();
  await d.getByRole("button", { name: "Una parte más para Diego" }).click();
  await d.getByText("Suma $2,000, justo lo que costó. Cada parte es de $400.").waitFor();
  await d.getByText("Tu parte cuenta como gasto tuyo y queda como deuda con Celia.").waitFor();
  await ver(page, "gasto-partes", faltas, { completa: false });
  await d.getByRole("button", { name: "Guardar gasto" }).click();
  await page.getByText("Gasto anotado").waitFor();
  r = await resumen(page, area);
  assert.equal(r.banco, "46000.00", "pagó Celia: no sale dinero de tus cuentas");
  assert.equal(r.gasto, "1400.00");

  // --- gasto 3: por consumo, lo pagó Celia y NO lo anotas: ninguna cuenta tuya se mueve
  await page.getByRole("button", { name: "Añadir gasto" }).first().click();
  await d.getByLabel("Qué fue").fill("Cena en el muelle");
  await d.getByLabel("Cuánto", { exact: true }).fill("1400");
  await d.getByRole("group", { name: "Quién pagó" }).getByRole("button", { name: "Celia" }).click();
  await d.getByRole("button", { name: "Por consumo" }).click();
  await d.getByRole("switch", { name: "Anotarlo en mis movimientos" }).click();
  await d.getByText("No se mueve ninguna cuenta tuya.").waitFor();
  await d.getByLabel("Lo que pidió Tú").fill("250");
  await d.getByLabel("Lo que pidió Bruno").fill("350");
  await d.getByLabel("Lo que pidió Celia").fill("250");
  await d.getByLabel("Lo que pidió Diego").fill("350");
  await d.getByText(/Lo compartido y la propina: \$200, en proporción a lo que pidió cada quien\./).waitFor();
  await ver(page, "gasto-consumo", faltas, { completa: false });
  // si lo pedido pasa del total, lo dice y no deja guardar
  await d.getByLabel("Lo que pidió Diego").fill("1350");
  await d.getByText("Lo pedido suma $2,200, más de lo que costó ($1,400).").waitFor();
  await d.getByRole("button", { name: "Guardar gasto" }).click();
  await d.getByRole("alert").waitFor();
  await d.getByLabel("Lo que pidió Diego").fill("350");
  await d.getByRole("button", { name: "Guardar gasto" }).click();
  await page.getByText("Gasto anotado").waitFor();
  r = await resumen(page, area);
  assert.deepEqual([r.banco, r.gasto], ["46000.00", "1400.00"], "sin anotar no se mueve nada tuyo");

  // --- gasto 4 por la acción (lo pagó Bruno, anotado): tu parte de 200
  await accion(page, "finanzas.anotar_gasto_de_amigos", { area, grupo: "Fin de semana en la playa", concepto: "Gasolina", monto: "800", division: "igual", pago: "Bruno", motivo: "preparo" });
  await page.reload();
  await page.getByRole("heading", { level: 1, name: "Fin de semana en la playa" }).waitFor();
  r = await resumen(page, area);
  assert.deepEqual([r.banco, r.gasto], ["46000.00", "1600.00"]);
  const vista = await cuenta(page, area);
  assert.equal(vista.total, "8200.00");
  assert.equal(vista.puse, "4000.00");
  // lo que dice la pantalla coincide con la lectura del servidor y con el resumen de Finanzas
  await page.getByText(new RegExp(`Te deben ${pesos(vista.saldo).replace("$", "\\$")}`)).first().waitFor();
  await page.getByText(`Todo costó $8,200. Pusiste $4,000 y te tocaban ${pesos(vista.mi_parte)}.`).waitFor();
  await page.getByText(`En tu gasto del mes cuentan tus ${pesos(r.gasto)}. Lo demás espera como dinero que te deben.`).waitFor();
  await page.getByText(`Son los menos posibles. Gasto por gasto serían ${vista.pagos_gasto_por_gasto}.`).waitFor();
  assert.equal(vista.gastos.filter((g: any) => g.anotado).reduce((a: number, g: any) => a + Number(g.tu_parte), 0).toFixed(2), r.gasto, "la suma de tus partes anotadas es el gasto del mes");

  // por igual, con alguien que no entra (solo se mira)
  await page.getByRole("button", { name: "Añadir gasto" }).first().click();
  await d.getByLabel("Qué fue").fill("Taxi");
  await d.getByLabel("Cuánto", { exact: true }).fill("100.01");
  await d.getByRole("checkbox", { name: /Diego/ }).uncheck();
  await d.getByText("Sobran 2 centavos y van para Tú y Bruno.").waitFor();
  await ver(page, "gasto-igual", faltas, { completa: false });
  await d.getByRole("button", { name: "Cancelar" }).click();

  // --- el enlace: se crea desde el héroe y se muestra una sola vez
  await page.getByRole("button", { name: "Compartir enlace" }).click();
  await page.getByText("Enlace creado y copiado").waitFor();
  const direccion = (await page.getByLabel("Dirección del enlace").innerText()).trim();
  assert.match(direccion, /\/c\/[\w-]{10,}$/);
  const token = direccion.split("/c/")[1]!;
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${entorno.url}/c/${token}`);
  await page.getByText("Cualquiera con el enlace ve los nombres, los gastos, los montos y la nota de esta cuenta. Nada más de ti.").waitFor();
  await page.getByText("Deja de abrir 30 días después de quedar a mano.").waitFor();
  await page.getByText("Todavía nadie lo abre").waitFor();
  await page.getByRole("link", { name: "Ver como amigo" }).waitFor();
  await page.getByRole("switch", { name: "Pueden avisar que ya pagaron" }).click();
  await page.waitForFunction(() => document.querySelector("[role=switch][aria-checked=false]") !== null);
  await page.getByRole("switch", { name: "Pueden avisar que ya pagaron" }).click();
  await page.waitForFunction(() => document.querySelector("[role=switch][aria-checked=true]") !== null);
  // un amigo abre el enlace y avisa que ya pagó
  const origen = { "content-type": "application/json", origin: entorno.url };
  const datos = (await (await fetch(`${entorno.url}/c/${token}/datos`, { method: "POST", headers: origen, body: JSON.stringify({ abierta: true }) })).json()) as any;
  const paraMi = datos.liquidacion.find((t: any) => t.a === 1);
  assert.ok(paraMi, "alguien le paga a Mariana");
  assert.equal((await fetch(`${entorno.url}/c/${token}/avisar`, { method: "POST", headers: origen, body: JSON.stringify({ de: paraMi.de, a: 1 }) })).status, 200);
  const ajeno = datos.liquidacion.find((t: any) => t.a !== 1 && t.de !== 1);
  if (ajeno) assert.equal((await fetch(`${entorno.url}/c/${token}/avisar`, { method: "POST", headers: origen, body: JSON.stringify({ de: ajeno.de, a: ajeno.a }) })).status, 200);
  await page.reload();
  await page.getByText(/dice que ya te pagó/).waitFor();
  await page.getByText("Se abrió 1 vez").waitFor();
  if (ajeno) await page.getByText("Confírmalo si ella o él te lo dijo.").waitFor();
  await ver(page, "viaje", faltas);

  // «No fue» descarta un aviso sin cambiar ningún saldo
  if (ajeno) {
    const saldos = JSON.stringify((await cuenta(page, area)).personas);
    await page.getByRole("button", { name: "No fue" }).last().click();
    await page.waitForFunction(() => document.querySelectorAll("[aria-label='Pagos por confirmar'] li").length === 1);
    assert.equal(JSON.stringify((await cuenta(page, area)).personas), saldos);
  }
  // confirmar el de Diego: baja lo que falta y, como es a ti, mueve Banco contra la cuenta del grupo hasta lo que ese grupo llevaba
  const antesPago = await cuenta(page, area);
  const montoAviso = antesPago.avisos[0].monto as string;
  const movible = Math.min(Number(montoAviso), Math.max(0, Number(antesPago.saldo_cuenta)));
  const banco0 = Number((await resumen(page, area)).banco);
  await page.getByRole("button", { name: "Confirmar", exact: true }).click();
  await ver(page, "confirmar-pago", faltas, { completa: false });
  await d.getByRole("button", { name: "Confirmar", exact: true }).click();
  await page.getByText(/^Pago anotado/).waitFor();
  r = await resumen(page, area);
  assert.equal(Number(r.banco), banco0 + movible, "lo que se mueve en Banco nunca pasa de lo que la cuenta del grupo llevaba");
  assert.equal(r.gasto, "1600.00", "un pago no es gasto ni ingreso");
  assert.equal(r.ingreso, "0.00");
  await page.getByRole("button", { name: "Deshacer" }).click();
  await page.getByText("Deshecho").waitFor();
  assert.equal((await resumen(page, area)).banco, String(banco0.toFixed(2)), "deshacer devuelve Banco");

  // --- un pago a mano entre otros dos, sin tocar tus cuentas
  const otro = (await cuenta(page, area)).liquidacion.find((t: any) => t.de_nombre !== "Mariana" && t.a_nombre !== "Mariana");
  if (otro) {
    await page.getByRole("button", { name: new RegExp(`^Anotar pago: ${otro.de_nombre} a ${otro.a_nombre}`) }).click();
    await d.getByRole("button", { name: "Anotar pago" }).click();
    await page.getByText("Pago anotado").waitFor();
    assert.equal((await resumen(page, area)).banco, banco0.toFixed(2));
  }

  // --- editar y quitar un gasto: lo anotado se rehace en el mismo lote y se deshace entero
  const banco1 = (await resumen(page, area)).banco;
  await page.getByRole("button", { name: /^Gasolina/ }).click();
  await d.getByRole("heading", { name: "Editar gasto" }).waitFor();
  await d.getByLabel("Cuánto", { exact: true }).fill("1200");
  await d.getByRole("button", { name: "Guardar gasto" }).click();
  await page.getByText("Gasto actualizado").waitFor();
  assert.equal((await resumen(page, area)).gasto, "1700.00", "tu parte de la gasolina sube de $200 a $300");
  await page.getByRole("button", { name: "Deshacer" }).click();
  await page.getByText("Deshecho").waitFor();
  assert.deepEqual([(await resumen(page, area)).gasto, (await resumen(page, area)).banco], ["1600.00", banco1]);

  // «ocultar datos»: ni los nombres ni los montos ni la dirección se leen
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await page.reload();
  await page.getByRole("heading", { level: 1, name: "Fin de semana en la playa" }).waitFor();
  await page.getByRole("button", { name: /^Casa en la playa/ }).waitFor();
  const visible = await page.locator("main").innerText();
  assert.doesNotMatch(visible, /\$\d|Bruno|Celia|Diego|Mariana|\/c\//, "con los datos ocultos no queda ningún nombre, monto ni dirección");
  await page.evaluate(() => localStorage.removeItem("nodo.oculto"));
  await page.reload();
  await page.getByRole("heading", { level: 1, name: "Fin de semana en la playa" }).waitFor();

  // --- todo a mano: se anotan los pagos que faltan; el enlace dice cuándo deja de abrir
  for (let k = 0; k < 6 && !(await cuenta(page, area)).a_mano; k++) {
    const t = (await cuenta(page, area)).liquidacion[0];
    await accion(page, "finanzas.anotar_pago_de_amigos", { area, grupo: "Fin de semana en la playa", de: t.de, a: t.a, anotar: false, motivo: "preparo" });
  }
  await page.reload();
  await page.getByText("Todos quedaron a mano").waitFor();
  await page.getByText("Todo a mano").waitFor();
  await page.getByText(/El enlace deja de abrir el \d+ de \w+, 30 días después de quedar a mano\./).waitFor();
  // lo que la cuenta del grupo lleva y nadie debe (los pagos no están en tus movimientos) se dice y se cuadra
  const banner = page.getByRole("region", { name: "Lo que no cuadra" });
  if (await banner.waitFor({ timeout: 8000 }).then(() => true, () => false)) {
    await ver(page, "sin-cuadrar", faltas);
    await page.getByRole("button", { name: "Cuadrar sin contarlo" }).click();
    await page.getByText("Cuadrado sin contarlo").waitFor();
    await banner.waitFor({ state: "detached" });
    await page.locator(".aviso.ver").waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
  }
  await ver(page, "a-mano", faltas);

  // --- apagar el enlace: ya no abre y se puede crear otro
  await page.getByRole("button", { name: "Apagar enlace" }).click();
  await page.getByRole("button", { name: "Sí, apagar" }).click();
  await page.getByText("El enlace está apagado: ya no abre.").waitFor();
  assert.equal((await fetch(`${entorno.url}/c/${token}/datos`, { method: "POST", headers: origen, body: JSON.stringify({ abierta: true }) })).status, 404);
  await page.getByRole("button", { name: "Crear otro enlace" }).waitFor();
  await ver(page, "enlace-apagado", faltas);
  await page.getByRole("button", { name: "Crear otro enlace" }).click();
  await page.getByText("Enlace creado y copiado").waitFor();
  await page.getByRole("button", { name: "Copiar enlace" }).waitFor();

  // --- la lista, con foto de la cuenta y una segunda cuenta sin ella
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await page.getByRole("heading", { name: "Editar cuenta" }).waitFor();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  await page.locator("dialog input[type=file]").setInputFiles({ name: "playa.png", mimeType: "image/png", buffer: png });
  await page.getByText("Foto guardada").waitFor();
  await page.getByRole("button", { name: "Cambiar foto" }).waitFor();
  await ver(page, "editar-cuenta", faltas, { completa: false });
  await page.getByRole("button", { name: "Cancelar" }).click();
  await accion(page, "finanzas.crear_cuenta_de_amigos", { area, nombre: "Depa", tu_nombre: "Mariana", amigos: ["Hugo"], motivo: "preparo" });
  await page.goto(`/a/${area}/finanzas/amigos`);
  await page.getByRole("link", { name: /^Fin de semana en la playa/ }).waitFor();
  await page.getByRole("link", { name: /^Depa/ }).waitFor();
  await page.getByText("A mano", { exact: true }).first().waitFor();
  await ver(page, "lista", faltas);

  // --- quitar la cuenta con su dinero y deshacerla
  await page.getByRole("link", { name: /^Fin de semana en la playa/ }).click();
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await page.getByRole("button", { name: "Quitar cuenta" }).click();
  await page.getByRole("button", { name: "Sí, quitar" }).click();
  await page.getByText("Cuenta quitada").waitFor();
  assert.equal((await resumen(page, area)).gasto, "0.00", "quitar la cuenta quita sus movimientos");
  await page.getByRole("button", { name: "Deshacer" }).click();
  await page.getByText("Deshecho").waitFor();
  assert.equal((await resumen(page, area)).gasto, "1600.00");

  assert.deepEqual(faltas, []);
  assert.deepEqual(errores, []);
  await ctx.close();
});
