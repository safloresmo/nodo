import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { xmlDeEjemplo } from "../../modules/trabajo/test/recibo-ejemplo.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { revisar } from "./revisar-pantalla.ts";

// Tu fondo de ahorro, de principio a fin y con cifras inventadas: preparado sin tocar nada, con la retención por empezar, con ella
// en marcha, sin saber si la empresa pone y con la entrega. A 390 y a 1280, claro y oscuro.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS ?? "";
const foto = async (page: Page, nombre: string) => {
  if (!CAPTURAS) return;
  mkdirSync(CAPTURAS, { recursive: true });
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: true });
};
const hace = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date(Date.now() - n * 86_400_000));
const hoy = () => hace(0);

/** Trabajo con su empleo de sueldo fijo semanal de $2,000.00, y Finanzas con su cuenta y su ingreso «Sueldo». */
async function sembrar(page: Page) {
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes: ["turnos", "nomina"], motivo: "mi trabajo" });
  await accion(page, "trabajo.definir_empleo", { area, nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", ingreso: hace(200), sueldo_periodo: "2000.00", motivo: "prueba" });
  const f = await accion<any>(page, "finanzas.crear_finanzas", { espacio, motivo: "mis cuentas" });
  const cuenta = await accion<any>(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "BBVA nómina", clase: "corriente", moneda: "MXN" }, unidad: "pesos", motivo: "prueba" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.ingresos_recurrentes, datos: { nombre: "Sueldo", clase: "sueldo", monto: "1800.00", moneda: "MXN", frecuencia: "semanal", siguiente_fecha: hace(-3), cuenta: cuenta.registro, estado: "estimado", nota: "Lo deposita la contadora" }, unidad: "pesos", motivo: "prueba" });
  return { area, finanzas: f.area as string };
}

