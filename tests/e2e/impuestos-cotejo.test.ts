import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { RFC_DE_MENTIRA, uuid, xmlDeFactura, xmlDeNomina } from "../../modules/impuestos/test/cotejo-ejemplos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// «Cotejo con el SAT» de punta a punta con XML inventados: traer, ver lo que no cuadra, comparar un recibo y corregirlo en Trabajo,
// pedirlo, y que todo cuadre. Con Finanzas en el mismo espacio para que salgan sus colores. Capturas con CAPTURAS=<carpeta>.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS ?? "";
const ANIO = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date()).slice(0, 4));
// todo en el ejercicio anterior: ya pasó, y nada depende del día en que corra la prueba
const EJ = ANIO - 1;
const motivo = "preparo la prueba";
const VISTAS = [
  { nombre: "390", opciones: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
  { nombre: "1280", opciones: { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 } },
] as const;

async function sembrar(page: Page, recibos: { fecha: string; isr: string }[]) {
  const espacio = await espacioPersonal(page);
  await accion(page, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo });
  const trabajo = (await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes: ["turnos", "nomina"], motivo })).area;
  await accion(page, "trabajo.definir_empleo", { area: trabajo, nombre: "Oficina", moneda: "MXN", periodo_pago: "Quincenal", motivo });
  for (const r of recibos) await accion(page, "trabajo.registrar_recibo", { area: trabajo, empleo: "Oficina", periodo_desde: r.fecha, periodo_hasta: r.fecha, fecha_pago: r.fecha, percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: "20000.00", exento: "0.00" }], deducciones: [{ tipo: "002", concepto: "ISR", importe: r.isr }], motivo });
  const imp = await accion<{ area: string; tableros: string[] }>(page, "impuestos.crear_impuestos", { espacio, nombre: "Impuestos", motivo });
  await accion(page, "impuestos.definir_perfil", { area: imp.area, desde_ejercicio: EJ - 1, regimenes: ["Sueldos y salarios"], rfc: RFC_DE_MENTIRA, presenta_anual: true, motivo });
  await accion(page, "impuestos.asignar_fuente", { area: imp.area, tipo: "nomina", regimen: "Sueldos y salarios", motivo });
  await accion(page, "impuestos.fijar_parametros", {
    area: imp.area,
    ejercicio: EJ,
    uma_anual: "40000.00",
    tarifa: [{ limite_inferior: "0.01", cuota_fija: "0", porcentaje: 10 }, { limite_inferior: "100000.00", cuota_fija: "10000.00", porcentaje: 20 }],
    tope_global: { porcentaje: 15, umas: 5 },
    regimenes: [{ regimen: "Sueldos y salarios", metodo: "tarifa_anual" }],
    fundamento: "Regla inventada para la prueba",
    fuente: "Prueba",
    comprobado_el: `${EJ}-01-02`,
    motivo,
  });
  return { ...imp, trabajo };
}

