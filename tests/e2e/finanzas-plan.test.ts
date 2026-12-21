import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;

/** Un área con un sueldo de 20,000.00 hoy, tres categorías con gasto y 1,000.00 pasados a ahorro. */
async function preparar(page: Page, espacio?: string) {
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: espacio ?? (await espacioPersonal(page)), motivo: "mis cuentas" });
  const area: string = f.area;
  const resumen = await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] });
  const hoy: string = (await accion(page, "finanzas.resumen", { area })).hoy ?? resumen.hoy;
  const crear = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, unidad: "pesos", motivo: "prueba" });
  await crear(f.colecciones.cuentas, { nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await crear(f.colecciones.cuentas, { nombre: "Ahorro", clase: "ahorro", moneda: "MXN" });
  for (const nombre of ["Renta", "Cine y salidas", "Varios"]) await crear(f.colecciones.categorias, { nombre, tipo: "gasto" });
  // desde $5,000 el servidor pide confirmar: se repite con el código, como hace la web
  const mov = async (clase: string, monto: string, concepto: string, categoria?: string) => {
    const entrada = { area, cuenta: "Nómina", clase, monto, concepto, fecha: hoy, ...(categoria ? { categoria } : {}), motivo: "prueba" };
    const res = await page.request.post("/api/v1/acciones/finanzas.registrar_movimiento", { data: entrada });
    const cuerpo = await res.json();
    if (res.status() === 400 && cuerpo.detalle?.confirmacion) return accion(page, "finanzas.registrar_movimiento", { ...entrada, confirmacion: cuerpo.detalle.confirmacion });
    if (!res.ok()) throw new Error(JSON.stringify(cuerpo));
    return cuerpo;
  };
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Nómina", saldo: "5000.00", fecha: hoy, motivo: "arranque" });
  await mov("ingreso", "20000.00", "Sueldo");
  await mov("gasto", "8000.00", "Renta del mes", "Renta");
  await mov("gasto", "1500.00", "Cine", "Cine y salidas");
  await mov("gasto", "700.00", "Cosas", "Varios");
  await accion(page, "finanzas.registrar_traspaso", { area, de: "Nómina", a: "Ahorro", monto: "1000.00", fecha: hoy, motivo: "prueba" });
  return { area, mov };
}

const sinDesborde = async (page: Page, donde: string) => {
  const ancho = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, ventana: window.innerWidth }));
  assert.ok(ancho.doc <= ancho.ventana, `${donde} se desborda: ${ancho.doc} > ${ancho.ventana}`);
};
const chicos = (page: Page, selector: string) =>
  page.evaluate((s) => [...document.querySelectorAll<HTMLElement>(s)].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 44).map((e) => (e.textContent ?? "").trim().slice(0, 30)), selector);
// toda la fila del plan se toca para elegirlo
const opcion = (ficha: ReturnType<Page["locator"]>, nombre: string) => ficha.locator("button.fin-plan-fila").filter({ has: ficha.page().locator("strong", { hasText: new RegExp(`^${nombre}( · Tu plan)?$`) }) });
const opciones = async (plan: ReturnType<Page["locator"]>, nombre: string) => {
  await plan.getByRole("button", { name: "Opciones" }).click();
  await plan.getByRole("button", { name: nombre, exact: true }).click();
};
const texto = async (l: ReturnType<Page["locator"]>) => (await l.innerText()).replace(/\s+/g, " ");