const medidas = (page: Page) =>
  page.evaluate(() => {
    const visibles = (css: string) => [...document.querySelectorAll<HTMLElement>(css)].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().width > 2 && !e.closest("[inert], dialog:not([open])"));
    return {
      controles: visibles(".fondo .boton, .fondo button, .fondo input, .fondo select, .fondo a.boton").map((e) => ({ boton: (e.textContent ?? "").trim().slice(0, 30) || e.tagName, alto: Math.round(e.getBoundingClientRect().height) })).filter((e) => e.alto < 44),
      ancho: document.documentElement.scrollWidth,
      ventana: window.innerWidth,
      culpables: [...document.body.querySelectorAll<HTMLElement>(".fondo, .fondo *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => `${e.tagName}.${e.className}`).slice(0, 4),
    };
  });

test("a 390: de sin configurar a preparado, con la empresa sin saber y luego iguala, y la retención por empezar sin tocar nada hoy", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("fondo"));
  await page.waitForURL("**/");
  const { area } = await sembrar(page);

  // sin configurar: invita y no pone ceros
  await page.goto(`/a/${area}/trabajo/fondo`);
  await page.getByText("Aún no lo tienes preparado").waitFor();
  assert.equal(await page.getByText("$0.00", { exact: true }).count(), 0);
  await foto(page, "fondo-390-sin-configurar");
  assert.deepEqual((await medidas(page)).controles, []);

  // prepararlo sin saber si la empresa pone: solo se dice lo suyo, estimado, y sin fecha queda preparado
  await page.getByRole("button", { name: "Preparar mi fondo" }).click();
  const hoja = page.getByRole("dialog", { name: "Preparar tu fondo de ahorro" });
  await hoja.getByLabel("Cuánto te descuentan, en %").fill("10");
  await hoja.getByRole("button", { name: "No sé", exact: true }).click();
  await hoja.getByLabel("Mes en que te lo entregan").selectOption("12");
  await hoja.getByLabel("Día (si lo sabes)").fill("15");
  await hoja.getByText(/Cada semana te llegarán/).waitFor();
  await hoja.getByText("$200.00 menos").waitFor();
  await hoja.getByText(/Solo lo tuyo: no sé si la empresa pone algo/).waitFor();
  const cajaHoja = await hoja.evaluate((e) => [Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().right)]);
  assert.deepEqual(cajaHoja, [0, 390], "la hoja va de orilla a orilla");
  await foto(page, "fondo-390-configurar-no-se");
  assert.deepEqual(await revisar(page, "fondo: preparar"), []);
  await hoja.getByRole("button", { name: "Dejarlo preparado" }).click();
  // el aviso usa el ancho que necesita: ni media pantalla ni pegado a un lado
  const aviso = await page.locator(".aviso", { hasText: "queda preparado" }).evaluate((e) => { const c = e.getBoundingClientRect(); return { ancho: c.width, izq: c.left, der: innerWidth - c.right }; });
  assert.ok(aviso.ancho > 250 && Math.abs(aviso.izq - aviso.der) < 3, `aviso ancho y centrado: ${JSON.stringify(aviso)}`);
  await page.getByText("Preparado, aún no empieza").first().waitFor();
  assert.equal(await page.getByText(/Llevas/).count(), 0, "preparado no dice que ya se ahorra");
  assert.equal(await page.getByRole("heading", { name: "En Finanzas" }).count(), 0, "preparado no ofrece nada en Finanzas");
  const leida = (await accion<any>(page, "trabajo.fondo_de_ahorro", { area, empleo: "Restaurante" })).empleos[0];
  assert.deepEqual([leida.estado, leida.saldo, leida.configuracion.vigente.desde], ["preparado", null, "2000-01-01"]);
  await foto(page, "fondo-390-preparado");

  // la empresa iguala: la vista previa suma las dos partes
  await page.getByRole("button", { name: "Cambiar lo preparado" }).click();
  const cambio = page.getByRole("dialog", { name: "Cambiar tu fondo de ahorro" });
  await cambio.getByRole("button", { name: "Pone lo mismo" }).click();
  await cambio.getByText(/de la empresa/).waitFor();
  await cambio.getByRole("button", { name: "Dejarlo preparado" }).click();
  await page.getByText(/la empresa pone lo mismo/).first().waitFor();
  assert.equal((await accion<any>(page, "trabajo.fondo_de_ahorro", { area, empleo: "Restaurante" })).empleos[0].configuracion.historial.length, 1, "corregir lo preparado no abre otra configuración");

  // «Ya empezó mi retención» con un pago futuro: antes y después, y queda por empezar
  const futuro = hace(-10);
  await page.getByRole("button", { name: "Ya empezó mi retención" }).click();
  const empezar = page.getByRole("dialog", { name: "Ya empezó mi retención" });
  await empezar.getByLabel("¿Desde qué pago?").fill(futuro);
  await empezar.getByText("Preparado: no cuenta en nada.").waitFor();
  await empezar.getByText(/Te descontarán 10 %/).waitFor();
  await foto(page, "fondo-390-empezar");
  await empezar.getByRole("button", { name: "Sí, empezó" }).click();
  await page.getByText(/Empieza el /).first().waitFor();
  const por = (await accion<any>(page, "trabajo.fondo_de_ahorro", { area, empleo: "Restaurante" })).empleos[0];
  assert.deepEqual([por.estado, por.empieza, por.saldo], ["por_empezar", futuro, null]);
  assert.equal(por.configuracion.historial.length, 2, "la configuración sin fecha se cerró y se abrió otra con lo mismo");
  assert.equal(por.configuracion.historial[0].porcentaje_trabajador, 10);
  await page.getByText(/te ofrezco bajarlo/).waitFor();
  await foto(page, "fondo-390-por-empezar");
  const m = await medidas(page);
  assert.deepEqual(m.controles, [], "controles de menos de 44 px");
  assert.ok(m.ancho <= m.ventana, `más ancho que la pantalla (${m.ancho} > ${m.ventana}) por ${m.culpables.join(", ")}`);
  assert.deepEqual(await revisar(page, "fondo por empezar"), []);

  // el tablero y el resumen de la nómina no cuentan nada todavía
  await page.goto(`/a/${area}`);
  await page.getByRole("link", { name: "Nómina", exact: true }).click();
  await page.getByRole("link", { name: "Abrir mi fondo" }).waitFor();
  await page.getByText(/Empieza el /).first().waitFor();
  await foto(page, "fondo-390-tarjeta-nomina");
  await ctx.close();
});

