import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// «Fechas y topes» y «Declaración» de Impuestos de punta a punta, con cifras inventadas y fijas. El reloj del navegador es el real:
// lo que se comprueba no depende del día (los años salen de la fecha de hoy). Capturas con CAPTURAS=<carpeta>.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS ?? "";
const ANIO = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date()).slice(0, 4));
const motivo = "preparo la prueba";
const VISTAS = [
  { nombre: "390", opciones: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, telefono: true },
  { nombre: "1280", opciones: { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 }, telefono: false },
] as const;

/** Una persona con su nómina, sus reglas del ejercicio de hoy y unas deducciones; devuelve las áreas y los tableros. */
async function sembrar(page: Page, { conReglas = true, conRecibos = true } = {}) {
  const espacio = await espacioPersonal(page);
  // con Finanzas en el mismo espacio, Impuestos se ve dentro de ella: «‹ Finanzas» y el color de Finanzas
  await accion(page, "finanzas.crear_finanzas", { espacio, motivo });
  const imp = await accion<{ area: string; tableros: string[] }>(page, "impuestos.crear_impuestos", { espacio, nombre: "Impuestos", motivo });
  if (conRecibos) {
    const { area: trabajo } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes: ["turnos", "nomina"], motivo });
    await accion(page, "trabajo.definir_empleo", { area: trabajo, nombre: "Oficina", moneda: "MXN", periodo_pago: "Mensual", motivo });
    const recibo = (n: number, extra: object = {}, tipo?: string) =>
      accion(page, "trabajo.registrar_recibo", { area: trabajo, empleo: "Oficina", ...(tipo ? { tipo_nomina: tipo } : {}), periodo_desde: `${ANIO}-0${n}-01`, periodo_hasta: `${ANIO}-0${n}-28`, fecha_pago: `${ANIO}-0${n}-28`, percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: "30000.00", exento: "0.00" }], deducciones: [{ tipo: "002", concepto: "ISR", importe: "3000.00" }], motivo, ...extra });
    for (const n of [1, 2, 3, 4]) await recibo(n);
    await accion(page, "trabajo.registrar_recibo", { area: trabajo, empleo: "Oficina", tipo_nomina: "extraordinaria", periodo_desde: `${ANIO}-05-01`, periodo_hasta: `${ANIO}-05-01`, fecha_pago: `${ANIO}-05-02`, percepciones: [{ tipo: "002", concepto: "Aguinaldo", gravado: "5000.00", exento: "3519.00" }], motivo });
  }
  await accion(page, "impuestos.definir_perfil", { area: imp.area, desde_ejercicio: ANIO - 1, regimenes: ["Sueldos y salarios"], presenta_anual: true, motivo });
  await accion(page, "impuestos.asignar_fuente", { area: imp.area, tipo: "nomina", regimen: "Sueldos y salarios", motivo });
  await accion(page, "impuestos.definir_tipo_de_deduccion", { area: imp.area, nombre: "Gastos personales", entra_al_tope: true, motivo });
  await accion(page, "impuestos.definir_tipo_de_deduccion", { area: imp.area, nombre: "Colegiatura", entra_al_tope: false, motivo });
  await accion(page, "impuestos.definir_tipo_de_deduccion", { area: imp.area, nombre: "Ahorro especial", entra_al_tope: false, motivo });
  await accion(page, "impuestos.definir_tipo_de_deduccion", { area: imp.area, nombre: "Donativos", entra_al_tope: false, motivo });
  if (conReglas) {
    await accion(page, "impuestos.fijar_parametros", {
      area: imp.area,
      ejercicio: ANIO,
      uma_anual: "40000.00",
      tarifa: [{ limite_inferior: "0.01", cuota_fija: "0", porcentaje: 10 }, { limite_inferior: "100000.00", cuota_fija: "10000.00", porcentaje: 20 }],
      tope_global: { porcentaje: 15, umas: 5 },
      topes_de_tipo: [{ tipo: "Colegiatura", limites: { monto: "12900.00" } }, { tipo: "Ahorro especial", limites: { monto: "152000.00" } }, { tipo: "Donativos", limites: { porcentaje: 7, sobre: "acumulable_anterior" } }],
      regimenes: [{ regimen: "Sueldos y salarios", metodo: "tarifa_anual" }],
      reglas_anuales: [{ regla: "devolucion_automatica", fecha: `${ANIO + 1}-07-31` }, { regla: "limite_para_declarar", monto: "400000.00" }],
      fundamento: "Regla inventada para la prueba",
      fuente: "Prueba",
      comprobado_el: `${ANIO}-01-02`,
      motivo,
    });
    const deduccion = (concepto: string, monto: string, tipo: string) => accion(page, "impuestos.registrar_deduccion", { area: imp.area, concepto, monto, fecha: `${ANIO}-02-10`, tipo, motivo });
    await deduccion("Consulta", "6000.00", "Gastos personales");
    await deduccion("Seguro", "4000.00", "Gastos personales");
    await deduccion("Escuela", "13000.00", "Colegiatura");
  }
  return imp;
}

