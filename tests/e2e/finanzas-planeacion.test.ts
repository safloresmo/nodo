import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, delMenu, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

// El libro antiguo de «yo» ya no se importa con una acción: se siembra tal como lo dejó la importación, en la tabla de solo lectura.
async function sembrarHistorial(area: string, libro: { id: string; registro: string | null; cuando: string; autor: string; accion: string; tipo: string; antes: unknown; despues: unknown; motivo: string }[]) {
  const admin = await entorno.base.admin();
  try {
    const espacio = (await admin.query("select workspace_id from areas where id = $1", [area])).rows[0].workspace_id;
    for (const r of libro) await admin.query("insert into imported_ledger (workspace_id, area_id, source, source_id, record_id, at, actor_label, target_type, action, before, after, reason) values ($1, $2, 'yo', $3, $4, $5, $6, $7, $8, $9, $10, $11)", [espacio, area, r.id, r.registro, r.cuando, r.autor, r.tipo, r.accion, r.antes === null ? null : JSON.stringify(r.antes), r.despues === null ? null : JSON.stringify(r.despues), r.motivo]);
  } finally {
    await admin.end();
  }
}

// Deudas, ingresos, inversiones, proyecciones e historial de «yo» en escritorio y en teléfono, con cifras inventadas y a mano.

async function preparar(page: Page) {
  await registrarse(page, usuarioNuevo("plan"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  const cuenta = (datos: object) => accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos, unidad: "centavos", motivo: "cuenta" });
  const nomina = (await cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" })).registro;
  await cuenta({ nombre: "Auto", clase: "prestamo", moneda: "MXN", tasa: 12, pago_minimo: 200000, dia_pago: 10, paga_con: nomina });
  await cuenta({ nombre: "Fondo", clase: "inversion", moneda: "MXN" });
  for (const [c, saldo] of [["Nómina", "30000.00"], ["Auto", "-12000.00"], ["Fondo", "5000.00"]]) await accion(page, "finanzas.saldo_inicial", { area, cuenta: c, saldo, fecha: "2026-11-30", motivo: "arranque" });
  return { area, nomina, colecciones: f.colecciones as Record<string, string> };
}

const saldo = async (page: Page, area: string, nombre: string) => (await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === nombre).saldo;
const sinDesborde = async (page: Page, donde: string) => {
  const ancho = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, ventana: window.innerWidth }));
  assert.ok(ancho.doc <= ancho.ventana, `${donde} se desborda: ${ancho.doc} > ${ancho.ventana}`);
};
const chicos = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("dialog[open] input, dialog[open] select, .boton, .fin-pestanas a")]
      .filter((e) => !["checkbox", "hidden"].includes((e as HTMLInputElement).type) && e.getClientRects().length > 0)
      .map((e) => {
        const r = e.getBoundingClientRect();
        return { quien: (e.id || e.textContent || e.tagName).trim().slice(0, 30), px: parseFloat(getComputedStyle(e).fontSize), alto: r.height, campo: e.matches("input, select") };
      })
      .filter((e) => (e.campo && e.px < 16) || e.alto < 44),
  );