test("a 1280, claro y oscuro: en marcha con el recibo propuesto, Finanzas sin restar dos veces, la cuenta y la entrega con su diferencia", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("fondo"));
  await page.waitForURL("**/");
  const { area, finanzas } = await sembrar(page);
  await accion(page, "trabajo.definir_fondo_de_ahorro", { area, porcentaje_trabajador: 10, empresa_iguala: true, entrega_mes: 12, entrega_dia: 15, motivo: "ya lo tiene preparado" });

  // empieza hace una semana: aún sin recibos con el descuento
  const inicio = hace(7);
  await accion(page, "trabajo.definir_fondo_de_ahorro", { area, desde: inicio, motivo: "ya firmó" });
  await page.goto(`/a/${area}/trabajo/fondo`);
  await page.getByText("Ya empezó: falta tu primer recibo con el descuento").waitFor();
  await foto(page, "fondo-1280-en-marcha-sin-recibos");

  // el recibo propone la línea del descuento ya calculada, editable y que se puede quitar
  await page.goto(`/a/${area}`);
  await page.getByRole("link", { name: "Nómina", exact: true }).click();
  const panel = page.getByRole("region", { name: "Recibos de nómina" });
  await panel.getByRole("button", { name: "Capturarlo a mano" }).click();
  await panel.getByLabel("Periodo: del").fill(hace(8));
  await panel.getByLabel("Periodo: al").fill(hace(2));
  await panel.getByLabel("Fecha de pago").fill(hace(1));
  await panel.getByRole("group", { name: "Percepción 1" }).getByLabel("Gravado").fill("2000.00");
  await panel.getByRole("group", { name: "Descuento 1" }).getByLabel("Importe").fill("180.00");
  await panel.getByRole("group", { name: "Descuento 2" }).getByLabel("Importe").fill("60.00");
  const linea = panel.getByRole("group", { name: "Descuento del fondo de ahorro" });
  await linea.getByLabel("Importe").waitFor();
  assert.equal(await linea.getByLabel("Importe").inputValue(), "200.00");
  await panel.getByText(/Bruto \$2,000\.00 · descuentos \$440\.00 · neto \$1,560\.00/).waitFor();
  await foto(page, "fondo-1280-recibo-propuesto");
  await panel.getByRole("button", { name: "Guardar el recibo" }).click();
  await page.locator(".aviso.ver").getByText("Recibo guardado: $1,560.00 netos").waitFor();

  await page.goto(`/a/${area}/trabajo/fondo`);
  await page.getByText("$400.00", { exact: true }).first().waitFor();
  await page.getByText(/\$200\.00 tuyos y \$200\.00 de la empresa \(estimado\), en 1 recibo/).waitFor();
  const e = (await accion<any>(page, "trabajo.fondo_de_ahorro", { area, empleo: "Restaurante" })).empleos[0];
  assert.deepEqual([e.estado, e.saldo.total, e.saldo.trabajador, e.saldo.empresa_estimada], ["en_marcha", "400.00", "200.00", "200.00"]);
  await foto(page, "fondo-1280-en-marcha");

  // Finanzas: bajar el sueldo esperado antes y después, una sola vez
  await page.getByRole("button", { name: "Bajarlo" }).click();
  const bajar = page.getByRole("dialog", { name: "Bajar tu sueldo esperado" });
  await bajar.getByText("$1,800.00").waitFor();
  await bajar.getByText("$1,600.00").waitFor();
  await foto(page, "fondo-1280-bajar-sueldo");
  await bajar.getByRole("button", { name: "Bajarlo" }).click();
  await page.getByText("Ya lo bajaste por el fondo: no se resta dos veces.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Bajarlo" }).count(), 0);
  const ingresos = await accion<any>(page, "finanzas.ingresos", { area: finanzas });
  const sueldo = ingresos.ingresos.find((i: any) => i.nombre === "Sueldo");
  assert.deepEqual([sueldo.monto, sueldo.estado], ["1600.00", "activo"], "el promedio de los depósitos sin descuento ya no lo vuelve a subir");
  const { registros } = await accion<any>(page, "nucleo.leer_registros", { coleccion: (await accion<any>(page, "nucleo.listar_areas", {})).areas.find((a: any) => a.area === finanzas).colecciones.find((c: any) => c.clave === "ingresos_recurrentes").coleccion, campos: ["nombre", "nota"] });
  const nota = registros.find((r: any) => r.datos.nombre === "Sueldo").datos.nota;
  assert.ok(nota.startsWith("Lo deposita la contadora") && nota.endsWith("Bajado por el fondo de ahorro: 200.00 menos por pago"), `la nota de la persona sigue: ${nota}`);
  // y el ingreso anual con el estimado de la entrega
  await page.getByRole("button", { name: "Agregarla" }).click();
  const anual = page.getByRole("dialog", { name: "La entrega, como ingreso del año" });
  await anual.getByRole("button", { name: "Agregarla" }).click();
  await page.getByText(/Ya está en tus ingresos: Fondo de ahorro/).waitFor();
  assert.ok((await accion<any>(page, "finanzas.ingresos", { area: finanzas })).ingresos.some((i: any) => i.nombre === "Fondo de ahorro" && i.frecuencia === "anual"));

  // la cuenta del patrimonio: se crea y se liga con un botón
  await page.getByRole("button", { name: "Crear la cuenta y ligarla" }).click();
  await page.getByText(/Cuenta como «Fondo de ahorro»/).waitFor();
  assert.equal((await accion<any>(page, "trabajo.fondo_de_ahorro", { area, empleo: "Restaurante" })).empleos[0].finanzas.en_patrimonio, true);
  await foto(page, "fondo-1280-en-marcha-claro");
  assert.deepEqual(await revisar(page, "fondo en marcha"), []);

  // oscuro
  await page.evaluate(() => { document.documentElement.dataset.tema = "oscuro"; });
  await foto(page, "fondo-1280-en-marcha-oscuro");
  assert.deepEqual(await revisar(page, "fondo en marcha, oscuro"), []);

  // importes ocultos: el frasco usa renglones iguales de un tono y no queda ninguna cifra
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await page.reload();
  await page.getByText("Tu fondo de ahorro de Restaurante").waitFor();
  assert.ok((await page.locator(".fondo-frasco .f-neutro").count()) >= 1);
  assert.equal(await page.locator(".fondo-frasco .f-tuyo").count(), 0);
  assert.doesNotMatch(await page.locator(".fondo-heroe").innerText(), /\$\s?\d/);
  await foto(page, "fondo-1280-oculto");
  await page.evaluate(() => localStorage.removeItem("nodo.oculto"));
  await page.reload();
  await page.evaluate(() => { document.documentElement.dataset.tema = "claro"; });

  // la entrega: lo que llevaba, la diferencia y el depósito en la cuenta
  await page.getByRole("button", { name: "Ya me lo entregaron" }).click();
  const entrega = page.getByRole("dialog", { name: "Ya me lo entregaron" });
  await entrega.getByLabel("Cuánto recibiste").fill("450.00");
  await entrega.getByText(/Recibes \$50\.00 más de lo que llevabas/).waitFor();
  await foto(page, "fondo-1280-entrega");
  await entrega.getByRole("button", { name: "Registrar la entrega" }).click();
  await page.getByText("Ya te lo entregaron").first().waitFor();
  await page.getByText(/recibiste \$450\.00|recibiste \$50\.00 más/).first().waitFor();
  const despues = (await accion<any>(page, "trabajo.fondo_de_ahorro", { area, empleo: "Restaurante" })).empleos[0];
  assert.deepEqual([despues.estado, despues.entregas[0].monto, despues.entregas[0].diferencia, despues.entregas[0].ingreso_finanzas !== null], ["entregado", "450.00", "50.00", true]);
  await foto(page, "fondo-1280-entregado");
  await ctx.close();
});