const medidas = (page: Page) =>
  page.evaluate(() => {
    const raiz = document.querySelector<HTMLElement>(".imp-pagina")!;
    const controles = [...raiz.querySelectorAll<HTMLElement>("button, a.boton, summary, select, input:not([type=checkbox])")].filter((e) => e.getClientRects().length > 0 && !e.closest("dialog:not([open])"));
    return {
      chicos: controles.filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => (e.textContent ?? "").trim().slice(0, 30)),
      ancho: document.documentElement.scrollWidth,
      ventana: window.innerWidth,
      culpables: [...raiz.querySelectorAll<HTMLElement>("*")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${e.className}`),
    };
  });
const captura = async (page: Page, nombre: string) => {
  if (!CAPTURAS) return;
  const v = page.viewportSize()!;
  if (v.width < 600) {
    await page.setViewportSize({ width: v.width, height: Math.max(v.height, await page.evaluate(() => document.documentElement.scrollHeight)) });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${CAPTURAS}/${nombre}.png` });
    await page.setViewportSize(v);
  } else await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: true });
};
const ambos = async (page: Page, nombre: string) => {
  for (const tema of ["claro", "oscuro"] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.tema = t), tema);
    await page.waitForTimeout(100);
    await captura(page, `${nombre}-${tema}`);
  }
  await page.evaluate(() => (document.documentElement.dataset.tema = "claro"));
};

