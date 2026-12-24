import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { sembrarTodo } from "./datos-ricos.ts";
import { fotoDePrueba } from "./fotos-de-prueba.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("en un teléfono: añadir con texto libre, tachar, deshacer, pasar la despensa, vaciar y registrar el gasto", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("compras"));
  await page.waitForURL("**/");
  const s = await sembrarTodo(page);
  await accion(page, "casa.convertir_area", { area: s.areas.casa, motivo: "prueba" });
  await page.goto(`${entorno.url}/a/${s.areas.casa}`);

  const lista = page.locator(".casa-super");
  const aviso = page.locator(".aviso.ver");
  await lista.getByRole("checkbox", { name: "Comprado: Leche" }).waitFor();
  // lo ya comprado baja plegado
  assert.equal(await lista.locator("details").evaluate((d) => (d as HTMLDetailsElement).open), false);

  // texto libre: dos cosas en una sola escritura
  await lista.getByLabel("Añadir al súper").fill("2 mandarinas, galletas");
  await lista.getByRole("button", { name: "Añadir", exact: true }).click();
  await aviso.getByText("2 cosas añadidas").waitFor();
  await lista.getByRole("checkbox", { name: "Comprado: mandarinas" }).waitFor();
  await lista.getByRole("checkbox", { name: "Comprado: galletas" }).waitFor();

  // un toque tacha, y deshacer lo regresa
  const galletas = lista.getByRole("checkbox", { name: "Comprado: galletas" });
  await galletas.click();
  await aviso.getByText("«galletas» comprado").waitFor();
  await aviso.getByRole("button", { name: "Deshacer" }).click();
  await lista.locator('[aria-label="Comprado: galletas"][aria-checked="false"]').waitFor();

  // lo que falta en la despensa pasa al súper con un toque
  await page.getByRole("button", { name: "Pasar al súper" }).click();
  await page.locator(".aviso.ver").getByText(/pas(ó|aron) al súper|Ya estaba/).waitFor();

  // cada control se toca con el dedo
  const chicos = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".casa-super .boton, .casa-super .super-marca, .casa-super summary")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => (e.textContent ?? "").trim()));
  assert.deepEqual(chicos, []);
  const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(ancho[0]! <= ancho[1]!, "sin desborde horizontal");

  // marcar dos, vaciar los comprados y deshacer
  // cada marca se espera hasta su aviso: si no, el aviso tardío de una pisa el de «quitados» y vaciar corre antes de que ambas estén guardadas
  await galletas.click();
  await aviso.getByText("«galletas» comprado").waitFor();
  await lista.getByRole("checkbox", { name: "Comprado: mandarinas" }).click();
  await aviso.getByText("«mandarinas» comprado").waitFor();
  await lista.locator("details summary").click();
  await lista.getByRole("checkbox", { name: "Devolver: galletas" }).waitFor();
  await lista.getByRole("button", { name: "Vaciar comprados" }).click();
  await aviso.getByText(/comprados quitados/).waitFor();
  await lista.locator("details").waitFor({ state: "detached" });
  await aviso.getByRole("button", { name: "Deshacer" }).click();
  await lista.locator("details").waitFor();
  await lista.locator("details summary").click();

  // registrar el gasto: queda en los pagos de la casa y en Finanzas, conectados
  await lista.getByRole("button", { name: "Registrar el gasto" }).click();
  await lista.getByLabel("Cuánto fue").fill("300.00");
  await lista.getByRole("checkbox", { name: /También en Finanzas/ }).waitFor();
  await lista.getByRole("button", { name: "Cambiar la cuenta de Finanzas" }).click();
  await lista.getByRole("combobox", { name: /^Cuenta/ }).selectOption({ label: "Efectivo" });
  await lista.getByRole("button", { name: "Anotar y vaciar" }).click();
  await page.locator(".aviso.ver").getByText("Compra anotada. También en Finanzas, con Efectivo").waitFor();
  await lista.locator("details").waitFor({ state: "detached" });
  const { registros } = await accion<{ registros: { datos: { concepto?: string; importe?: number } }[] }>(page, "nucleo.leer_registros", { coleccion: (await accion<{ colecciones: { clave: string; coleccion: string }[] }>(page, "nucleo.listar_colecciones", { area: s.areas.finanzas })).colecciones.find((c) => c.clave === "movimientos")!.coleccion, campos: ["concepto", "importe"] });
  assert.ok(registros.some((r) => r.datos.concepto === "Súper" && r.datos.importe === -30000), "el gasto quedó en Finanzas");
  await contexto.close();
});