test("en escritorio: deudas con tabla y pago, ingresos con diferencia, inversiones con rendimiento y proyecciones", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 800 } });
  const page = await contexto.newPage();
  const { area } = await preparar(page);
  const aviso = page.locator(".aviso.ver");

  // desde el área se llega a las páginas
  await page.goto(`/a/${area}`);
  await page.locator("nav[aria-label='Tableros']").getByRole("link", { name: "Proyecciones", exact: true }).click();
  await delMenu(page, "Administrar proyecciones", "link");
  await page.getByRole("heading", { name: "Proyecciones" }).waitFor();
  await page.getByRole("link", { name: "Deudas", exact: true }).click();

  // Deudas: 12,000.00 al 12 % con pagos de 2,000.00: 7 pagos y 438.54 de interés; el primero de 120.00 y el último de 438.54
  await page.getByRole("heading", { name: "Deudas", exact: true }).waitFor();
  await page.getByText("Se liquida el").waitFor();
  assert.match(await page.locator(".fin-lista li").first().innerText(), /7 pagos, con \$438\.54 de intereses/);
  await page.getByRole("button", { name: "Ver tabla de pagos" }).click();
  const filas = page.locator(".fin-tabla tbody tr");
  await filas.nth(6).waitFor();
  assert.equal(await filas.count(), 7);
  assert.match(await filas.nth(0).innerText(), /\$120\.00/);
  assert.match(await filas.nth(6).innerText(), /\$438\.54/);
  // «¿y si pagas 4,000 cada mes?»: 4 pagos
  await page.getByLabel("¿Y si pagas esto cada mes?").fill("4000");
  await page.getByRole("button", { name: "Calcular" }).click();
  await page.locator(".fin-tabla tbody tr").nth(3).waitFor();
  assert.equal(await page.locator(".fin-tabla tbody tr").count(), 4);
  // registrar un pago de 2,000.00 baja la deuda a 10,000.00
  await page.getByRole("button", { name: "Registrar un pago" }).click();
  const ficha = page.getByRole("dialog");
  assert.equal(await ficha.getByLabel(/^Monto/).inputValue(), "2000.00");
  await ficha.getByRole("button", { name: "Registrar pago" }).click();
  await aviso.getByText(/Pago registrado/).waitFor();
  await page.getByRole("region", { name: /Debes \$10,000\.00/ }).waitFor();
  assert.equal(await saldo(page, area, "Auto"), "-10000.00");

  // Ingresos: se anota el sueldo, cae 500.00 menos y la diferencia se ve
  await page.goto(`/a/${area}/finanzas/ingresos`);
  await page.getByRole("button", { name: "Nuevo ingreso" }).click();
  await ficha.getByLabel("Lo que esperas que caiga en cada pago (neto)").fill("20000");
  await ficha.getByLabel("Cada cuándo").selectOption("mensual");
  await ficha.getByRole("button", { name: "Guardar" }).click();
  await page.getByRole("button", { name: "Registrar lo que cayó" }).click();
  await ficha.getByLabel(/^Monto que cayó/).fill("19500");
  await ficha.getByRole("button", { name: "Registrar", exact: true }).click();
  await aviso.getByText(/Registrado: Sueldo/).waitFor();
  assert.equal(await saldo(page, area, "Nómina"), "47500.00");
  await page.getByText(/cayeron \$19,500\.00 de \$20,000\.00/).waitFor();
  await aviso.getByRole("button", { name: "Deshacer" }).click();
  await aviso.getByText("Registro deshecho").waitFor();
  assert.equal(await saldo(page, area, "Nómina"), "28000.00");

  // Inversiones: 5,000.00 aportados, se anota un valor de 5,500.00 (+10 %) y se aportan 1,000.00 más
  await page.goto(`/a/${area}/finanzas/inversiones`);
  await page.getByRole("button", { name: "Anotar valor" }).click();
  await ficha.getByLabel(/^Vale hoy/).fill("5500");
  await ficha.getByRole("button", { name: "Guardar" }).click();
  await aviso.getByText(/Valor anotado. Rendimiento \$500\.00 \(10 %\)/).waitFor();
  await page.getByText(/Rendimiento \+\$500\.00 \(10 %\)/).first().waitFor();
  await page.getByRole("button", { name: "Aportar", exact: true }).click();
  await ficha.getByLabel(/^Monto/).fill("1000");
  await ficha.getByRole("button", { name: "Guardar" }).click();
  await aviso.getByText("Aportación registrada").waitFor();
  assert.equal(await saldo(page, area, "Fondo"), "6000.00");
  assert.equal(await saldo(page, area, "Nómina"), "27000.00");

  // Proyecciones: el préstamo sin cuotas apartadas se proyecta con su pago mensual
  await page.goto(`/a/${area}/finanzas/proyecciones`);
  await page.getByRole("heading", { name: "Flujo por mes" }).waitFor();
  await page.getByRole("heading", { name: "Saldo de cada cuenta al cierre del mes" }).waitFor();
  await page.getByText("Lo que cuenta en esta proyección").click();
  await page.getByText("baja la deuda de Auto").first().waitFor();
  await sinDesborde(page, "proyecciones");

  // de «Integraciones» a «Pagos desde el teléfono»: la llave se crea ahí y un aviso de Android cae en «Por confirmar»
  await page.goto("/integraciones/api");
  await page.getByRole("link", { name: "Conectar los pagos del teléfono" }).click();
  await page.getByRole("heading", { name: "Pagos desde el teléfono" }).waitFor();
  await page.getByText("/api/v1/acciones/finanzas.registrar_pago").first().waitFor();
  await page.getByRole("button", { name: "iPhone (Apple Pay)" }).click();
  assert.equal((await page.getByRole("group", { name: "Valor de area" }).textContent())!.trim(), area);
  await page.getByRole("button", { name: "Crear la llave" }).click();
  const llave = (await page.getByRole("group", { name: "Tu llave" }).textContent())!.trim();
  await page.getByRole("button", { name: "Android (Google Pay)" }).click();
  await page.getByText("[notification]").waitFor();
  const r = await page.request.post("/api/v1/acciones/finanzas.registrar_pago", { headers: { authorization: `Bearer ${llave}` }, data: { area, titulo: "Google Wallet", texto: "Compraste $1,200.00 en OXXO Centro con tu tarjeta ••4242", motivo: "Google Pay" } });
  assert.equal(r.status(), 200, await r.text());
  await sinDesborde(page, "pagos del teléfono");
  await page.goto(`/a/${area}`);
  await page.getByText("OXXO Centro").first().waitFor();
});