test("un recibo con ahorro mientras el fondo está preparado pregunta si ya empezó; el XML pregunta si la línea es su fondo", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("fondo"));
  await page.waitForURL("**/");
  const { area } = await sembrar(page);
  await accion(page, "trabajo.definir_fondo_de_ahorro", { area, porcentaje_trabajador: 10, empresa_iguala: true, entrega_mes: 12, entrega_dia: 15, motivo: "preparado" });
  await page.goto(`/a/${area}`);
  await page.getByRole("link", { name: "Nómina", exact: true }).click();
  const panel = page.getByRole("region", { name: "Recibos de nómina" });
  await panel.getByRole("button", { name: "Capturarlo a mano" }).click();
  await panel.getByLabel("Periodo: del").fill(hace(15));
  await panel.getByLabel("Periodo: al").fill(hace(9));
  await panel.getByLabel("Fecha de pago").fill(hace(8));
  await panel.getByRole("group", { name: "Percepción 1" }).getByLabel("Gravado").fill("2000.00");
  await panel.getByRole("group", { name: "Descuento 1" }).getByLabel("Importe").fill("180.00");
  assert.equal(await panel.getByRole("group", { name: "Descuento del fondo de ahorro" }).count(), 0, "preparado no propone nada");
  await panel.getByRole("group", { name: "Descuento 2" }).getByLabel("Importe").fill("200.00");
  await panel.getByRole("group", { name: "Descuento 2" }).getByLabel("Se suma como").selectOption("ahorro");
  await panel.getByRole("button", { name: "Guardar el recibo" }).click();
  if (process.env.DEPURAR) { await page.waitForTimeout(3000); console.log("TEXTO", (await page.locator("body").innerText()).slice(0, 1500)); }
  await page.getByRole("heading", { name: "¿Ya empezó tu fondo de ahorro?" }).waitFor();
  await foto(page, "fondo-390-pregunta");
  await page.getByRole("button", { name: "Sí, ya empezó" }).click();
  await page.locator(".aviso.ver").getByText("Listo: tu fondo de ahorro empezó").waitFor();
  const e = (await accion<any>(page, "trabajo.fondo_de_ahorro", { area, empleo: "Restaurante" })).empleos[0];
  assert.deepEqual([e.estado, e.empieza, e.saldo.trabajador], ["en_marcha", hace(8), "200.00"]);
  await page.goto(`/a/${area}/trabajo/fondo`);
  await page.getByText("Tu fondo de ahorro de Restaurante").waitFor();
  await page.getByText("Llevas $200.00 tuyos y $200.00 de la empresa (estimado), en 1 recibo.").waitFor();
  await foto(page, "fondo-390-en-marcha");
  const mm = await medidas(page);
  assert.deepEqual(mm.controles, [], "controles de menos de 44 px");
  assert.ok(mm.ancho <= mm.ventana, `más ancho que la pantalla (${mm.ancho} > ${mm.ventana}) por ${mm.culpables.join(", ")}`);
  assert.deepEqual(await revisar(page, "fondo en marcha, teléfono"), []);

  // un XML cuya línea se llama «Fondo de ahorro» sin el grupo: pregunta si es el fondo y la corrige entera
  const otra = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p2 = await otra.newPage();
  await registrarse(p2, usuarioNuevo("fondo"));
  await p2.waitForURL("**/");
  const b = await sembrar(p2);
  await accion(p2, "trabajo.definir_fondo_de_ahorro", { area: b.area, porcentaje_trabajador: 10, empresa_iguala: true, entrega_mes: 12, motivo: "preparado" });
  await p2.goto(`/a/${b.area}`);
  await p2.getByRole("link", { name: "Nómina", exact: true }).click();
  const panel2 = p2.getByRole("region", { name: "Recibos de nómina" });
  const anio = Number(hoy().slice(0, 4));
  const xml = xmlDeEjemplo({ reemplazar: [['FechaPago="2026-12-18"', `FechaPago="${anio - 1}-06-13"`], ['FechaInicialPago="2026-12-07"', `FechaInicialPago="${anio - 1}-06-02"`], ['FechaFinalPago="2026-12-13"', `FechaFinalPago="${anio - 1}-06-08"`]] });
  await panel2.locator('input[type="file"]').setInputFiles({ name: "recibo.xml", mimeType: "text/xml", buffer: Buffer.from(xml) });
  await p2.getByRole("heading", { name: /es tu fondo de ahorro\?/ }).waitFor();
  await p2.getByRole("button", { name: "Sí, es mi fondo" }).click();
  await p2.getByRole("heading", { name: "¿Ya empezó tu fondo de ahorro?" }).waitFor();
  const r = (await accion<any>(p2, "trabajo.fondo_de_ahorro", { area: b.area, empleo: "Restaurante", anio: anio - 1 })).empleos[0];
  assert.equal(r.aportaciones.length, 1, "la línea ya cuenta en el fondo");
  await otra.close();
  await ctx.close();
});