const medidas = (page: Page) =>
  page.evaluate(() => {
    const raiz = document.querySelector<HTMLElement>(".cot-pagina")!;
    const controles = [...raiz.querySelectorAll<HTMLElement>("button, a.boton, select, input:not([type=file])")].filter((e) => e.getClientRects().length > 0 && !e.closest("dialog:not([open])"));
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
const archivo = (nombre: string, xml: string) => ({ name: nombre, mimeType: "text/xml", buffer: Buffer.from(xml) });

async function abrirCotejo(page: Page, imp: { area: string; tableros: string[] }) {
  await page.goto(`/a/${imp.area}/${imp.tableros[0]}`);
  const pestanas = page.getByRole("navigation", { name: "Impuestos" });
  await pestanas.waitFor();
  assert.deepEqual(await pestanas.getByRole("link").allInnerTexts(), ["Este año", "Cotejo", "Fechas y topes", "Declaración", "Documentos"], "Cotejo va entre «Este año» y «Fechas y topes»");
  await pestanas.getByRole("link", { name: "Cotejo", exact: true }).click();
  const region = page.getByRole("region", { name: "Cotejo con el SAT" });
  await region.waitFor();
  await region.getByRole("group", { name: "Ejercicio" }).getByRole("button", { name: String(EJ), exact: true }).click();
  return region;
}

for (const vista of VISTAS) {
  test(`Cotejo a ${vista.nombre} px: traer, ver lo que no cuadra, comparar el recibo, pedirlo y corregirlo`, async () => {
    const contexto = await entorno.contexto({ ...vista.opciones, colorScheme: "light" });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo("cotejo"));
    await page.waitForURL("**/");
    const imp = await sembrar(page, [{ fecha: `${EJ}-04-15`, isr: "4000.00" }, { fecha: `${EJ}-05-15`, isr: "3000.00" }, { fecha: `${EJ}-11-30`, isr: "4000.00" }, { fecha: `${EJ}-12-15`, isr: "3000.00" }]);
    const region = await abrirCotejo(page, imp);

    // sin nada traído: dos formas, ninguna que no funcione, y lo que Nodo no hace
    await region.getByText("Todavía no hay nada del SAT que comparar").waitFor();
    await region.getByText(/de una de estas dos formas/).waitFor();
    assert.equal(await region.getByText("PDF").count(), 0);
    await region.getByRole("button", { name: "Elegir archivos" }).waitFor();
    await region.getByRole("button", { name: "Escribir los totales" }).waitFor();
    await region.getByText("No pide tu contraseña, tu CIEC ni tu e.firma").waitFor();
    assert.equal(await region.getByText(/vigente/i).count(), 0);
    let m = await medidas(page);
    assert.deepEqual(m.chicos, []);
    assert.ok(m.ancho <= m.ventana, `la página se sale de la pantalla: ${m.culpables.join(", ")}`);
    await ambos(page, `cotejo-traer-${vista.nombre}`);

    // traer varios XML a la vez: uno malo, uno de otra persona y uno con entidad externa no tiran a los demás
    await region.getByRole("button", { name: "Elegir archivos" }).click();
    const ficha = page.getByRole("dialog", { name: "Tus recibos y facturas del SAT" });
    await ficha.waitFor();
    await ficha.getByLabel("¿Hasta qué día tienen datos?").fill(`${EJ}-12-01`);
    await ficha.locator("input[type=file]").setInputFiles([
      archivo("abril.xml", xmlDeNomina({ uuid: uuid(1), fecha: `${EJ}-04-15`, gravado: 20000, isr: 3000 })),
      archivo("mayo.xml", xmlDeNomina({ uuid: uuid(2), fecha: `${EJ}-05-15`, gravado: 20000, isr: 3000 })),
      archivo("dentista.xml", xmlDeFactura({ uuid: uuid(10), fecha: `${EJ}-05-09`, total: 3000, forma: "01", emisor: "CONSULTORIO DE MENTIRA" })),
      archivo("analisis.xml", xmlDeFactura({ uuid: uuid(11), fecha: `${EJ}-06-09`, total: 4000, uso: "G03", emisor: "LABORATORIO DE MENTIRA" })),
      archivo("ajena.xml", xmlDeNomina({ uuid: uuid(5), fecha: `${EJ}-06-15`, gravado: 20000, isr: 3000, rfc: "ZZZ010101ZZZ" })),
      archivo("entidad.xml", '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4">&a;</cfdi:Comprobante>'),
      archivo("notas.txt", "no es xml"),
    ]);
    await ficha.getByText("Se guardaron 4 comprobantes").waitFor();
    const rechazados = ficha.getByRole("list", { name: "Archivos que no se pudieron leer" });
    assert.equal(await rechazados.getByRole("listitem").count(), 3);
    await rechazados.getByText("no es del RFC de tu perfil").waitFor();
    await rechazados.getByText("declaración DTD o de entidades").waitFor();
    await rechazados.getByText("no es un archivo XML").waitFor();
    assert.equal(await page.getByText(/passwd/).count(), 0, "el contenido del archivo no se repite");
    await ficha.getByRole("button", { name: "Listo" }).click();
    await ficha.waitFor({ state: "hidden" });

    // la portada: lo que el SAT no tiene, lo que no dice lo mismo y lo que aún no aparece
    await region.getByText(/Entre lo que trajiste del SAT faltan \$/).waitFor();
    const cinta = region.getByRole("list").filter({ has: page.getByText("ene", { exact: true }) }).first();
    await cinta.waitFor();
    await region.getByRole("region", { name: /Recibo del 30 de noviembre/ }).getByText("no está en tus archivos").waitFor();
    await region.getByText(/Entre lo que trajiste del SAT faltan \$/).waitFor();
    assert.equal(await region.getByText(/ese dinero no contaría/).count(), 0, "no se dice que no cuenta hasta confirmarlo");
    await region.getByRole("region", { name: /Recibo del 15 de abril/ }).getByText("no dicen lo mismo").waitFor();
    await region.getByText("Todavía no aparecen").waitFor();
    await region.getByText("Es posterior al corte del SAT: todavía no aparece").waitFor();
    await region.getByText("En efectivo").first().waitFor();
    await region.getByText("Sin clasificar").first().waitFor();
    await region.getByText(/Nodo no entra al SAT ni pide tu contraseña/).waitFor();
    m = await medidas(page);
    assert.deepEqual(m.chicos, []);
    assert.ok(m.ancho <= m.ventana, `la página se sale de la pantalla: ${m.culpables.join(", ")}`);
    await ambos(page, `cotejo-portada-${vista.nombre}`);

    // lo que Nodo dice de reglas y fuentes
    await region.getByRole("button", { name: "Ver reglas y fuentes" }).click();
    const reglas = page.getByRole("dialog", { name: "Con qué reglas se compara" });
    await reglas.getByText("Ley del ISR, artículo 151, fracción I").waitFor();
    await reglas.getByText("Por publicarse").waitFor();
    await reglas.getByRole("button", { name: "Cerrar" }).click();
    await reglas.waitFor({ state: "hidden" });

    // «Ya lo pedí» queda guardado con su fecha
    const noviembre = region.getByRole("region", { name: /Recibo del 30 de noviembre/ });
    assert.equal(await noviembre.getByRole("button", { name: "Copiar mensaje" }).count(), 0, "el mensaje al patrón espera a confirmar que tampoco está en el visor");
    await noviembre.getByRole("button", { name: "Traer su XML" }).waitFor();
    await noviembre.getByRole("button", { name: "Tampoco está en el visor" }).click();
    await noviembre.getByText("falta en el SAT").waitFor();
    await noviembre.getByRole("button", { name: "Copiar mensaje" }).waitFor();
    await captura(page, `cotejo-confirmado-${vista.nombre}`);
    await noviembre.getByRole("button", { name: "Ya lo pedí" }).click();
    await noviembre.getByText(/Ya lo pediste el 30 de|Ya lo pediste el \d+ de/).waitFor();

    // comparar el recibo: enseña cómo cambia el saldo antes de escribir en Trabajo, y se corrige con la acción de Trabajo
    await region.getByRole("region", { name: /Recibo del 15 de abril/ }).getByRole("button", { name: "Comparar el recibo" }).click();
    const recibo = page.getByRole("dialog", { name: "Recibo del 15 de abril" });
    await recibo.waitFor();
    await recibo.getByText("¿Qué dice el papel?").waitFor();
    await recibo.getByText("Se corrige tu recibo en Trabajo y queda igual que el SAT").waitFor();
    await recibo.locator(".cot-resultado strong").waitFor();
    assert.match(await recibo.locator(".cot-resultado strong").innerText(), /en vez de/);
    const botonCorregir = recibo.getByRole("button", { name: "Corregir a $3,000" });
    await botonCorregir.waitFor();
    assert.ok((await botonCorregir.boundingBox())!.height >= 43.5);
    await ambos(page, `cotejo-recibo-${vista.nombre}`);
    await botonCorregir.click();
    await recibo.waitFor({ state: "hidden" });
    await region.getByRole("region", { name: /Recibo del 15 de abril/ }).waitFor({ state: "hidden" });
    await region.getByText("Lo que se arregló").waitFor();
    await region.getByText("Corregiste tu recibo").waitFor();

    // traer el recibo que faltaba y quitar lo que sobra: lo que se arregló queda con su fecha
    await region.getByRole("button", { name: "Traer lo nuevo del SAT" }).click();
    const traer = page.getByRole("dialog", { name: "Traer lo nuevo del SAT" });
    await traer.getByRole("button", { name: "Elegir archivos" }).click();
    const ficha2 = page.getByRole("dialog", { name: "Tus recibos y facturas del SAT" });
    await ficha2.locator("input[type=file]").setInputFiles([archivo("noviembre.xml", xmlDeNomina({ uuid: uuid(3), fecha: `${EJ}-11-30`, gravado: 20000, isr: 4000 }))]);
    await ficha2.getByText("Se guardaron 1 comprobante").waitFor();
    await ficha2.getByRole("button", { name: "Listo" }).click();
    await region.getByText("Ya aparece").first().waitFor();
    // la Declaración suma lo que dejó el cotejo
    await page.getByRole("navigation", { name: "Impuestos" }).getByRole("link", { name: "Declaración", exact: true }).click();
    const decl = page.getByRole("region", { name: "Declaración" });
    await decl.waitFor();
    await decl.getByRole("button", { name: /Cómo sales/ }).click();
    await decl.getByText(/El cotejo con el SAT deja \d+ pendientes?/).waitFor();
    await decl.getByRole("link", { name: "Cotejar" }).waitFor();
    await decl.getByRole("button", { name: /Antes de enviarla/ }).click();
    await decl.getByText("Factura de CONSULTORIO DE MENTIRA").first().waitFor();
    await contexto.close();
  });

  test(`Cotejo a ${vista.nombre} px: todo cuadra y los totales del visor se escriben a mano`, async () => {
    const contexto = await entorno.contexto({ ...vista.opciones, colorScheme: "light" });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo("listo"));
    await page.waitForURL("**/");
    const imp = await sembrar(page, [{ fecha: `${EJ}-04-15`, isr: "3000.00" }, { fecha: `${EJ}-05-15`, isr: "3000.00" }]);
    await accion(page, "impuestos.registrar_deduccion", { area: imp.area, concepto: "Dentista y consultas", monto: "3000.00", fecha: `${EJ}-02-10`, comprobante: uuid(10), entra_al_tope: true, motivo });
    const region = await abrirCotejo(page, imp);

    // primero a mano: los totales no dicen recibo por recibo
    await region.getByRole("button", { name: "Escribir los totales" }).click();
    const totales = page.getByRole("dialog", { name: "Los totales del visor" });
    await totales.getByLabel("Recibos").fill("2");
    await totales.getByLabel("Lo que ganaste").fill("40000.00");
    await totales.getByLabel("Lo que te quitaron de impuestos").fill("6000.00");
    await totales.getByLabel("Fecha de corte del visor").fill(`${EJ}-12-31`);
    await totales.getByRole("button", { name: "Guardar totales" }).click();
    await region.getByText("Todo cuadra. El SAT tiene lo mismo que tú").waitFor();
    await region.getByText(/Escribiste solo los totales/).waitFor();

    // ahora con los XML: cada recibo y su factura
    await region.getByRole("button", { name: "Traer otra vez" }).click();
    await page.getByRole("dialog", { name: "Traer lo nuevo del SAT" }).getByRole("button", { name: "Elegir archivos" }).click();
    const ficha = page.getByRole("dialog", { name: "Tus recibos y facturas del SAT" });
    await ficha.locator("input[type=file]").setInputFiles([
      archivo("abril.xml", xmlDeNomina({ uuid: uuid(1), fecha: `${EJ}-04-15`, gravado: 20000, isr: 3000 })),
      archivo("mayo.xml", xmlDeNomina({ uuid: uuid(2), fecha: `${EJ}-05-15`, gravado: 20000, isr: 3000 })),
      archivo("dentista.xml", xmlDeFactura({ uuid: uuid(10), fecha: `${EJ}-02-10`, total: 3000, forma: "04", emisor: "CONSULTORIO DE MENTIRA" })),
    ]);
    await ficha.getByText("Se guardaron 3 comprobantes").waitFor();
    await ficha.getByRole("button", { name: "Listo" }).click();
    await region.getByText("Todo cuadra. El SAT tiene lo mismo que tú").waitFor();
    await region.getByText(/Los 2 recibos de \d{4} y tu factura coinciden/).waitFor();
    await region.getByText("2 de 2 cuadran").waitFor();
    await region.getByText("1 de 1 cuadran").waitFor();
    await region.getByRole("button", { name: "Seguir con la declaración" }).waitFor();
    const m = await medidas(page);
    assert.deepEqual(m.chicos, []);
    assert.ok(m.ancho <= m.ventana, `la página se sale de la pantalla: ${m.culpables.join(", ")}`);
    await ambos(page, `cotejo-listo-${vista.nombre}`);
    await region.getByRole("button", { name: "Seguir con la declaración" }).click();
    const decl = page.getByRole("region", { name: "Declaración" });
    await decl.waitFor();
    // en «Qué tan firme es» el cotejo aparece como un renglón con su botón
    await decl.getByRole("button", { name: /Cómo sales/ }).click();
    await decl.getByText("Comparado con el SAT").waitFor();
    await decl.getByRole("link", { name: "Cotejar" }).waitFor();
    await contexto.close();
  });
}
