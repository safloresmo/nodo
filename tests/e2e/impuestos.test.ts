import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const movil = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

test("en un teléfono, Impuestos sin nada cargado dice qué falta, registra una deducción y no se sale de la pantalla", async () => {
  const contexto = await entorno.contexto(movil);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("imp"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "impuestos.crear_impuestos", { espacio, nombre: "Impuestos", motivo: "mis impuestos" });

  await page.goto(`/a/${area}`);
  const panel = page.getByRole("region", { name: "Estimado de impuestos" });
  await panel.waitFor();
  // sin perfil ni reglas: nada de ceros, solo lo que falta y que es un estimado
  await panel.getByText("Todavía sin estimado").waitFor();
  await panel.getByText(/tu perfil fiscal/).waitFor();
  await panel.getByText(/no asesoría fiscal/).first().waitFor();
  await page.getByText(/Todavía sin estimado/).first().waitFor();

  await panel.getByText("Registrar una deducción").click();
  await panel.getByLabel("Concepto").fill("Consulta de prueba");
  await panel.getByLabel("Monto").fill("1250.00");
  await panel.getByLabel("Fecha").fill("2025-07-01");
  await panel.getByLabel("Comprobante (enlace o folio)").fill("folio-de-mentira");
  await panel.getByRole("button", { name: "Registrar" }).click();
  await page.locator(".aviso.ver").getByText("Deducción registrada").waitFor();
  const registradas = await accion<{ deducciones: { registradas: number } }>(page, "impuestos.resumen_impuestos", { area, ejercicio: 2025, campos: ["deducciones"] });
  assert.equal(registradas.deducciones.registradas, 1);

  const m = await page.evaluate(() => {
    const vis = (sel: string) => [...document.querySelectorAll<HTMLElement>(`.imp-rapido ${sel}`)].filter((e) => e.getClientRects().length > 0);
    return {
      campos: vis("input:not([type=checkbox]), select").map((e) => ({ campo: e.id || e.tagName, px: parseFloat(getComputedStyle(e).fontSize) })).filter((e) => e.px < 16),
      controles: vis(".boton, input:not([type=checkbox]), select").map((e) => ({ alto: Math.round(e.getBoundingClientRect().height), texto: (e.textContent ?? "").trim().slice(0, 20) })).filter((e) => e.alto < 44),
      ancho: document.documentElement.scrollWidth,
      ventana: window.innerWidth,
    };
  });
  assert.deepEqual([m.campos, m.controles], [[], []]);
  assert.ok(m.ancho <= m.ventana, "la página se sale de la pantalla");
  await contexto.close();
});

test("en la web, un usuario nuevo define su perfil fiscal y el aviso desaparece", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("impperfil"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "impuestos.crear_impuestos", { espacio, nombre: "Impuestos", motivo: "mis impuestos" });

  await page.goto(`/a/${area}`);
  const panel = page.getByRole("region", { name: "Estimado de impuestos" });
  await panel.getByText(/tu perfil fiscal/).waitFor();
  await panel.getByRole("button", { name: "Definir mi perfil fiscal" }).click();
  await panel.getByLabel("Sueldos y salarios").check();
  await panel.getByRole("button", { name: "Guardar perfil" }).click();
  await page.locator(".aviso.ver").getByText("Perfil fiscal guardado").waitFor();
  await panel.getByText(/tu perfil fiscal/).waitFor({ state: "detached" });
  const perfil = await accion<{ perfil: { regimenes: string[] } | null }>(page, "impuestos.resumen_impuestos", { area, ejercicio: new Date().getFullYear(), campos: ["perfil"] });
  assert.deepEqual(perfil.perfil?.regimenes, ["Sueldos y salarios"]);

  // con la UMA del año pasado, el panel ofrece capturar la de este
  const anio = new Date().getFullYear();
  await accion(page, "impuestos.fijar_parametros", { area, ejercicio: anio - 1, uma_anual: "1000.00", fundamento: "inventado", motivo: "prueba" });
  await page.reload();
  await panel.getByLabel(`UMA anual de ${anio}`).fill("1,100.00");
  await panel.getByRole("button", { name: "Guardar UMA" }).click();
  await panel.getByLabel(`UMA anual de ${anio}`).waitFor({ state: "detached" });

  // con Finanzas en el mismo espacio, Impuestos es una pestaña suya: se ve sin salir de Finanzas
  const finanzas = await accion<{ area: string }>(page, "finanzas.crear_finanzas", { espacio, motivo: "mis cuentas" });
  await page.goto(`/a/${finanzas.area}/finanzas/proyecciones`);
  await page.getByRole("navigation", { name: "Finanzas" }).getByRole("link", { name: "Impuestos" }).click();
  await page.waitForURL(`**/a/${area}`);
  await page.getByRole("heading", { level: 1, name: "Finanzas" }).waitFor();
  await page.getByRole("navigation", { name: "Tableros" }).getByRole("link", { name: "Finanzas" }).click();
  await page.waitForURL(`**/a/${finanzas.area}/*`);
  await contexto.close();
});
