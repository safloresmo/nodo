import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS ?? "";
const movil = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const panel = (page: Page) => page.getByRole("region", { name: "Lo de hoy en casa" });
const en = (dias: number) => new Date(Date.now() + dias * 86_400_000).toLocaleDateString("sv");

/** Controles de menos de 44 px de alto y lo que se sale de la pantalla, dentro del panel. */
const medidas = (page: Page) =>
  page.evaluate(() => ({
    chicos: [...document.querySelectorAll<HTMLElement>(".casa-rapida .boton, .casa-rapida .super-marca, .casa-rapida summary")].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 43.5).map((e) => (e.textContent ?? "").trim().slice(0, 30)),
    ancho: [document.documentElement.scrollWidth, window.innerWidth],
  }));

for (const esquema of ["light", "dark"] as const) {
  test(`en un teléfono (${esquema}): armar la casa, programar y pagar un recibo, ver el siguiente, mantenimiento y garantías, con el panel en orden`, async () => {
    const contexto = await entorno.contexto({ ...movil, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`cuidados${esquema}`));
    await page.waitForURL("**/");
    const espacio = await espacioPersonal(page);
    const { area } = await accion<{ area: string }>(page, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "prueba" });
    await page.goto(`/a/${area}`);
    const aviso = page.locator(".aviso.ver");

    // 1. armar la casa: nada viene marcado y nada se crea hasta confirmar
    const armar = page.locator(".casa-armar");
    await armar.getByRole("heading", { name: "Arma tu casa en un minuto" }).waitFor();
    await armar.getByRole("button", { name: "Elegir quehaceres" }).click();
    assert.equal(await armar.locator('[role="checkbox"][aria-checked="true"]').count(), 0);
    await armar.getByRole("button", { name: "Marca alguno" }).isDisabled();
    await armar.getByRole("checkbox", { name: "Lavar los trastes" }).click();
    await armar.getByRole("checkbox", { name: "Sacar la basura" }).click();
    await armar.getByRole("button", { name: "Crear 2" }).click();
    await aviso.getByText("2 quehaceres creados").waitFor();
    await armar.getByRole("button", { name: "Elegir básicos de la despensa" }).click();
    await armar.getByRole("checkbox", { name: "Arroz" }).click();
    await armar.getByRole("button", { name: "Crear 1" }).click();
    await armar.waitFor({ state: "detached" });
    await panel(page).getByRole("heading", { name: "Hacer ahora" }).waitFor();
    await panel(page).getByText("Lavar los trastes").first().waitFor();

    // 2. pagos: programar la luz, pagarla, ver el siguiente y comparar con el recibo anterior
    const pagos = page.locator(".casa-pagos");
    await pagos.getByRole("button", { name: "Añadir un pago" }).click();
    await pagos.getByRole("button", { name: "Luz", exact: true }).click();
    await pagos.getByLabel("Próxima fecha de pago").fill(en(3));
    await pagos.getByLabel("Cada cuánto").selectOption("2");
    await pagos.getByLabel("Cuánto suele ser (opcional)").fill("450");
    await pagos.getByRole("button", { name: "Añadir", exact: true }).click();
    await pagos.getByText("en 3 días").waitFor();
    await pagos.getByText("1 por pagar").waitFor();
    // «Pagado» va a la derecha del texto, en la misma fila, y es primario porque vence en menos de 7 días
    const boton = pagos.getByRole("button", { name: "Pagado: Luz" });
    const cajaBoton = (await boton.boundingBox())!;
    const cajaTexto = (await pagos.locator(".pago-fila .casa-texto").first().boundingBox())!;
    assert.ok(cajaBoton.x > cajaTexto.x + cajaTexto.width * 0.4 && cajaBoton.y < cajaTexto.y + cajaTexto.height, "el botón va a la derecha, en la fila");
    assert.match((await boton.getAttribute("class")) ?? "", /\bpri\b/);
    // una pantalla vieja de la misma persona, abierta antes de pagar
    const vieja = await contexto.newPage();
    // sin el canal de cambios en vivo: si no, la pantalla se pone al día sola y deja de ser «vieja»
    await vieja.route("**/api/v1/cambios", (r) => r.abort());
    await vieja.goto(`/a/${area}`);
    await vieja.getByRole("button", { name: "Pagado: Luz" }).waitFor();

    await boton.click();
    assert.equal(await pagos.getByLabel("Cuánto fue de Luz").inputValue(), "450.00");
    await pagos.getByLabel("Cuánto fue de Luz").fill("999.99");
    await pagos.getByRole("button", { name: "Guardar pago" }).click();
    await aviso.getByText(/«Luz» pagado\. Sigue el/).waitFor();
    // un monto mal escrito se deshace desde el aviso: vuelve la fecha y se quita la oferta de repartir
    await aviso.getByRole("button", { name: "Deshacer" }).click();
    await aviso.getByText("«Luz» vuelve a como estaba").waitFor();
    await pagos.getByText("en 3 días").waitFor();
    await pagos.getByText("1 por pagar").waitFor();
    await pagos.getByRole("button", { name: "Pagado: Luz" }).click();
    await pagos.getByLabel("Cuánto fue de Luz").fill("480.00");
    await pagos.getByRole("button", { name: "Guardar pago" }).click();
    await aviso.getByText(/«Luz» pagado\. Sigue el/).waitFor();
    // lo siguiente queda en dos meses: ya no hay nada por pagar pronto
    await pagos.getByText("al día").waitFor();
    // la pantalla vieja intenta pagar lo mismo: no escribe nada y lo dice
    await vieja.getByRole("button", { name: "Pagado: Luz" }).click();
    await vieja.getByLabel("Cuánto fue de Luz").fill("700");
    await vieja.getByRole("button", { name: "Guardar pago" }).click();
    await vieja.locator(".aviso.ver").getByText("«Luz»: ya estaba registrado").waitFor();
    await vieja.close();
    // el siguiente ya está programado, en unos dos meses, y lo normal pasa a ser lo que se pagó
    await pagos.getByText(/en 2 meses/).waitFor();
    await pagos.getByText(/suele ser \$480\.00/).waitFor();
    await pagos.getByRole("button", { name: "Pagado: Luz" }).click();
    await pagos.getByLabel("Cuánto fue de Luz").fill("600.00");
    await pagos.getByRole("button", { name: "Guardar pago" }).click();
    await aviso.getByText(/«Luz» pagado: \$120\.00 más que el pasado/).waitFor();
    await pagos.getByText(/El último fue \$600\.00, \$120\.00 más que el pasado/).waitFor();

    // 3 y 4. mantenimiento sugerido y una garantía con su fecha calculada
    const mant = page.locator(".casa-mantenimiento");
    await mant.getByRole("button", { name: "Elegir mantenimientos" }).click();
    await mant.getByRole("checkbox", { name: "Limpiar el tinaco" }).click();
    await mant.getByRole("button", { name: "Programar 1" }).click();
    await mant.getByText("Limpiar el tinaco").first().waitFor();
    await mant.getByRole("button", { name: "Hecho: Limpiar el tinaco" }).click();
    await aviso.getByText(/«Limpiar el tinaco» hecho\. Toca otra vez el/).waitFor();
    const gar = page.locator(".casa-garantias");
    await gar.getByRole("button", { name: "Añadir un aparato" }).click();
    await gar.getByLabel("Qué es").fill("Lavadora");
    await gar.getByLabel("Meses de garantía").selectOption("24");
    await gar.getByText(/La garantía vence el/).waitFor();
    await gar.getByRole("button", { name: "Añadir", exact: true }).click();
    await gar.getByText(/vence en 2 años/).waitFor();

    // con los montos ocultos no queda ningún «$» legible en los pagos
    await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
    const texto = await pagos.innerText();
    assert.doesNotMatch(texto, /\$|480|600/, "sin cifras de dinero a la vista");
    await page.getByRole("button", { name: "Mostrar datos sensibles" }).click();
    await pagos.getByText(/suele ser \$600\.00/).waitFor();
    // singular en los encabezados y el tablero de abajo ya no repite el panel
    await mant.getByText("1 programado", { exact: true }).waitFor();
    await gar.getByText("1 anotada", { exact: true }).waitFor();
    for (const repetido of ["Hoy te toca", "Lista del súper", "Por vencer", "Lo tuyo hoy", "Falta en la despensa"]) assert.equal(await page.getByRole("heading", { name: repetido }).count(), 0, repetido);

    // 5. el orden: lo de hoy, las fichas (pagos, despensa, mantenimiento, garantías), el súper y al final quién vive aquí
    const y = async (titulo: RegExp) => (await panel(page).getByRole("heading", { name: titulo }).first().boundingBox())!.y;
    const ys = [await y(/Hacer ahora/), await y(/Pagos de la casa/), await y(/^Despensa/), await y(/^Mantenimiento/), await y(/Garantías y aparatos/), await y(/^Súper/), await y(/Quién vive aquí/)];
    assert.deepEqual([...ys].sort((a, b) => a - b), ys, "el panel va en el orden de uso");

    const m = await medidas(page);
    assert.deepEqual(m.chicos, []);
    assert.ok(m.ancho[0]! <= m.ancho[1]!, "sin desborde horizontal");
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/cuidados-${esquema}.png`, fullPage: true });
    await contexto.close();
  });
}

test("con dos personas: la invitada no arma la casa pero paga y reparte un recibo, y el saldo queda igual para las dos", async () => {
  const ctxAna = await entorno.contexto(movil);
  const ctxBeto = await entorno.contexto(movil);
  const [ana, beto] = [await ctxAna.newPage(), await ctxBeto.newPage()];
  const usuarioBeto = usuarioNuevo("beto");
  await registrarse(ana, usuarioNuevo("ana"));
  await ana.waitForURL("**/");
  const espacio = await espacioPersonal(ana);
  const { area } = await accion<{ area: string }>(ana, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "nuestra casa" });
  await registrarse(beto, usuarioBeto);
  await beto.waitForURL("**/");
  await accion(ana, "casa.registrar_vencimiento", { area, concepto: "Internet", fecha: en(2), cada_meses: 1, pago: true, costo: "400", tipo: "Servicio", motivo: "el internet" });

  // ana comparte con nivel «datos»; beto acepta
  await ana.goto(`/a/${area}`);
  await panel(ana).getByRole("button", { name: "Invitar a alguien" }).click();
  const d = ana.getByRole("dialog", { name: /Compartir/ });
  await d.getByLabel("Nombre de usuario").fill(usuarioBeto);
  await d.getByLabel("Qué puede hacer").selectOption("datos");
  await d.getByRole("button", { name: "Invitar", exact: true }).click();
  await ana.locator(".aviso.ver").getByText(`Invitación enviada a @${usuarioBeto}`).waitFor();
  await beto.reload();
  await beto.getByRole("link", { name: /Tienes 1 invitación pendiente/ }).click();
  await beto.getByRole("button", { name: "Aceptar" }).click();
  await beto.waitForURL(`**/a/${area}`);

  // ella ve la tarjeta de armar; él no (armar es de quien define), pero ve el pago y lo marca
  await ana.reload();
  await ana.locator(".casa-armar").waitFor();
  await panel(beto).getByRole("heading", { name: /Pagos de la casa/ }).waitFor();
  assert.equal(await beto.locator(".casa-armar").count(), 0);
  await beto.getByRole("button", { name: "Pagado: Internet" }).click();
  await beto.getByLabel("Cuánto fue de Internet").fill("300");
  await beto.getByRole("button", { name: "Guardar pago" }).click();
  await beto.locator(".aviso.ver").getByText(/«Internet» pagado/).waitFor();

  // ofrece repartirlo como gasto compartido (no se registra en Finanzas): lo paga él y a ella le toca la mitad
  const region = beto.getByRole("region", { name: "Repartir el pago" });
  await region.getByRole("button", { name: "Repartir", exact: true }).click();
  await beto.locator(".aviso.ver").getByText("«Internet» repartido entre quienes viven aquí").waitFor();
  const saldos = await accion<{ saldos: { mios: { saldo: string }[] } }>(ana, "casa.resumen_casa", { area, campos: ["saldos"] });
  assert.equal(saldos.saldos.mios[0]!.saldo, "-150.00");
  const medidasBeto = await medidas(beto);
  assert.deepEqual(medidasBeto.chicos, []);
  await ctxAna.close();
  await ctxBeto.close();
});