test("el historial de «yo»: páginas y filtros, y no aparece sin ser quien administra el área", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 800 } });
  const page = await contexto.newPage();
  const { area } = await preparar(page);
  const libro = Array.from({ length: 30 }, (_, i) => ({ id: String(i + 1), registro: null, cuando: `2026-10-${String(i + 1).padStart(2, "0")}T12:00:00Z`, autor: i % 2 ? "atajo" : "yo", accion: i % 2 ? "archivar" : "crear", tipo: "registro", antes: i % 2 ? { monto: 100 } : null, despues: i % 2 ? null : { monto: 200 + i }, motivo: i === 29 ? "estaba repetido" : "movimiento" }));
  await sembrarHistorial(area, libro);

  await page.goto(`/a/${area}/finanzas/historial`);
  await page.getByText("Página 1 de 2 · 30 renglones").waitFor();
  assert.equal(await page.locator(".fin-lista > li").count(), 25);
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByText("Página 2 de 2 · 30 renglones").waitFor();
  assert.equal(await page.locator(".fin-lista > li").count(), 5);
  await page.getByRole("searchbox", { name: "Buscar" }).fill("repetido");
  await page.locator(".fin-filtros").getByRole("button", { name: "Buscar" }).click();
  await page.getByText("Página 1 de 1 · 1 renglones").waitFor();
  await page.getByText("estaba repetido").waitFor();
  await page.getByText("Qué cambió").click();
  await page.getByText("→").first().waitFor();
  await page.getByRole("searchbox", { name: "Buscar" }).fill("");
  await page.getByLabel("Acción").selectOption("crear");
  await page.locator(".fin-filtros").getByRole("button", { name: "Buscar" }).click();
  await page.getByText("Página 1 de 1 · 15 renglones").waitFor();

  // quien no administra el área no ve la pestaña ni la página
  const otra = await (await entorno.contexto({ viewport: { width: 1280, height: 800 } })).newPage();
  await registrarse(otra, usuarioNuevo("ajena"));
  await otra.getByRole("heading", { name: "Inicio" }).waitFor();
  await otra.goto(`/a/${area}/finanzas/historial`);
  await otra.getByText(/no existe, el área no es de Finanzas o no tienes acceso/).waitFor();
});

