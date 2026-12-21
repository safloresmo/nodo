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
const texto = async (l: ReturnType<Page["locator"]>) => (await l.innerText()).replace(/\s+/g, " ");
const opcion = (ficha: ReturnType<Page["locator"]>, nombre: string) => ficha.locator("button.fin-plan-fila").filter({ has: ficha.page().locator("strong", { hasText: new RegExp(`^${nombre}( · Tu plan)?$`) }) });
const opciones = async (plan: ReturnType<Page["locator"]>, nombre: string) => {
  await plan.getByRole("button", { name: "Opciones" }).click();
  await plan.getByRole("button", { name: nombre, exact: true }).click();
};
const chicos = (page: Page, selector: string) =>
  page.evaluate((s) => [...document.querySelectorAll<HTMLElement>(s)].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 44).map((e) => (e.textContent ?? "").trim().slice(0, 30)), selector);
const sinDesborde = async (page: Page, donde: string) => {
  const ancho = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, ventana: window.innerWidth }));
  assert.ok(ancho.doc <= ancho.ventana, `${donde} se desborda: ${ancho.doc} > ${ancho.ventana}`);
};

/** Sueldo de 20,000.00 hoy; el mes pasado se gastaron 7,000.00 en Renta y 1,200.00 en Cine; este mes, 8,000.00, 1,500.00 y 700.00. */
async function preparar(page: Page) {
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  const hoy: string = (await accion(page, "finanzas.resumen", { area })).hoy;
  const ultimoMesPasado = new Date(Date.parse(`${hoy}T00:00:00Z`) - Number(hoy.slice(8)) * 86_400_000).toISOString().slice(0, 10);
  const crear = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, unidad: "pesos", motivo: "prueba" });
  await crear(f.colecciones.cuentas, { nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  for (const nombre of ["Renta", "Cine y salidas", "Varios", "Super", "Ropa", "Gasolina"]) await crear(f.colecciones.categorias, { nombre, tipo: "gasto" });
  const mov = async (clase: string, monto: string, concepto: string, fecha: string, categoria?: string) => {
    const entrada = { area, cuenta: "Nómina", clase, monto, concepto, fecha, ...(categoria ? { categoria } : {}), motivo: "prueba" };
    const res = await page.request.post("/api/v1/acciones/finanzas.registrar_movimiento", { data: entrada });
    const cuerpo = await res.json();
    if (res.status() === 400 && cuerpo.detalle?.confirmacion) return accion(page, "finanzas.registrar_movimiento", { ...entrada, confirmacion: cuerpo.detalle.confirmacion });
    if (!res.ok()) throw new Error(JSON.stringify(cuerpo));
    return cuerpo;
  };
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Nómina", saldo: "30000.00", fecha: ultimoMesPasado, motivo: "arranque" });
  await mov("gasto", "7000.00", "Renta pasada", ultimoMesPasado, "Renta");
  await mov("gasto", "1200.00", "Cine pasado", ultimoMesPasado, "Cine y salidas");
  await mov("ingreso", "20000.00", "Sueldo", hoy);
  await mov("gasto", "8000.00", "Renta", hoy, "Renta");
  await mov("gasto", "1500.00", "Cine", hoy, "Cine y salidas");
  await mov("gasto", "700.00", "Cosas", hoy, "Varios");
  return { area, hoy, colecciones: f.colecciones as Record<string, string>, crear };
}

for (const esquema of ["light", "dark"] as const) {
  test(`en un teléfono (${esquema}): base cero con topes sugeridos del mes pasado, asignar de más y sobres ordenados`, async () => {
    const contexto = await entorno.contexto({ ...TELEFONO, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`bc${esquema}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area } = await preparar(page);
    const aviso = page.locator(".aviso.ver");

    await page.goto(`/a/${area}`);
    await page.getByRole("button", { name: "Ver planes" }).click();
    const ficha = page.getByRole("dialog");
    await opcion(ficha, "Base cero").click();
    await ficha.getByLabel(/Ahorro previsto del mes/).fill("2000");
    await ficha.getByRole("button", { name: "Elegir", exact: true }).click();
    await aviso.getByText("Elegiste el plan Base cero").waitFor();

    // sin topes: se dice y se ofrece ponerlos; dos botones como máximo
    const plan = page.getByRole("region", { name: "Base cero" });
    await plan.getByText("Aún no pones topes a tus categorías.").waitFor();
    assert.equal(await plan.getByRole("button").count(), 2);
    await plan.getByRole("button", { name: "Poner topes" }).click();
    const topes = page.getByRole("dialog");
    // la sugerencia es lo gastado el mes pasado y no se guarda hasta «Guardar»
    await topes.getByText("Mes pasado: $7,000").waitFor();
    assert.equal(await topes.getByLabel("Renta").inputValue(), "");
    await topes.getByRole("button", { name: "Usar lo del mes pasado" }).click();
    assert.equal(await topes.getByLabel("Renta").inputValue(), "7000");
    assert.equal(await topes.getByLabel("Cine y salidas").inputValue(), "1200");
    assert.equal(await topes.getByLabel("Varios").inputValue(), "");
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan2-topes-${esquema}.png` });
    assert.deepEqual(await chicos(page, "dialog .boton, dialog input"), []);
    await topes.getByRole("button", { name: "Cancelar" }).click();
    await plan.getByText("Aún no pones topes a tus categorías.").waitFor(); // cancelar no guardó nada
    await plan.getByRole("button", { name: "Poner topes" }).click();
    await topes.getByRole("button", { name: "Usar lo del mes pasado" }).click();
    await topes.getByRole("button", { name: "Guardar" }).click();
    await aviso.getByText("2 topes guardados").waitFor();

    // 20,000 de ingreso menos 8,200 de topes menos 2,000 de ahorro: 9,800 por asignar
    await plan.getByText("Por asignar $9,800").waitFor();
    assert.match(await texto(plan), /Topes de tus categorías −\$8,200 Ahorro previsto −\$2,000 Por asignar \$9,800/);
    assert.equal(await plan.getByRole("button").count(), 1, "con topes solo queda «Opciones»");
    const alto = (await plan.boundingBox())!.height;
    assert.ok(alto <= 330, `base cero mide ${alto} px`);
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan2-base-cero-${esquema}.png`, fullPage: true });
    await sinDesborde(page, "base cero");

    // asignar de más se dice en llano
    await opciones(plan, "Cambiar topes");
    await topes.getByLabel("Renta").fill("20000");
    await topes.getByRole("button", { name: "Guardar" }).click();
    await plan.getByText("Asignaste $3,200 de más").waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan2-de-mas-${esquema}.png` });

    // con los montos ocultos no queda ninguna cifra escrita
    await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
    await page.reload();
    const oculta = page.getByRole("region", { name: "Base cero" });
    await oculta.getByRole("heading", { name: "Base cero", exact: true }).waitFor();
    assert.doesNotMatch(await oculta.innerText(), /\$\d/);
    await page.evaluate(() => localStorage.removeItem("nodo.oculto"));
    await page.reload();

    // sobres: los mismos topes; del más usado al más holgado, con lo que queda en cada uno
    await opciones(page.getByRole("region", { name: "Base cero" }), "Cambiar topes");
    await topes.getByLabel("Renta").fill("8000");
    await topes.getByLabel("Cine y salidas").fill("1200");
    await topes.getByLabel("Varios").fill("1000");
    await topes.getByRole("button", { name: "Guardar" }).click();
    await page.getByRole("region", { name: "Base cero" }).getByText(/Por asignar|Asignaste/).waitFor();
    await opciones(page.getByRole("region", { name: "Base cero" }), "Cambiar de plan");
    await opcion(ficha, "Sobres").click();
    const sobres = page.getByRole("region", { name: "Sobres" });
    await sobres.getByText("Te pasaste $300").waitFor();
    assert.match(await texto(sobres), /Cine y salidas Te pasaste \$300 \$1,500 de \$1,200 Renta Te quedan \$0 \$8,000 de \$8,000 Varios Te quedan \$300 \$700 de \$1,000/);
    assert.equal(await sobres.getByText(/Sin sobre/).count(), 0, "todo tiene sobre");
    const altoS = (await sobres.boundingBox())!.height;
    assert.ok(altoS <= 460, `sobres mide ${altoS} px`);
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan2-sobres-${esquema}.png`, fullPage: true });
    assert.deepEqual(await chicos(page, ".fin-plan .boton"), []);
    await sinDesborde(page, "sobres");

    // con seis sobres se ven cinco y el resto va plegado
    await opciones(sobres, "Cambiar topes");
    await topes.getByLabel("Super").fill("3000");
    await topes.getByLabel("Ropa").fill("1000");
    await topes.getByLabel("Gasolina").fill("2000");
    await topes.getByRole("button", { name: "Guardar" }).click();
    const seis = page.getByRole("region", { name: "Sobres" });
    await seis.getByText("Ver 1 más").waitFor();
    assert.equal(await seis.getByText("Super", { exact: true }).isVisible(), false, "el sexto sobre está plegado");
    assert.match(await texto(seis), /Cine y salidas .* Renta .* Varios .* Ropa .* Gasolina .* Ver 1 más/);
    await seis.getByText("Ver 1 más").click();
    await seis.getByText("Super", { exact: true }).waitFor();
    assert.equal(await seis.getByRole("button").count(), 1, "plegar no suma botones");
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan2-sobres-seis-${esquema}.png`, fullPage: true });
    await contexto.close();
  });

  test(`en un teléfono (${esquema}): estrategia de deudas dentro de Deudas, avalancha con una tasa que falta y bola de nieve`, async () => {
    const contexto = await entorno.contexto({ ...TELEFONO, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`deu${esquema}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area, colecciones, hoy, crear } = await preparar(page);
    const cuenta = (datos: object) => crear(colecciones.cuentas!, datos);
    const azul = (await cuenta({ nombre: "Azul", clase: "credito", moneda: "MXN", tasa: 60, pago_minimo: 500, dia_corte: 5, dia_pago: 25 })).registro;
    const roja = await cuenta({ nombre: "Roja", clase: "credito", moneda: "MXN" });
    await cuenta({ nombre: "Auto", clase: "prestamo", moneda: "MXN", tasa: 12, pago_minimo: 2000 });
    for (const [n, s] of [["Azul", "-3000.00"], ["Roja", "-1000.00"], ["Auto", "-9000.00"]]) await accion(page, "finanzas.saldo_inicial", { area, cuenta: n, saldo: s, fecha: hoy, motivo: "arranque" });
    // 1,000.00 de lo que debe la Azul está a meses sin intereses
    await crear(colecciones.cuotas!, { cuenta: azul, fecha: new Date(Date.parse(`${hoy}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10), monto: "1000.00", moneda: "MXN", numero: 1, concepto: "A meses" });
    const aviso = page.locator(".aviso.ver");

    // el tablero principal no crece: la estrategia vive en Deudas
    await page.goto(`/a/${area}`);
    await page.getByRole("region", { name: "Cuánto te conviene gastar" }).waitFor();
    assert.equal(await page.getByRole("region", { name: "Estrategia de deudas" }).count(), 0);

    await page.goto(`/a/${area}/finanzas/deudas`);
    const oferta = page.getByRole("region", { name: "Estrategia de deudas" });
    await oferta.getByRole("button", { name: "Elegir estrategia" }).click();
    const ficha = page.getByRole("dialog");
    await ficha.getByRole("button", { name: /^Avalancha/ }).click();
    await ficha.getByLabel(/Pago extra/).fill("500");
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan2-estrategia-elegir-${esquema}.png` });
    await ficha.getByRole("button", { name: "Guardar" }).click();
    await aviso.getByText("Elegiste Avalancha").waitFor();

    const av = page.getByRole("region", { name: "Estrategia Avalancha" });
    // la tasa mayor primero (Azul, 2,000 con intereses y 1,000 a meses), luego Auto; Roja no tiene tasa: no se ordena
    await av.getByText(/1\. Azul/).waitFor();
    const t = await texto(av);
    assert.match(t, /1\. Azul \$2,000 Tasa 60 % · Pago \$1,000 \(con \$500 extra\)/);
    assert.match(t, /A meses, sin intereses: \$1,000 en 1 cuota; se paga con sus cuotas/);
    assert.match(t, /2\. Auto \$9,000 Tasa 12 %/);
    assert.match(t, /Roja sin ordenar\. Anota su tasa para ordenarla\./);
    assert.doesNotMatch(t, /\d\. Roja/);
    assert.equal(await av.getByRole("button").count(), 1, "solo «Opciones»");
    const alto = (await av.boundingBox())!.height;
    assert.ok(alto <= 520, `la estrategia mide ${alto} px`);
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan2-estrategia-${esquema}.png`, fullPage: true });
    await sinDesborde(page, "estrategia");

    // el acceso a donde se anota la tasa abre la ficha de la cuenta
    await av.getByRole("link", { name: "Editar la cuenta" }).last().click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");

    // bola de nieve funciona sin tasas: Roja (1,000) primero
    await page.goto(`/a/${area}/finanzas/deudas`);
    await opciones(page.getByRole("region", { name: "Estrategia Avalancha" }), "Cambiar estrategia o pago extra");
    await ficha.getByRole("button", { name: /^Bola de nieve/ }).click();
    await ficha.getByRole("button", { name: "Guardar" }).click();
    const bn = page.getByRole("region", { name: "Estrategia Bola de nieve" });
    await bn.getByText(/1\. Roja/).waitFor();
    assert.match(await texto(bn), /1\. Roja \$1,000 .*Sin fecha: falta un dato.*2\. Azul \$2,000.*3\. Auto \$9,000/);
    assert.equal(await bn.getByText(/sin ordenar/).count(), 0);

    // con la tasa y el pago de Roja anotados se conocen todas: la línea de término y lo que se ahorra en intereses
    assert.equal(await bn.getByText(/Terminas en/).count(), 0, "falta un dato: sin fecha de término");
    await accion(page, "nucleo.cambiar_registro", { coleccion: colecciones.cuentas, registro: roja.registro, version: roja.version, campos: { tasa: 30, pago_minimo: "300.00" }, unidad: "pesos", motivo: "prueba" });
    await page.reload();
    const completa = page.getByRole("region", { name: "Estrategia Bola de nieve" });
    await completa.getByText(/Terminas en/).waitFor();
    assert.match(await texto(completa), /Terminas en [a-z]{3} \d{4} y pagas \$[\d,]+(\.\d\d)? menos de intereses\./);
    await completa.getByText("Al liquidar una, su pago pasa a la siguiente. Supone que no haces compras nuevas.").waitFor();
    assert.doesNotMatch(await texto(completa), /Sin fecha/);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/plan2-estrategia-termina-${esquema}.png`, fullPage: true });

    // dejarla no borra nada y no toca el plan de gasto
    await opciones(completa, "Dejar de usarla");
    await page.getByRole("dialog").getByRole("button", { name: "Sí, dejarla" }).click();
    await page.getByRole("region", { name: "Estrategia de deudas" }).waitFor();
    assert.equal((await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] })).cuentas.length, 4);
    await contexto.close();
  });
}