const CAPTURAS = process.env.CAPTURAS ?? "";
for (const esquema of ["light", "dark"] as const) {
  test(`en un teléfono (${esquema}): precio, total, lugar con un toque, despensa que suma y se ajusta con − y +`, async () => {
    const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`precios${esquema}`));
    await page.waitForURL("**/");
    const s = await sembrarTodo(page);
    await accion(page, "casa.convertir_area", { area: s.areas.casa, motivo: "prueba" });
    await page.goto(`${entorno.url}/a/${s.areas.casa}`);
    const lista = page.locator(".casa-super");
    const aviso = page.locator(".aviso.ver");
    await lista.getByRole("checkbox", { name: "Comprado: Leche" }).waitFor();
    // sin precios todavía: no hay total
    assert.equal(await lista.locator(".super-total").count(), 0);

    // precio de dos renglones: el total y lo que falta
    await lista.getByRole("button", { name: "Poner precio a Leche" }).click();
    await lista.getByLabel(/Precio de «Leche»/).fill("48.50");
    await lista.getByRole("button", { name: "Guardar" }).click();
    await lista.getByText("Total estimado $48.50").waitFor();
    await lista.getByRole("button", { name: "Poner precio a Pan" }).click();
    await lista.getByLabel(/Precio de «Pan»/).fill("30");
    await lista.getByRole("button", { name: "Guardar" }).click();
    await lista.getByText("Total estimado $78.50").waitFor();
    await lista.getByText(/sin contar \d+ sin precio/).waitFor();

    // los botones de precio y de lugar miden lo mismo en todos los renglones: quedan alineados
    const anchos = await lista.locator(".super-extra").evaluateAll((e) => [...new Set(e.map((x) => Math.round(x.getBoundingClientRect().width)))]);
    assert.equal(anchos.length, 1, `precio y lugar con anchos distintos: ${anchos}`);
    // el lugar cambia con un toque: Pan estaba en Mercado y pasa a Tianguis
    await lista.getByRole("button", { name: /^Lugar de Pan: Mercado/ }).click();
    await lista.getByRole("button", { name: /^Lugar de Pan: Tianguis/ }).waitFor();

    // lo comprado suma a la despensa (Arroz: 2) y deshacer lo resta
    await lista.getByLabel("Añadir al súper").fill("3 arroz");
    await lista.getByRole("button", { name: "Añadir", exact: true }).click();
    await lista.getByRole("checkbox", { name: "Comprado: arroz" }).click();
    await aviso.getByText("«arroz» comprado · en la despensa hay 5").waitFor();
    const despensa = page.locator(".casa-despensa");
    await despensa.locator("summary").click();
    await despensa.getByText("quedan 5").waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/super-${esquema}.png`, fullPage: true });
    await aviso.getByRole("button", { name: "Deshacer" }).click();
    await despensa.getByText("quedan 2", { exact: true }).first().waitFor();

    // − y + ajustan lo que queda, con zonas de 44 px
    await despensa.getByRole("button", { name: "Sumar uno a Arroz" }).click();
    await despensa.getByText("quedan 3").first().waitFor();
    await despensa.getByRole("button", { name: "Quitar uno de Arroz" }).click();
    await despensa.getByText("quedan 2", { exact: true }).first().waitFor();
    const chicos = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".casa-super .boton, .casa-super .super-marca, .casa-despensa .boton, .casa-despensa summary")].filter((e) => e.offsetParent && (e.getBoundingClientRect().height < 44 || e.getBoundingClientRect().width < 44)).map((e) => (e.textContent ?? "").trim() || e.getAttribute("aria-label")));
    assert.deepEqual(chicos, []);
    const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(ancho[0]! <= ancho[1]!, "sin desborde horizontal");

    // al registrar el gasto, el monto viene de lo comprado con precio
    // aunque la hoja se abra antes de que llegue el total, el monto se llena solo
    await page.route("**/acciones/casa.resumen_casa", async (ruta) => {
      await new Promise((listo) => setTimeout(listo, 1500));
      await ruta.continue();
    });
    await lista.getByRole("checkbox", { name: "Comprado: Leche" }).click();
    await lista.locator("details summary").first().click();
    await lista.getByRole("button", { name: "Registrar el gasto" }).click();
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLInputElement>(".casa-confirmar input")].some((i) => i.value === "48.50"));
    if (CAPTURAS) await lista.locator(".casa-confirmar").screenshot({ path: `${CAPTURAS}/gasto-${esquema}.png` });
    await contexto.close();
  });
}

for (const esquema of ["light", "dark"] as const) {
  test(`en un teléfono (${esquema}): la foto aparece sola al añadir, se puede quitar y la lista no espera por ella`, async () => {
    const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`fotos${esquema}`));
    await page.waitForURL("**/");
    const s = await sembrarTodo(page);
    await accion(page, "casa.convertir_area", { area: s.areas.casa, motivo: "prueba" });
    await page.goto(`${entorno.url}/a/${s.areas.casa}`);
    const lista = page.locator(".casa-super");
    await lista.getByRole("checkbox", { name: "Comprado: Leche" }).waitFor();

    // la fila queda en la lista de inmediato; la foto llega después, sin que nada la espere
    await lista.getByLabel("Añadir al súper").fill("cebolla");
    await lista.getByRole("button", { name: "Añadir", exact: true }).click();
    await lista.getByRole("checkbox", { name: "Comprado: cebolla" }).waitFor();
    // la búsqueda deja la dirección en el campo y el trabajo de siempre pide bajarla; aquí no hay red: se da por bajada
    const admin = await entorno.base.admin();
    try {
      const png = fotoDePrueba([196, 61, 52], [244, 150, 90]);
      const huella = createHash("sha256").update(png).digest("hex");
      await admin.query("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 320, 240, $2, $3) on conflict do nothing", [huella, png.length, png]);
      for (let i = 0; i < 40; i++) {
        const { rowCount } = await admin.query("update imagenes_de_registro set estado = 'lista', huella = $1 where estado = 'pendiente' and url like 'https://www.themealdb.com/%'", [huella]);
        if (rowCount) break;
        await page.waitForTimeout(500);
      }
    } finally {
      await admin.end();
    }
    const foto = lista.getByRole("button", { name: "Foto de cebolla: ver opciones" });
    await foto.waitFor({ timeout: 25_000 });
    // zona táctil de 44 px, sin hueco raro en las filas que no tienen foto
    const caja = (await foto.boundingBox())!;
    assert.ok(caja.width >= 44 && caja.height >= 44);
    const x = async (nombre: string) => (await lista.getByRole("checkbox", { name: nombre }).boundingBox())!.x;
    assert.ok(Math.abs((await x("Comprado: cebolla")) - (await x("Comprado: Pan"))) < 60, "el texto no se corre de más");
    await lista.getByText(/Fotos: TheMealDB/).waitFor();
    await page.waitForTimeout(1000);
    if (CAPTURAS) await lista.screenshot({ path: `${CAPTURAS}/fotos-${esquema}.png` });

    // tocar la foto ofrece quitarla; no se vuelve a buscar
    await foto.click();
    await lista.getByRole("button", { name: "Quitar foto" }).click();
    await foto.waitFor({ state: "detached" });
    const chicos = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".casa-super .boton, .casa-super .super-foto, .casa-super .super-marca")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => (e.textContent ?? "").trim()));
    assert.deepEqual(chicos, []);
    const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(ancho[0]! <= ancho[1]!, "sin desborde horizontal");
    await contexto.close();
  });
}