test("en un teléfono: las páginas no se desbordan, los campos van a 16 px y los controles a 44 px", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  const { area, colecciones } = await preparar(page);
  await sembrarHistorial(area, [{ id: "1", registro: null, cuando: "2026-10-01T12:00:00Z", autor: "yo", accion: "crear", tipo: "registro", antes: null, despues: { concepto: "Un concepto largo para ver cómo se parte en una pantalla angosta" }, motivo: "alta" }]);
  await accion(page, "nucleo.crear_registro", { coleccion: colecciones.ingresos_recurrentes, datos: { nombre: "Sueldo", monto: "20000", moneda: "MXN", frecuencia: "quincenal", siguiente_fecha: "2027-01-15", estado: "activo" }, unidad: "pesos", motivo: "ingreso" });

  for (const pagina of ["proyecciones", "deudas", "ingresos", "inversiones", "historial"]) {
    await page.goto(`/a/${area}/finanzas/${pagina}`);
    await page.getByRole("heading", { name: pagina === "historial" ? "Historial de «yo»" : pagina[0]!.toUpperCase() + pagina.slice(1), level: 1 }).waitFor();
    await page.locator(".fin-pestanas").waitFor();
    await page.waitForLoadState("networkidle");
    await sinDesborde(page, pagina);
    assert.deepEqual(await chicos(page), [], pagina);
  }
  // con el menú de captura abierto
  await page.goto(`/a/${area}/finanzas/proyecciones`);
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Gasto", exact: true }).waitFor();
  await sinDesborde(page, "captura abierta");
  await page.keyboard.press("Escape");
  // con un diálogo abierto
  await page.goto(`/a/${area}/finanzas/deudas`);
  await page.getByRole("button", { name: "Registrar un pago" }).click();
  await page.getByRole("dialog").getByLabel(/^Monto/).waitFor();
  assert.deepEqual(await chicos(page), []);
  await sinDesborde(page, "pago");
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();
  await page.goto(`/a/${area}/finanzas/inversiones`);
  await page.getByRole("button", { name: "Aportar", exact: true }).click();
  await page.getByRole("dialog").getByLabel(/^Monto/).waitFor();
  assert.deepEqual(await chicos(page), []);
  await sinDesborde(page, "aportar");
  await page.goto("/integraciones/api");
  await page.getByRole("link", { name: "Conectar los pagos del teléfono" }).waitFor();
  await sinDesborde(page, "integraciones");
  await page.goto(`/a/${area}/finanzas/telefono`);
  await page.getByRole("button", { name: "Crear la llave" }).waitFor();
  assert.deepEqual(await chicos(page), []);
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/telefono-pagos.png`, fullPage: true });
  await sinDesborde(page, "pagos del teléfono");
});

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";

test("en Yo está «Agregar atajo» solo en un iPhone, «Conectar Google Pay» en Android y nada en una computadora; en su dirección real ofrece el atajo listo", async () => {
  const u = usuarioNuevo("telefono");
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, userAgent: IPHONE });
  const page = await contexto.newPage();
  await registrarse(page, u);
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { espacios } = await accion<{ espacios: { espacio: string }[] }>(page, "nucleo.listar_espacios", {});
  const { area } = await accion<{ area: string }>(page, "finanzas.crear_finanzas", { espacio: espacios[0]!.espacio, motivo: "prueba" });
  const columna = (p: Page) => p.locator(".dos-columnas > .columna").nth(1).locator("h2");
  await page.goto("/yo");
  const agregar = page.getByRole("link", { name: "Agregar atajo" });
  await agregar.waitFor();
  assert.deepEqual((await columna(page).allTextContents()).slice(0, 5), ["Atajo de Apple Pay", "Documentos", "Personas", "Recuerdos", "Conectar"], "antes de los avisos");
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/telefono-yo.png`, fullPage: true });

  const estado = await contexto.storageState();
  for (const [userAgent, primero] of [[ANDROID, "Pagos con Google Pay"], [undefined, "Documentos"]] as const) {
    const otro = await entorno.contexto({ viewport: { width: 390, height: 844 }, storageState: estado, ...(userAgent ? { userAgent } : {}) });
    const p = await otro.newPage();
    await p.goto("/yo");
    await p.getByRole("link", { name: /^Integraciones/ }).waitFor();
    assert.equal(await columna(p).first().textContent(), primero);
    assert.equal(await p.getByRole("link", { name: "Agregar atajo" }).count(), 0);
    await otro.close();
  }

  await agregar.click();
  await page.waitForURL(`**/a/${area}/finanzas/telefono`);
  // en otra instalación no hay atajo listo: los pasos a mano van a la vista, y en un iPhone no se pregunta qué teléfono es
  await page.getByRole("heading", { name: "2. La automatización en Atajos" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Agregar el atajo" }).count(), 0);
  assert.equal(await page.getByRole("group", { name: "Tu teléfono" }).count(), 0);

  // la dirección publicada, servida por esta misma prueba: nada sale a la red
  const real = "https://nodo.safloresmo.com";
  const local = new URL(page.url()).origin;
  const galletas = (await contexto.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  await contexto.route(`${real}/**`, async (ruta) => {
    const pedido = ruta.request();
    // el canal de cambios en vivo no termina nunca: este intermediario lo corta, la página sigue sin él
    if (pedido.url().includes("/api/v1/cambios")) return ruta.abort();
    // al cerrar la prueba puede quedar una petición en camino: su error no debe quedar suelto
    try {
      const r = await contexto.request.fetch(pedido.url().replace(real, local), { method: pedido.method(), headers: { ...pedido.headers(), cookie: galletas, origin: local }, data: pedido.postDataBuffer() ?? undefined });
      await ruta.fulfill({ response: r });
    } catch {
      await ruta.abort().catch(() => {});
    }
  });
  await page.goto(`${real}/a/${area}/finanzas/telefono`);
  const atajo = page.getByRole("link", { name: "Agregar el atajo" });
  await atajo.waitFor();
  assert.match((await atajo.getAttribute("href"))!, /^https:\/\/www\.icloud\.com\/shortcuts\/[0-9a-f]{32}$/);
  assert.equal((await page.getByRole("group", { name: "Tu área" }).textContent())!.trim(), area);
  assert.equal(await page.getByText("Obtener contenido de URL").isVisible(), false, "lo manual queda plegado");
  // el video no se descarga hasta tocarlo, y responde por partes (Safari lo exige)
  assert.equal(await page.locator("video").count(), 0);
  await page.getByRole("button", { name: /^Ver cómo se hace/ }).click();
  await page.locator("video").waitFor();
  const parte = await page.request.get(`${local}/ayuda/atajo-iphone.mp4`, { headers: { range: "bytes=0-99" } });
  assert.deepEqual([parte.status(), parte.headers()["content-type"], (await parte.body()).length], [206, "video/mp4", 100]);
  assert.doesNotMatch(await (await page.request.get(`${local}/sw.js`)).text(), /\/ayuda\//, "no va en lo que se guarda sin conexión");
  assert.deepEqual(await chicos(page), []);
  await sinDesborde(page, "atajo listo");
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/telefono-atajo.png`, fullPage: true });
  await page.getByText("Hacerlo a mano").click();
  await page.getByText("Obtener contenido de URL").waitFor();
  await contexto.close();
});