for (const esquema of ["light", "dark"] as const) {
  test(`en un teléfono (${esquema}): ningún plan, elegir 50/30/20, clasificar, pasarse, ocultar montos, cambiar y dejarlo`, async () => {
    const contexto = await entorno.contexto({ ...TELEFONO, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`plan${esquema}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area, mov } = await preparar(page);
    const saldos = async () => (await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] })).cuentas.map((c: any) => c.saldo).join();
    const aviso = page.locator(".aviso.ver");

    // ningún plan viene activado: solo la oferta, que se pliega con «Ahora no»
    await page.goto(`/a/${area}`);
    const oferta = page.getByRole("region", { name: "Elige un plan para tu dinero" });
    await oferta.getByRole("heading", { name: "Elige un plan para tu dinero" }).waitFor();
    assert.equal(await page.getByRole("region", { name: /^Plan \d/ }).count(), 0);
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan-oferta-${esquema}.png` });
    await oferta.getByRole("button", { name: "Ahora no" }).click();
    await page.getByRole("button", { name: /Un plan para tu dinero: activar cuando quieras/ }).click();

    // los planes, cada uno con su frase
    await page.getByRole("button", { name: "Ver planes" }).click();
    const ficha = page.getByRole("dialog");
    for (const t of ["50/30/20", "70/20/10", "80/20", "A tu medida", "Págate primero"]) await ficha.getByText(t, { exact: true }).waitFor();
    await ficha.getByText(/Conviene si tienes deudas/).waitFor();
    assert.equal(await ficha.getByRole("button", { name: "Elegir" }).count(), 0, "sin un botón «Elegir» por plan");
    // los cinco caben sin deslizar
    assert.equal(await ficha.evaluate((n) => (n as HTMLElement).scrollHeight <= (n as HTMLElement).clientHeight), true, "la lista de planes cabe sin deslizar");
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan-opciones-${esquema}.png` });
    assert.deepEqual(await chicos(page, "dialog .fin-plan-fila, dialog .boton"), []);
    await opcion(ficha, "50/30/20").click();
    await aviso.getByText("Elegiste el plan 50/30/20").waitFor();

    // 20,000 de ingreso: 10,000 / 6,000 / 4,000; todo el gasto está por clasificar y se dice
    const plan = page.getByRole("region", { name: "Plan 50/30/20" });
    await plan.getByText("Por clasificar:").waitFor();
    // si no falta nada por llegar, el ingreso va sin paréntesis
    assert.match(await texto(plan), /Tu ingreso del mes: \$20,000(?! \()/);
    assert.match(await texto(plan), /Por clasificar: \$10,200/);
    assert.match(await texto(plan), /Ahorro y deudas · 20 % Faltan \$3,000 \$1,000 de \$4,000/);
    assert.equal(await plan.getByRole("button").count(), 6, "las tres formas, «Clasificar», «Ver meses anteriores» y «Opciones»");
    const alto = (await plan.boundingBox())!.height;
    assert.ok(alto <= 600, `la tarjeta mide ${alto} px`);
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan-sin-clasificar-${esquema}.png`, fullPage: true });

    // clasificar: lo sugerido se marca y nada se guarda hasta «Guardar»
    await plan.getByRole("button", { name: "Clasificar", exact: true }).click();
    const lista = page.getByRole("dialog");
    await lista.getByRole("button", { name: "Necesidad (sugerida)" }).waitFor();
    assert.equal(await lista.getByRole("button", { name: "Guardar" }).isDisabled(), true);
    await lista.getByRole("button", { name: "Usar las sugerencias" }).click();
    await lista.getByRole("group", { name: "Clase de Varios" }).getByRole("button", { name: "Gusto" }).click();
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan-clasificar-${esquema}.png` });
    assert.deepEqual(await chicos(page, "dialog .boton"), []);
    await lista.getByRole("button", { name: "Cancelar" }).click();
    await plan.getByText("Por clasificar:").waitFor(); // cancelar no guardó nada
    await plan.getByRole("button", { name: "Clasificar", exact: true }).click();
    await lista.getByRole("button", { name: "Usar las sugerencias" }).click();
    await lista.getByRole("group", { name: "Clase de Varios" }).getByRole("button", { name: "Gusto" }).click();
    await lista.getByRole("button", { name: "Guardar" }).click();
    await aviso.getByText("3 categorías guardadas").waitFor();
    await plan.getByText(/Te quedan \$2,000/).waitFor();
    assert.match(await texto(plan), /Necesidades · 50 % Te quedan \$2,000 \$8,000 de \$10,000/);
    assert.match(await texto(plan), /Gustos · 30 % Te quedan \$3,800 \$2,200 de \$6,000/);
    assert.equal(await plan.getByText("Por clasificar:").count(), 0);
    assert.equal(await plan.getByRole("button", { name: "Clasificar", exact: true }).count(), 0, "sin nada por clasificar, no hay «Clasificar»");
    await sinDesborde(page, "el plan");
    const clasificada = (await plan.boundingBox())!.height;
    assert.ok(clasificada <= 560, `la tarjeta clasificada mide ${clasificada} px`);
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan-clasificado-${esquema}.png`, fullPage: true });

    // pasarse: se dice en llano, sin regaño
    await mov("gasto", "5000.00", "Concierto", "Cine y salidas");
    await page.reload();
    await page.getByRole("region", { name: "Plan 50/30/20" }).getByText(/Te pasaste \$1,200 en gustos/).waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan-pasado-${esquema}.png`, fullPage: true });

    // con los montos ocultos no queda ninguna cifra escrita en la tarjeta
    await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
    await page.reload();
    const oculta = page.getByRole("region", { name: "Plan 50/30/20" });
    await oculta.getByRole("heading", { name: "Plan 50/30/20" }).waitFor();
    assert.doesNotMatch(await oculta.innerText(), /\$\d/);
    await page.evaluate(() => localStorage.removeItem("nodo.oculto"));
    await page.reload();

    // cambiar a 80/20: sin pedir clasificación
    await opciones(page.getByRole("region", { name: "Plan 50/30/20" }), "Cambiar de plan");
    await ficha.getByText(" · Tu plan").waitFor(); // el plan elegido también se marca con texto
    await opcion(ficha, "80/20").click();
    const ochenta = page.getByRole("region", { name: "Plan 80/20" });
    await ochenta.getByText(/Gastar/).first().waitFor();
    assert.equal(await ochenta.getByRole("button", { name: /Clasificar/ }).count(), 0);
    assert.match(await texto(ochenta), /Gastar · 80 % Te quedan \$800 \$15,200 de \$16,000 Tu tope: \$[\d,.]+ al día hasta el \d+\./);

    // a tu medida: tiene que sumar 100
    await opciones(ochenta, "Cambiar de plan");
    await opcion(ficha, "A tu medida").click();
    await ficha.getByLabel("Necesidades (%)").fill("60");
    await ficha.getByRole("button", { name: "Elegir", exact: true }).click();
    await ficha.getByText(/Suman 110: tienen que sumar 100/).first().waitFor();
    await ficha.getByLabel("Ahorro y deudas (%)").fill("10");
    await ficha.getByRole("button", { name: "Elegir", exact: true }).click();
    await page.getByRole("region", { name: "Plan A tu medida" }).getByText(/Necesidades · 60 %|Necesidades Llevas/).first().waitFor();

    // págate primero: 10 % de cada ingreso; hoy se cobraron 20,000 y se apartaron 1,000
    await opciones(page.getByRole("region", { name: "Plan A tu medida" }), "Cambiar de plan");
    await opcion(ficha, "Págate primero").click();
    await ficha.getByRole("button", { name: "Elegir", exact: true }).click();
    const primero = page.getByRole("region", { name: "Plan Págate primero" });
    // tocaba apartar 2,000 y ya se apartaron 1,000: el recordatorio pide lo que falta, no lo que tocaba
    await primero.getByText(/Cobraste \$20,000: aparta \$1,000\./).waitFor();
    assert.match(await texto(primero), /Apartado este mes Faltan \$1,000 \$1,000 de \$2,000/);
    assert.ok(((await primero.boundingBox())!.height) <= 330, "págate primero también es corta");
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan-paga-primero-${esquema}.png`, fullPage: true });
    assert.deepEqual(await chicos(page, ".fin-plan .boton"), []);

    // dejarlo: no borra nada
    const antes = await saldos();
    await opciones(primero, "Dejar de usarlo");
    await page.getByRole("dialog").getByText(/No se borra nada/).waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Sí, dejarlo" }).click();
    await page.getByRole("region", { name: "Elige un plan para tu dinero" }).waitFor();
    assert.equal(await saldos(), antes);
    assert.equal((await accion(page, "finanzas.resumen", { area, campos: ["categorias_disponibles"] })).categorias_disponibles.length >= 3, true);
    await sinDesborde(page, "la oferta");
    await contexto.close();
  });
}