test("con muchos recibos, un nombre largo y cifras grandes nada se sale ni se corta, a 390 y a 1280", async () => {
  const largo = "Restaurante La Casa del Abuelo Gran Sucursal del Centro Histórico";
  for (const [ancho, alto, movil] of [[390, 844, true], [1280, 900, false]] as const) {
    const ctx = await entorno.contexto({ viewport: { width: ancho, height: alto }, ...(movil ? { isMobile: true, hasTouch: true } : {}) });
    const page = await ctx.newPage();
    await registrarse(page, usuarioNuevo("fondo"));
    await page.waitForURL("**/");
    const espacio = await espacioPersonal(page);
    const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes: ["turnos", "nomina"], motivo: "mi trabajo" });
    await accion(page, "trabajo.definir_empleo", { area, nombre: largo, moneda: "MXN", periodo_pago: "Semanal", ingreso: hace(400), sueldo_periodo: "100000.00", motivo: "prueba" });
    await accion(page, "trabajo.definir_fondo_de_ahorro", { area, porcentaje_trabajador: 10, empresa_iguala: true, entrega_mes: 12, entrega_dia: 15, desde: hace(150), motivo: "prueba" });
    for (let i = 0; i < 20; i++) {
      await accion(page, "trabajo.registrar_recibo", {
        area,
        periodo_desde: hace(i * 7 + 8),
        periodo_hasta: hace(i * 7 + 2),
        fecha_pago: hace(i * 7 + 1),
        percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: "100000.00", exento: "0.00" }],
        deducciones: [{ tipo: "002", concepto: "ISR", importe: "9000.00" }, { tipo: "004", concepto: "Fondo de ahorro 10%", importe: "10000.00", grupo: "ahorro" }],
        motivo: "prueba",
      });
    }
    await page.goto(`/a/${area}/trabajo/fondo`);
    await page.getByText(`Tu fondo de ahorro de ${largo}`).waitFor();
    await page.getByText("$400,000.00", { exact: true }).first().waitFor();
    await foto(page, `fondo-${ancho}-muchos`);
    const m = await medidas(page);
    assert.ok(m.ancho <= m.ventana, `más ancho que la pantalla (${m.ancho} > ${m.ventana}) por ${m.culpables.join(", ")}`);
    assert.deepEqual(m.controles, []);
    assert.deepEqual(await revisar(page, `fondo con muchos recibos a ${ancho}`), []);
    // el frasco lleva renglones de los meses con recibos, y ningún texto se encima con otro
    assert.ok((await page.locator(".fondo-frasco .f-tuyo").count()) >= 3);
    await ctx.close();
  }
});
