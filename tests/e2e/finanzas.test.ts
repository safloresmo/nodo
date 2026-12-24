import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());

const camposChicos = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("dialog[open] input, dialog[open] select")]
      .filter((e) => !["checkbox", "hidden"].includes((e as HTMLInputElement).type) && e.getClientRects().length > 0)
      .map((e) => ({ campo: e.id || e.tagName, px: parseFloat(getComputedStyle(e).fontSize) }))
      .filter((e) => e.px < 16),
  );

test("en un teléfono: un gasto desde el ＋, un cargo fijo desde «Lo que vence» y deshacer una operación", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("fina"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();

  // el área y sus cuentas se preparan por las acciones, con la misma sesión
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  const cuenta = (datos: object) => accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos, motivo: "cuenta" });
  const nomina = (await cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" })).registro;
  await cuenta({ nombre: "Efectivo", clase: "efectivo", moneda: "MXN" });
  await cuenta({ nombre: "Tarjeta", clase: "credito", moneda: "MXN" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.categorias, datos: { nombre: "Comida", tipo: "gasto" }, motivo: "categoría" });
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Nómina", saldo: "10000.00", motivo: "arranque" });
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Efectivo", saldo: "500.00", motivo: "arranque" });
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Tarjeta", saldo: "-2000.00", motivo: "arranque" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.recurrentes, datos: { nombre: "Luz", monto: "600.00", moneda: "MXN", frecuencia: "mensual", siguiente_fecha: hoy, cuenta: nomina, estado: "activo" }, unidad: "pesos", motivo: "cargo fijo" });
  const saldo = async (nombre: string) => (await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === nombre).saldo;

  // «Hoy» en el inicio muestra lo que vence
  await page.goto("/");
  await page.getByRole("heading", { name: "Hoy" }).waitFor();
  await page.getByText("Luz").first().waitFor();

  // el ＋ abre «Gasto»: monto y concepto bastan
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Gasto", exact: true }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByLabel(/^Monto/).waitFor();
  assert.deepEqual(await camposChicos(page), []);
  await ficha.getByLabel(/^Monto/).fill("120.00");
  await ficha.getByLabel("¿En qué fue?").fill("Tacos");
  await ficha.getByLabel("Cuenta").selectOption({ label: "Efectivo" });
  await ficha.getByRole("button", { name: "Registrar" }).click();
  const aviso = page.locator(".aviso.ver");
  await aviso.getByText(/Gasto registrado. Saldo de Efectivo: \$380\.00/).waitFor();
  assert.equal(await saldo("Efectivo"), "380.00");
  // deshacer el gasto devuelve el saldo y queda en el libro
  await aviso.getByRole("button", { name: "Deshacer" }).click();
  await aviso.getByText("Gasto deshecho").waitFor();
  assert.equal(await saldo("Efectivo"), "500.00");

  // un gasto grande pide confirmación
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Gasto", exact: true }).click();
  await ficha.getByLabel(/^Monto/).fill("6000");
  await ficha.getByLabel("¿En qué fue?").fill("Anticipo");
  await ficha.getByLabel("Cuenta").selectOption({ label: "Nómina" });
  await ficha.getByRole("button", { name: "Registrar" }).click();
  await page.getByRole("dialog", { name: "Confirma este movimiento" }).getByRole("button", { name: "Sí, registrar" }).click();
  await aviso.getByText(/Saldo de Nómina: \$4,000\.00/).waitFor();
  await aviso.getByRole("button", { name: "Deshacer" }).click();
  await aviso.getByText("Gasto deshecho").waitFor();

  // «Lo que vence»: el cargo fijo se registra con su botón y se deshace
  await page.goto(`/a/${area}/vence`);
  await page.getByRole("heading", { name: "Lo que vence" }).waitFor();
  const luz = page.getByRole("listitem").filter({ hasText: "Luz" });
  await luz.getByRole("button", { name: "Registrar" }).click();
  await aviso.getByText("Registrado: Luz").waitFor();
  assert.equal(await saldo("Nómina"), "9400.00");
  await aviso.getByRole("button", { name: "Deshacer" }).click();
  await aviso.getByText("Registro deshecho").waitFor();
  assert.equal(await saldo("Nómina"), "10000.00");

  // sin desplazamiento lateral en el teléfono
  const ancho = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, ventana: window.innerWidth }));
  assert.ok(ancho.doc <= ancho.ventana, `se desborda: ${ancho.doc} > ${ancho.ventana}`);

  // el tablero de Finanzas pinta lo calculado: el patrimonio (lo que tienes menos lo que debes), su desglose y las cuentas
  await page.goto(`/a/${area}`);
  await page.getByRole("region", { name: "Cuentas" }).getByText("Efectivo").waitFor();
  const patrimonio = page.getByRole("region", { name: "Patrimonio neto" });
  await patrimonio.getByText("$8,500.00").first().waitFor();
  await patrimonio.getByText(/Tienes \$10,500\.00.* y debes \$2,000\.00/).waitFor();
  const desglose = page.locator(".pat-listas");
  await desglose.getByText("$10,500.00").first().waitFor();
  await desglose.getByText("$2,000.00").first().waitFor();
});

