import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const dialogo = (page: Page, nombre: string | RegExp) => page.getByRole("dialog", { name: nombre });
const panel = (page: Page) => page.getByRole("region", { name: "Lo de hoy en casa" });
// una fecha pasada fija: el quehacer siempre está vencido, sin importar el día en que corra la prueba
const PROXIMA = "2020-01-01";
const CAPTURAS = process.env.CAPTURAS ?? "";

/** Los campos que abren el teclado y miden menos de 16 px, los controles de menos de 44 px y lo que se sale de la pantalla. */
const medidas = (page: Page) =>
  page.evaluate(() => {
    const visibles = (css: string) => [...document.querySelectorAll<HTMLElement>(css)].filter((e) => e.getClientRects().length > 0 && e.closest("[inert]") === null);
    return {
      campos: visibles(".casa-rapida input").map((e) => ({ campo: e.getAttribute("aria-label") ?? e.id, px: parseFloat(getComputedStyle(e).fontSize) })).filter((e) => e.px < 16),
      controles: visibles(".casa-rapida .boton, .casa-rapida input").map((e) => ({ boton: (e.textContent ?? "").trim().slice(0, 30) || e.tagName, alto: Math.round(e.getBoundingClientRect().height) })).filter((e) => e.alto < 44),
      ancho: document.documentElement.scrollWidth,
      ventana: window.innerWidth,
      culpables: [...document.body.querySelectorAll<HTMLElement>(".casa-rapida, .casa-rapida *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${e.className}`),
    };
  });

test("el dueño comparte Casa, la invitada añade al súper y hace un quehacer, él lo ve con su autoría, y el saldo de un gasto compartido es el mismo para los dos", async () => {
  const movil = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const ctxAna = await entorno.contexto();
  const ctxBeto = await entorno.contexto(movil);
  const [ana, beto] = [await ctxAna.newPage(), await ctxBeto.newPage()];
  const usuarioAna = usuarioNuevo("ana");
  const usuarioBeto = usuarioNuevo("beto");

  // Ana tiene su Casa y otra área que Beto nunca debe ver
  await registrarse(ana, usuarioAna);
  await ana.waitForURL("**/");
  const espacio = await espacioPersonal(ana);
  const { area } = await accion<{ area: string }>(ana, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "nuestra casa" });
  const { area: privada } = await accion<{ area: string }>(ana, "nucleo.crear_area", { espacio, nombre: "Finanzas privadas", motivo: "prueba" });
  await registrarse(beto, usuarioBeto);
  await beto.waitForURL("**/");

  // ella comparte Casa con nivel «datos» desde la interfaz; él acepta desde su teléfono
  await ana.goto(`/a/${area}`);
  await panel(ana).getByRole("heading", { name: "Quién vive aquí" }).waitFor();
  await panel(ana).getByText("Por ahora esta es una casa de una persona.").waitFor();
  await panel(ana).getByRole("button", { name: "Invitar a alguien" }).click();
  const d = dialogo(ana, /Compartir/);
  await d.getByLabel("Nombre de usuario").fill(usuarioBeto);
  await d.getByLabel("Qué puede hacer").selectOption("datos");
  await d.getByRole("button", { name: "Invitar", exact: true }).click();
  await ana.locator(".aviso.ver").getByText(`Invitación enviada a @${usuarioBeto}`).waitFor();
  await d.getByRole("button", { name: "Cerrar" }).click();
  await beto.reload();
  await beto.getByRole("link", { name: /Tienes 1 invitación pendiente/ }).click();
  await beto.getByRole("button", { name: "Aceptar" }).click();
  await beto.waitForURL(`**/a/${area}`);
  const personasCasa = await accion<{ personas: { nombre: string; estado: string }[] }>(ana, "casa.resumen_casa", { area, campos: ["personas"] });
  assert.ok(personasCasa.personas.some((p) => p.nombre === usuarioBeto && p.estado === "acceso"));

  // él, en el teléfono: añade al súper con un toque y no ve nada más que Casa
  await panel(beto).waitFor();
  await panel(beto).getByLabel("Añadir al súper").fill("Leche");
  await panel(beto).getByRole("button", { name: "Añadir", exact: true }).click();
  await beto.locator(".aviso.ver").getByText("«Leche» añadido al súper").waitFor();
  await panel(beto).getByRole("checkbox", { name: "Comprado: Leche" }).waitFor();
  const vistas = await accion<{ areas: { area: string }[] }>(beto, "nucleo.listar_areas", {});
  assert.deepEqual(vistas.areas.map((a) => a.area), [area]);
  assert.ok(!vistas.areas.some((a) => a.area === privada));

  // ella lo ve con su nombre (quién lo pidió) y lo marca comprado con un toque
  await ana.goto(`/a/${area}`);
  const fila = panel(ana).getByRole("listitem").filter({ hasText: "Leche" });
  await fila.getByText(usuarioBeto).waitFor();
  await panel(ana).getByRole("checkbox", { name: "Comprado: Leche" }).click();
  await ana.locator(".aviso.ver").getByText("«Leche» comprado").waitFor();
  await panel(ana).getByRole("checkbox", { name: "Comprado: Leche" }).waitFor({ state: "detached" });

  // un quehacer que le toca a Beto: lo hace con un toque y el turno pasa a Ana
  await accion(ana, "casa.definir_quehacer", { area, tarea: "Sacar la basura", cada_dias: 2, rotacion: [usuarioAna, usuarioBeto], responsable: usuarioBeto, proxima: PROXIMA, motivo: "turnos" });
  await beto.reload();
  await panel(beto).getByRole("heading", { name: "Hacer ahora" }).waitFor();
  await panel(beto).getByRole("button", { name: "Hecho: Sacar la basura" }).click();
  await beto.locator(".aviso.ver").getByText(new RegExp(`«Sacar la basura» hecho; sigue ${usuarioAna}`)).waitFor();
  await panel(beto).getByRole("button", { name: "Hecho: Sacar la basura" }).waitFor({ state: "detached" });
  // la autoría queda en el libro del área: la persona y lo que hizo
  const libro = await accion<{ renglones: { autor: { persona: string | null }; motivo: string }[] }>(ana, "nucleo.ver_libro", { area });
  assert.ok(libro.renglones.some((r) => r.autor.persona === usuarioBeto && r.motivo === "desde Casa"), "el libro dice que lo hizo Beto");

  // qué tanto urge: lo que toca ahora lleva su barra y su frase; lo que nunca se hizo lo dice sin inventar días
  await accion(ana, "casa.definir_quehacer", { area, tarea: "Lavar sábanas", cada_dias: 30, rotacion: [usuarioAna, usuarioBeto], responsable: usuarioBeto, proxima: PROXIMA, motivo: "turnos" });
  await beto.reload();
  const barra = panel(beto).getByRole("progressbar", { name: "Qué tanto urge: Lavar sábanas" });
  await barra.waitFor();
  assert.equal(await barra.getAttribute("aria-valuetext"), "Sin hacer aún; toca ya");
  assert.equal(await barra.getAttribute("aria-valuenow"), "100");
  if (CAPTURAS) await beto.screenshot({ path: `${CAPTURAS}/casa-urgencia-390.png` });

  // un gasto compartido: Beto paga 300.00 y se reparte entre los dos; Ana le debe 150.00
  await panel(beto).getByLabel("Gasto compartido").fill("Gas");
  await panel(beto).getByLabel("Monto").fill("300.00");
  await panel(beto).getByRole("button", { name: "Repartir" }).click();
  await beto.locator(".aviso.ver").getByText("Gasto «Gas» repartido").waitFor();
  await panel(beto).getByText(`${usuarioAna} te debe $150.00`).waitFor();
  await ana.reload();
  await panel(ana).getByText(`Le debes $150.00 a ${usuarioBeto}`).waitFor();

  // los dos ven el mismo saldo, por la API y en la gráfica del tablero «Dinero de la casa»
  const saldos = async (p: Page) => (await accion(p, "casa.resumen_casa", { area, campos: ["saldos"] })).saldos.por_moneda.MXN.personas.map((x: any) => [x.nombre, x.saldo]);
  assert.deepEqual(await saldos(ana), await saldos(beto));
  assert.deepEqual(await saldos(ana), [[usuarioBeto, "150.00"], [usuarioAna, "-150.00"]]);
  for (const p of [ana, beto]) {
    await p.getByRole("link", { name: "Dinero de la casa" }).click();
    await p.getByRole("region", { name: "Quién le debe a quién" }).waitFor();
  }
  const grafica = async (p: Page) => (await p.getByRole("region", { name: "Quién le debe a quién" }).innerText()).replace(/\s+/g, " ");
  assert.equal(await grafica(ana), await grafica(beto));
  assert.match(await grafica(ana), /150\.00/);

  // en el teléfono todo cabe, con campos de 16 px y controles de 44 px
  await beto.goto(`/a/${area}`);
  await panel(beto).waitFor();
  const m = await medidas(beto);
  assert.deepEqual(m.campos, [], "campos de menos de 16 px");
  assert.deepEqual(m.controles, [], "controles de menos de 44 px");
  assert.ok(m.ancho <= m.ventana, `más ancho que la pantalla (${m.ancho} > ${m.ventana}) por ${m.culpables.join(", ")}`);
  assert.deepEqual(m.culpables, []);

  // Ana salda con un toque y quedan a mano
  await ana.goto(`/a/${area}`);
  await panel(ana).getByRole("button", { name: "Saldar" }).click();
  await ana.locator(".aviso.ver").getByText("Saldado").waitFor();
  await beto.reload();
  await panel(beto).getByText("a mano").waitFor();
  await Promise.all([ctxAna.close(), ctxBeto.close()]);
});