test("quien solo puede leer ve el plan sin controles, y la elección sigue al abrir en otra sesión", async () => {
  const ctxAna = await entorno.contexto({ ...TELEFONO });
  const ana = await ctxAna.newPage();
  await registrarse(ana, usuarioNuevo("anaplan"));
  await ana.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await accion<{ espacio: string }>(ana, "nucleo.crear_espacio", { nombre: "Casa compartida" }).then((r) => r.espacio);
  const { area } = await preparar(ana, espacio);

  // quien lee, sin plan: ve que no hay y no puede elegir
  await ana.goto(`/espacios/${espacio}`);
  const invitar = ana.locator("section.hoja").filter({ has: ana.getByRole("heading", { name: "Invitar", exact: true }) });
  await invitar.getByLabel("Finanzas").selectOption("leer");
  await invitar.getByRole("button", { name: "Crear enlace de invitación" }).click();
  const url = await invitar.getByLabel("Enlace de invitación").inputValue();
  const ctxBeto = await entorno.contexto({ ...TELEFONO });
  const beto = await ctxBeto.newPage();
  await beto.goto(url);
  await beto.getByRole("link", { name: "Crear cuenta" }).click();
  const usuario = usuarioNuevo("betoplan");
  await beto.getByLabel("Nombre", { exact: true }).fill(usuario);
  await beto.getByLabel("Nombre de usuario").fill(usuario);
  await beto.getByLabel("Correo").fill(`${usuario}@ejemplo.test`);
  await beto.getByLabel("Contraseña").fill("una-clave-larga-de-prueba");
  await beto.getByRole("button", { name: "Crear cuenta" }).click();
  await beto.waitForURL(`**/a/${area}`);
  const oferta = beto.getByRole("region", { name: "Elige un plan para tu dinero" });
  await oferta.getByText(/Quien puede escribir en esta área puede elegir uno/).waitFor();
  assert.equal(await oferta.getByRole("button", { name: "Ver planes" }).count(), 0);

  // Ana elige 70/20/10; Beto lo ve igual, sin botones para cambiarlo
  await ana.goto(`/a/${area}`);
  await ana.getByRole("button", { name: "Ver planes" }).click();
  await opcion(ana.getByRole("dialog"), "70/20/10").click();
  await ana.getByRole("region", { name: "Plan 70/20/10" }).getByText(/Vivir/).first().waitFor();
  await beto.reload();
  const suyo = beto.getByRole("region", { name: "Plan 70/20/10" });
  await suyo.getByText(/Vivir/).first().waitFor();
  assert.match(await texto(suyo), /Ahorro/);
  await suyo.getByRole("button", { name: "Opciones" }).click();
  await suyo.getByRole("button", { name: "Cómo se calcula" }).waitFor();
  for (const nombre of ["Cambiar de plan", "Dejar de usarlo", "Clasificar", "Cambiar clasificación"]) assert.equal(await suyo.getByRole("button", { name: nombre, exact: true }).count(), 0, nombre);
  // y la acción tampoco lo deja a quien solo lee
  await assert.rejects(accion(beto, "finanzas.elegir_plan", { area, plan: "ninguno", version: 1, motivo: "intento" }));

  // la elección sigue en otra sesión de Ana
  const otra = await entorno.contexto({ ...TELEFONO, storageState: await ctxAna.storageState() });
  const pagina = await otra.newPage();
  await pagina.goto(`/a/${area}`);
  await pagina.getByRole("region", { name: "Plan 70/20/10" }).getByText(/Vivir/).first().waitFor();
  await sinDesborde(pagina, "el plan en otra sesión");
  await ctxAna.close();
  await ctxBeto.close();
  await otra.close();
});