test("en escritorio: acomodar un aviso del teléfono desde su hoja y deshacer su operación", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 800 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("fina"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Azul", clase: "credito", moneda: "MXN", terminaciones: ["4242"] }, motivo: "cuenta" });
  await accion(page, "finanzas.registrar_pago", { area, comercio: "OXXO", monto: "45.00", terminacion: "4242", motivo: "aviso del teléfono" });
  const saldo = async () => (await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] })).cuentas[0].saldo;

  await page.goto(`/a/${area}`);
  // la hoja principal llena el alto de su fila: no deja un hueco bajo ella junto a una vecina más alta
  await page.locator(".rejilla > .hoja.foco").waitFor();
  const hueco = await page.evaluate(() => {
    const foco = document.querySelector(".rejilla > .hoja.foco")!.getBoundingClientRect();
    const fila = [...document.querySelectorAll(".rejilla > *")].map((e) => e.getBoundingClientRect()).filter((r) => Math.abs(r.top - foco.top) < 2);
    return Math.max(...fila.map((r) => r.bottom)) - foco.bottom;
  });
  assert.ok(hueco < 2, `la hoja principal deja ${hueco}px de hueco en su fila`);
  const porConfirmar = page.getByRole("region", { name: "Por confirmar" });
  await porConfirmar.getByRole("button", { name: "OXXO" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByText("Sugerida por tu tarjeta: Azul").waitFor();
  // la acción principal va antes que los campos: se ve sin bajar
  const [yAcomodar, yComercio] = await Promise.all([ficha.getByRole("button", { name: "Acomodar como gasto" }), ficha.getByLabel("Comercio")].map(async (l) => (await l.boundingBox())!.y));
  assert.ok(yAcomodar! < yComercio!, "Acomodar queda bajo los campos");
  await ficha.getByRole("button", { name: "Acomodar como gasto" }).click();
  await page.locator(".aviso.ver").getByText("Aviso acomodado como gasto").waitFor();
  assert.equal(await saldo(), "-45.00");

  // el gasto es parte de una operación: su hoja ofrece «Deshacer operación»
  await page.getByRole("region", { name: "Últimos movimientos" }).getByRole("button", { name: "OXXO" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Deshacer operación" }).click();
  await page.locator(".aviso.ver").getByText("Listo").waitFor();
  assert.equal(await saldo(), "0.00");
  await page.getByRole("region", { name: "Por confirmar" }).getByRole("button", { name: "OXXO" }).waitFor();
});

test("en un teléfono: el aviso de Inicio lleva a la vista la tarjeta «Por confirmar»", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("fina"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Verde", clase: "credito", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.registrar_pago", { area: f.area, comercio: "Café", monto: "30.00", tarjeta: "Verde", motivo: "aviso del teléfono" });
  await page.goto("/");
  await page.getByRole("link", { name: "Tienes 1 pago por confirmar" }).first().click();
  const cafe = page.getByRole("region", { name: "Por confirmar" }).getByRole("button", { name: "Café" });
  await cafe.waitFor();
  await page.waitForTimeout(1800);
  const y = (await cafe.boundingBox())!.y;
  assert.ok(y > 60 && y < 760, `la tarjeta quedó fuera de la vista (${y})`);
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/aviso-por-confirmar.png` });
  await cafe.click();
  await page.getByRole("dialog").getByText("Sugerida por tu tarjeta: Verde").waitFor();
  await contexto.close();
});

test("en escritorio: definir el rendimiento de una cuenta desde su ficha y cambiar la tasa con una fecha pasada", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 800 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("fina"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Revolut", clase: "ahorro", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Revolut", saldo: "20000.00", fecha: "2020-12-14", motivo: "arranque" });

  // las cuentas con tasa están en la sección «Con rendimiento» del tablero «Inversiones»
  const inversiones = (await accion(page, "nucleo.listar_tableros", { area })).tableros.find((t: any) => t.nombre === "Inversiones").tablero;
  await page.goto(`/a/${area}/${inversiones}`);
  await page.getByRole("region", { name: /Tus cuentas/ }).getByRole("button", { name: "Revolut" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByText("Esta cuenta todavía no tiene condiciones de rendimiento.").waitFor();
  await ficha.getByRole("button", { name: "Definir rendimiento" }).click();
  const forma = ficha.locator(".rend-forma");
  await forma.getByLabel("Tasa anual (%)").fill("13");
  await forma.getByLabel("Vigente desde").fill("2020-12-01");
  await forma.getByRole("button", { name: "Guardar" }).click();
  await ficha.waitFor({ state: "hidden" });
  const lee = async () => (await accion(page, "finanzas.rendimientos", { area, cuenta: "Revolut", hoy: "2020-12-19" })).cuentas[0];
  assert.deepEqual((await lee()).condicion.tramos, [{ hasta: null, tasa: 13 }]);

  // «Cambió la tasa»: la ficha trae lo vigente ya llenado y la condición anterior queda en el historial
  await page.getByRole("region", { name: /Tus cuentas/ }).getByRole("button", { name: "Revolut" }).click();
  const otra = page.getByRole("dialog");
  await otra.getByRole("button", { name: "Cambió la tasa" }).click();
  const nueva = otra.locator(".rend-forma");
  assert.equal(await nueva.getByLabel("Tasa anual (%)").inputValue(), "13");
  await nueva.getByLabel("Tasa anual (%)").fill("11");
  await nueva.getByLabel("Vigente desde").fill("2020-12-16");
  await nueva.getByRole("button", { name: "Guardar" }).click();
  await otra.waitFor({ state: "hidden" });
  const r = await lee();
  assert.deepEqual(r.condicion.tramos, [{ hasta: null, tasa: 11 }]);
  assert.equal((await accion(page, "finanzas.rendimientos", { area, cuenta: "Revolut", hoy: "2020-12-19" })).historial[0].condiciones.length, 2);
});

test("en un teléfono: un PPR con una aportación deducible desde su ficha, y una Afore con aportación de terceros y su valor", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("retiro"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Nómina", saldo: "10000.00", motivo: "arranque" });
  await accion(page, "finanzas.definir_retiro", { area, cuenta: "PPR Uno", crear: true, tipo: "ppr", institucion: "Aseguradora Ejemplo", regimen: "art. 151", motivo: "mi primer PPR" });
  await accion(page, "finanzas.definir_retiro", { area, cuenta: "Mi Afore", crear: true, tipo: "afore", motivo: "mi Afore" });
  const retiro = (extra: object = {}) => accion(page, "finanzas.retiro", { area, ...extra });
  const ancho = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  // la sección «Retiro» del tablero «Inversiones» trae las dos cuentas para abrir su ficha
  const { tableros } = await accion(page, "nucleo.listar_tableros", { area });
  const irARetiro = async () => {
    await page.goto(`/a/${area}/${tableros.find((t: any) => t.nombre === "Inversiones").tablero}`);
    await page.getByRole("region", { name: /Toca una cuenta/ }).waitFor();
  };
  await irARetiro();
  await page.getByRole("region", { name: /Toca una cuenta/ }).getByRole("button", { name: "PPR Uno" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByText("Sin penalización").or(ficha.getByText("Régimen art. 151")).first().waitFor();
  await ficha.getByRole("button", { name: "Aportar" }).click();
  const forma = page.getByRole("dialog").last();
  await forma.getByLabel("Monto (MXN)").fill("2500");
  await forma.getByLabel("¿Es deducible?").selectOption("si");
  await forma.getByLabel("Ejercicio fiscal").fill("2026");
  assert.deepEqual(await camposChicos(page), []);
  assert.equal(await ancho(), true);
  await forma.getByRole("button", { name: "Guardar" }).click();
  await forma.waitFor({ state: "hidden" });

  const l = (await retiro({ cuenta: "PPR Uno", ejercicio: 2026 })).cuentas[0];
  assert.deepEqual([l.tipo, l.regimen, l.aportado.propio], ["ppr", "art. 151", "2500.00"]);
  assert.equal((await retiro({ ejercicio: 2026 })).deducibles[0].aportado, "2500.00");
  assert.equal((await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === "Nómina").saldo, "7500.00");

  // una Afore: lo de terceros no mueve ninguna cuenta; el valor se anota desde la ficha
  await accion(page, "finanzas.aportar_a_retiro", { area, cuenta: "Mi Afore", origen: "patronal", monto: "1000.00", motivo: "estado de cuenta" });
  await ficha.waitFor({ state: "hidden" }).catch(() => undefined);
  await irARetiro();
  await page.getByRole("region", { name: /Toca una cuenta/ }).getByRole("button", { name: "Mi Afore" }).click();
  const otra = page.getByRole("dialog");
  await otra.getByRole("button", { name: "Anotar valor" }).click();
  const valor = page.getByRole("dialog").last();
  await valor.getByLabel("Vale (MXN)").fill("1200");
  await valor.getByRole("button", { name: "Guardar" }).click();
  await valor.waitFor({ state: "hidden" });
  const a = (await retiro({ cuenta: "Mi Afore" })).cuentas[0];
  assert.deepEqual([a.valor, a.aportado.todo, a.aportado.propio, a.rendimiento], ["1200.00", "1000.00", "0.00", "200.00"]);
  assert.equal(await ancho(), true);
});

test("el ＋ separa Gasto e Ingreso y deja las colecciones técnicas tras «Ver todo»", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("mas"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  await page.goto("/");
  await page.getByRole("button", { name: "Captura rápida" }).click();
  const lista = page.getByRole("dialog", { name: "Añadir a…" });
  await lista.getByRole("button", { name: "Gasto", exact: true }).waitFor();
  await lista.getByRole("button", { name: "Cuentas", exact: true }).waitFor();
  for (const tecnica of ["Números de las tandas", "Partes de las cuentas entre amigos", "Condiciones de rendimiento"]) assert.equal(await lista.getByRole("button", { name: tecnica }).count(), 0, `${tecnica} sale sin pedirlo`);
  await lista.getByRole("button", { name: "Ver todo" }).click();
  await lista.getByRole("button", { name: "Condiciones de rendimiento" }).waitFor();
  await lista.getByRole("button", { name: "Ingreso", exact: true }).click();
  const hoja = page.getByRole("dialog", { name: "Ingreso" });
  await hoja.getByRole("combobox", { name: "Es un" }).waitFor();
  assert.equal(await hoja.getByRole("combobox", { name: "Es un" }).inputValue(), "ingreso");
  await hoja.getByRole("combobox", { name: "Es un" }).selectOption("gasto");
  await page.getByRole("dialog", { name: "Gasto" }).waitFor();
  await contexto.close();
});