for (const vista of VISTAS) {
  test(`Fechas y topes a ${vista.nombre} px: calendario, vasos, hoja de un tope, reglas, año sin reglas y aviso`, async () => {
    const contexto = await entorno.contexto({ ...vista.opciones, colorScheme: "light" });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo("topes"));
    await page.waitForURL("**/");
    const imp = await sembrar(page);
    await page.goto(`/a/${imp.area}/${imp.tableros[1]}`);
    const region = page.getByRole("region", { name: "Fechas y topes" });
    await region.waitFor();

    // el calendario sale del perfil: lo del SAT de este año es firme (la devolución) y lo que falta, por publicarse
    await region.getByText(/Quedan \d+ días? para que un gasto cuente|Hoy es el último día|ya cerró/).first().waitFor();
    await region.getByText("Devolución automática").waitFor();
    await region.getByText("Corregir recibos").waitFor();
    assert.ok((await region.getByText("por publicarse").count()) >= 1);

    // cuatro vasos: uno parcial con lo que cabe, la colegiatura llena, el ahorro vacío y los donativos sin saberse (falta el año anterior)
    assert.equal(await region.locator(".imp-tope").count(), 4);
    await region.locator(".imp-tope.no_se_sabe").getByText("No se sabe").waitFor();
    await region.locator(".imp-tope.no_se_sabe").getByText(`Falta lo que ganaste en ${ANIO - 1}`).waitFor();
    assert.equal(await region.locator(".imp-tope.parcial .imp-chica").count(), 0, "el subtítulo no repite el nombre");
    assert.equal(await page.getByRole("link", { name: /Finanzas/ }).filter({ hasText: "Finanzas" }).first().isVisible(), true);
    await region.locator(".imp-tope.parcial").getByText(/^Caben \$/).waitFor();
    await region.locator(".imp-tope.lleno").getByText("Lleno").waitFor();
    await region.locator(".imp-tope.vacio").getByText(/^Caben \$152,000/).waitFor();
    await region.getByText(/De cada \$100 que deduces te regresan unos \$\d+/).waitFor();
    await region.getByText("Lo que te toca", { exact: true }).waitFor();
    await region.getByText("Declaración anual", { exact: true }).waitFor();
    await region.getByText("Avisarle a tu patrón").waitFor();
    await region.getByText("Pagos cada mes").waitFor();
    // en un año con sus topes no salen «lo que falta» ni «lo que ya se sabe»; el aviso va en «Lo que te toca»
    assert.equal(await region.getByText("Lo que ya se sabe").count(), 0);
    assert.equal(await region.getByText("Lo que falta", { exact: true }).count(), 0);
    await region.locator(".hoja", { has: page.getByRole("heading", { name: "Lo que te toca" }) }).getByRole("button", { name: /Avisarme cuando se publiquen/ }).waitFor();
    // el año y el sello van en una sola fila
    const fila = await region.locator(".imp-fila-sello").boundingBox();
    const anio = await region.locator(".imp-anios").boundingBox();
    assert.ok(fila && anio && (vista.telefono || anio.y + anio.height <= fila.y + fila.height + 1), "el selector de año va en la fila del sello");

    const m = await medidas(page);
    assert.deepEqual(m.chicos, []);
    assert.ok(m.ancho <= m.ventana, `la página se sale de la pantalla: ${m.culpables.join(", ")}`);
    await ambos(page, `topes-portada-${vista.nombre}`);

    // cómo sale el tope: el más chico de dos, con lo registrado
    await region.getByRole("button", { name: "Cómo sale mi tope" }).click();
    const hoja = page.getByRole("dialog", { name: "Tope de gastos personales" });
    await hoja.getByText(/Manda el más chico de estos 2/).waitFor();
    await hoja.getByText("Consulta").waitFor();
    await hoja.getByText(/^caben \$/).waitFor();
    await ambos(page, `topes-tope-${vista.nombre}`);
    await hoja.getByRole("button", { name: "Cerrar" }).click();
    await hoja.waitFor({ state: "hidden" });

    // reglas y fuentes: cada una con su fundamento
    await region.getByRole("button", { name: "Ver reglas y fuentes" }).click();
    const reglas = page.getByRole("dialog", { name: "Con qué reglas se calculó" });
    await reglas.getByText("Valor de la UMA").waitFor();
    assert.ok((await reglas.getByText(/Regla inventada para la prueba/).count()) >= 3);
    await ambos(page, `topes-reglas-${vista.nombre}`);
    await reglas.getByRole("button", { name: "Cerrar" }).click();

    // el aviso de «se publicó una regla»: se apaga y se enciende, y queda en las preferencias de la persona
    const interruptor = region.getByRole("button", { name: /Avisarme cuando se publiquen/ });
    assert.equal(await interruptor.getAttribute("aria-pressed"), "true");
    await interruptor.click();
    await page.waitForFunction(() => document.querySelector(".imp-interruptor")?.getAttribute("aria-pressed") === "false");
    assert.ok((await accion<any>(page, "nucleo.listar_dispositivos", {})).ajustes.apagados.includes("impuestos_regla"));
    await interruptor.click();
    await page.waitForFunction(() => document.querySelector(".imp-interruptor")?.getAttribute("aria-pressed") === "true");

    // «Ocultar datos sensibles» tapa las cifras
    await page.getByRole("button", { name: "Ocultar datos sensibles" }).first().click();
    assert.equal(await region.locator(".imp-queda").filter({ hasText: /\$\d/ }).count(), 0);
    await page.getByRole("button", { name: "Mostrar datos sensibles" }).first().click();

    // un ejercicio sin sus reglas: nada de cifras de otro año
    await region.getByRole("button", { name: String(ANIO + 1), exact: true }).dispatchEvent("click");
    await region.getByText(`${ANIO + 1} todavía no tiene topes`).waitFor();
    assert.equal(await region.getByText("Sin tope todavía").count(), 4);
    await region.getByText("Lo que ya se sabe").waitFor();
    await region.getByText(`Valor de la UMA de ${ANIO + 1}`).waitFor();
    assert.equal(await region.getByText(/Caben \$/).count(), 0);
    const m2 = await medidas(page);
    assert.deepEqual(m2.chicos, []);
    assert.ok(m2.ancho <= m2.ventana, `la página se sale de la pantalla: ${m2.culpables.join(", ")}`);
    await ambos(page, `topes-sin-reglas-${vista.nombre}`);

    // otra persona no ve nada de esta área
    const otro = await entorno.contexto();
    const pagina = await otro.newPage();
    await registrarse(pagina, usuarioNuevo("ajena"));
    await pagina.waitForURL("**/");
    await assert.rejects(accion(pagina, "impuestos.fechas_y_topes", { area: imp.area }), /40[34]/);
    await otro.close();
    await contexto.close();
  });

  test(`Declaración a ${vista.nombre} px: seis pasos, solo con resultado, copiar al portal, presentada y deshacer`, async () => {
    // primero una persona sin nada: «todavía sin resultado» y ningún número
    const c0 = await entorno.contexto({ ...vista.opciones, colorScheme: "light" });
    const p0 = await c0.newPage();
    await registrarse(p0, usuarioNuevo("decl0"));
    await p0.waitForURL("**/");
    const vacia = await sembrar(p0, { conReglas: false, conRecibos: false });
    await p0.goto(`/a/${vacia.area}/${vacia.tableros[2]}`);
    const r0 = p0.getByRole("region", { name: "Declaración" });
    await r0.waitFor();
    await r0.getByRole("button", { name: /Lo que ganaste/ }).click();
    await r0.getByText("Todavía sin resultado").first().waitFor();
    await r0.getByText(/No se calcula a medias/).waitFor();
    assert.equal(await r0.locator("text=/\\$\\d/").count(), 0);
    const m0 = await medidas(p0);
    assert.deepEqual(m0.chicos, []);
    assert.ok(m0.ancho <= m0.ventana, `la página se sale de la pantalla: ${m0.culpables.join(", ")}`);
    await ambos(p0, `declaracion-faltan-${vista.nombre}`);
    await c0.close();

    // con todo cargado: 128,519 recibidos, 3,519 exentos, 22,900 que se restan y 12,000 ya retenidos
    const contexto = await entorno.contexto({ ...vista.opciones, colorScheme: "light", permissions: ["clipboard-read", "clipboard-write"] });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo("decl"));
    await page.waitForURL("**/");
    const imp = await sembrar(page);
    await page.goto(`/a/${imp.area}/${imp.tableros[2]}`);
    const region = page.getByRole("region", { name: "Declaración" });
    await region.waitFor();
    const paso = (nombre: RegExp) => region.getByRole("button", { name: nombre });
    await region.getByText(`Sí, te toca presentar la declaración de ${ANIO}`).waitFor();
    await region.getByText(/Ganaste más de \$400,000/).waitFor();
    await region.getByRole("button", { name: "Siguiente" }).click();

    await region.getByText(`¿Esto fue todo lo que ganaste en ${ANIO}?`).waitFor();
    const fila = (t: string) => region.locator("tr", { has: page.getByRole("rowheader", { name: t }) });
    // por concepto de los recibos: sueldo y aguinaldo, con lo que paga y lo que no
    for (const t of ["$120,000", "$8,519", "$3,519", "$5,000"]) await region.locator("tr", { has: page.getByRole("rowheader", { name: /^(Sueldo|Aguinaldo)$/ }) }).getByText(t).first().waitFor();
    await fila("En total").getByText("$128,519").waitFor();
    await fila("En total").getByText("$3,519").waitFor();
    await fila("En total").getByText("$125,000").waitFor();
    const m = await medidas(page);
    assert.deepEqual(m.chicos, []);
    assert.ok(m.ancho <= m.ventana, `la página se sale de la pantalla: ${m.culpables.join(", ")}`);
    await ambos(page, `declaracion-ingresos-${vista.nombre}`);
    // liquidación o pensión: lleva un cálculo aparte y no se estima
    await region.getByRole("checkbox", { name: /Liquidación o pensión/ }).click();
    await paso(/Cómo sales/).click();
    await region.getByText("La liquidación o la pensión llevan un cálculo aparte").waitFor();
    assert.equal(await region.getByText(/Saldo a favor/).count(), 0);
    await paso(/Lo que ganaste/).click();
    await region.getByRole("checkbox", { name: /Liquidación o pensión/ }).click();

    await paso(/Lo que restas/).click();
    await region.getByText("Restas $22,900 de deducciones").waitFor();
    await paso(/Lo que ya pagaste/).click();
    await region.getByText("Ya te quitaron $12,000 de impuestos").waitFor();
    await paso(/Cómo sales/).click();
    await region.getByText("Saldo a favor, estimado").waitFor();
    await region.locator(".imp-enorme").getByText("$1,580").waitFor();
    await ambos(page, `declaracion-resultado-${vista.nombre}`);
    await page.getByRole("button", { name: "Ocultar datos sensibles" }).first().click();
    assert.equal(await region.locator(".imp-enorme").filter({ hasText: /\d/ }).count(), 0);
    await page.getByRole("button", { name: "Mostrar datos sensibles" }).first().click();

    await region.getByRole("button", { name: "Ver qué falta revisar" }).click();
    await region.getByText(/Te faltan 3 cosas antes de enviarla/).waitFor();
    // qué tan firme es: lo que de verdad falta por saber
    await paso(/Cómo sales/).click();
    await region.getByText(`${ANIO} sigue abierto`).waitFor();
    await region.getByText(/Tienes ingresos hasta el 2 de mayo de/).waitFor();
    await region.getByText(`Reglas de ${ANIO} por publicarse`).waitFor();
    assert.equal(await region.getByText(/el cálculo está completo/).count(), 0);
    await region.getByRole("button", { name: "Ver qué falta revisar" }).click();
    const portal = region.getByRole("region", { name: "Para copiar en el portal" });
    for (const [nombre, monto] of [["Ingreso anual", "$128,519"], ["Ingresos exentos", "$3,519"], ["Ingresos acumulables", "$125,000"], ["Deducciones personales", "$22,900"], ["ISR retenido", "$12,000"], ["Impuesto a favor", "$1,580"]] as const) await portal.locator("div", { has: page.getByText(nombre, { exact: true }) }).getByText(monto).first().waitFor();
    await portal.getByRole("button", { name: "Copiar Ingreso anual" }).click();
    await page.locator(".aviso.ver").getByText("Copiado").waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "128519.00");
    const enlace = region.getByRole("link", { name: "Abrir el portal del SAT" });
    assert.equal(await enlace.getAttribute("href"), "https://www.sat.gob.mx/");
    assert.equal(await enlace.getAttribute("target"), "_blank");
    assert.match((await enlace.getAttribute("rel")) ?? "", /noopener/);
    for (const t of [/Contraseña del SAT vigente/, /e\.firma vigente/, /Cuenta a tu nombre/]) await region.getByRole("checkbox", { name: t }).click();
    await region.getByText("Todo listo para enviarla").waitFor();
    await region.getByRole("checkbox", { name: /e\.firma vigente/ }).click();
    await ambos(page, `declaracion-revisar-${vista.nombre}`);
    const m6 = await medidas(page);
    assert.deepEqual(m6.chicos, []);
    assert.ok(m6.ancho <= m6.ventana, `la página se sale de la pantalla: ${m6.culpables.join(", ")}`);

    // «Ya la presenté»: guarda la fecha y lo que calculó el SAT, y compara
    await region.getByRole("button", { name: "Ya la presenté" }).click();
    const forma = page.getByRole("dialog", { name: "Ya la presenté" });
    await forma.getByLabel("¿De cuánto?").fill("1,580.00");
    await forma.getByRole("button", { name: "Guardar" }).click();
    await region.getByText(/Listo\. La presentaste el/).waitFor();
    await region.getByText(/lo mismo que Nodo/).waitFor();
    await region.getByRole("heading", { name: "Lo que calculó cada quien" }).waitFor();
    await ambos(page, `declaracion-presentada-${vista.nombre}`);
    const mp = await medidas(page);
    assert.deepEqual(mp.chicos, []);
    assert.ok(mp.ancho <= mp.ventana, `la página se sale de la pantalla: ${mp.culpables.join(", ")}`);

    // presentada, el ejercicio no cambia aunque cambien los datos
    await accion(page, "impuestos.registrar_deduccion", { area: imp.area, concepto: "Otra", monto: "1000.00", fecha: `${ANIO}-03-01`, tipo: "Gastos personales", motivo });
    assert.equal((await accion<any>(page, "impuestos.declaracion", { area: imp.area, ejercicio: ANIO })).presentada.registro.nodo.saldo, "-1580.00");
    assert.notEqual((await accion<any>(page, "impuestos.estimado_anual", { area: imp.area, ejercicio: ANIO })).saldo.neto, "-1580.00");
    await region.getByRole("button", { name: "Ya me depositaron" }).click();
    await region.getByText("Depósito").waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".imp-rastro li.ya").length === 3);
    // se puede deshacer: primero el paso del depósito, luego quitar la presentación, y el ejercicio vuelve a calcularse
    await region.getByRole("button", { name: "Deshacer" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".imp-rastro li.ya").length === 1);
    await region.getByRole("button", { name: "Quitar" }).click();
    await page.getByRole("dialog", { name: "¿Quitar la presentación?" }).getByRole("button", { name: "Sí, quitarla" }).click();
    await region.getByRole("button", { name: /Cómo sales/ }).waitFor();

    // otra persona no ve nada
    const otro = await entorno.contexto();
    const pagina = await otro.newPage();
    await registrarse(pagina, usuarioNuevo("ajena"));
    await pagina.waitForURL("**/");
    await assert.rejects(accion(pagina, "impuestos.declaracion", { area: imp.area }), /40[34]/);
    await otro.close();
    await contexto.close();
  });
}
