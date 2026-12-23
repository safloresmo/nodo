import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// «Lo que te toca» de punta a punta con las cifras del diseño (inventadas y redondas): utilidades, despido, renuncia y la oferta.
let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1280, height: 900 } } as const;
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const ejercicio = hoy <= `${Number(hoy.slice(0, 4)) - 1}-06-29` ? Number(hoy.slice(0, 4)) - 1 : Number(hoy.slice(0, 4));

async function persona(page: Page, prefijo: string) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio: await espacioPersonal(page), nombre: "Trabajo", partes: ["turnos", "nomina"], motivo: "mi trabajo" });
  await accion(page, "trabajo.definir_empleo", { area, nombre: "Oficina", moneda: "MXN", periodo_pago: "Quincenal", ingreso: "2022-01-01", sueldo_periodo: "22500", motivo: "prueba" });
  await accion(page, "trabajo.registrar_recibo", { area, periodo_desde: "2026-12-18", periodo_hasta: "2026-12-18", fecha_pago: "2026-12-18", tipo_nomina: "extraordinaria", percepciones: [{ tipo: "002", importe: "22500.00" }], motivo: "aguinaldo ya pagado" });
  await accion(page, "trabajo.fijar_parametros_laborales", { area, ejercicio: 2026, salario_minimo: "315.04", uma: "117.31", fundamento: "decreto de ejemplo", fuente: "fuente de ejemplo", comprobado_el: "2026-12-20", motivo: "cifras de prueba" });
  return area;
}

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Lo que te toca a ${pantalla} px (${tema}): utilidades, despido, oferta y renuncia`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const area = await persona(page, `toca${pantalla === "390" ? "movil" : "escr"}${tema}`);
      const foto = async (nombre: string) => {
        await page.waitForTimeout(350);
        assert.equal(await desborde(page), 0, `${nombre} se sale de la pantalla`);
        if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/toca-${nombre}-${pantalla}-${esquema}.png`, fullPage: true });
      };

      // la entrada está en Trabajo y abre la pestaña de siempre
      await page.goto(`/a/${area}`);
      await page.getByRole("link", { name: /lo que te toca/i }).click();
      await page.waitForURL(`**/a/${area}/trabajo/toca`);
      await page.getByRole("heading", { name: "Lo que te toca", level: 1 }).waitFor();
      await page.getByRole("region", { name: /^Aguinaldo y vacaciones/ }).waitFor();
      await page.getByText("Es un estimado").waitFor();
      await foto("aguinaldo");

      // utilidades: sin datos de la empresa no hay número
      await page.getByRole("link", { name: "Utilidades", exact: true }).click();
      await page.getByText("Falta saber cuánto ganó la empresa").waitFor();
      assert.equal(await page.getByText(/\$39,850/).count(), 0);
      await page.getByText("Lo más que te puede tocar").waitFor();
      await page.getByText("Puede que no toque").waitFor();
      await foto("sin-datos");

      await page.getByRole("button", { name: "Tengo el proyecto" }).click();
      const ficha = page.getByRole("dialog", { name: "Datos del reparto" });
      await ficha.getByLabel("Lo que se reparte entre todos").fill("1600000");
      await ficha.getByLabel("Días de todos").fill("16000");
      await ficha.getByLabel("Sueldos de todos").fill("20000000");
      await ficha.getByLabel("Tus días").fill("365");
      await ficha.getByLabel("Tu sueldo del año").fill("540000");
      await foto("datos");
      await ficha.getByRole("button", { name: "Guardar datos" }).click();
      await page.getByText("$39,850", { exact: true }).first().waitFor();
      await page.getByText("$18,250").first().waitFor();
      await page.getByText("$21,600").first().waitFor();
      await page.getByText("$135,000").first().waitFor();
      await page.getByText("Falta la UMA de").waitFor();
      await foto("ptu");

      // «Ya me pagaron» anota el recibo de siempre y no se puede anotar dos veces
      await page.getByRole("button", { name: "Ya me pagaron" }).click();
      await page.getByRole("dialog", { name: "Ya me pagaron" }).getByLabel("Día del pago").fill(`${ejercicio + 1}-05-28`);
      await page.getByRole("dialog", { name: "Ya me pagaron" }).getByRole("button", { name: "Anotar el pago" }).click();
      await page.getByText(/Ya te las pagaron: \$39,850/).waitFor();
      assert.equal(await page.getByRole("button", { name: "Ya me pagaron" }).count(), 0);

      // si te vas: despido sin causa
      await page.getByRole("link", { name: "Si te vas", exact: true }).click();
      await page.getByLabel("Último día").fill("2026-12-31");
      await page.getByLabel("Entraste").fill("2022-01-01");
      await page.getByText("$240,202", { exact: true }).first().waitFor();
      await page.getByText("$180,202").first().waitFor();
      for (const cifra of ["$22,500", "$30,000", "$7,500", "$142,397", "$37,805", "$158,219"]) await page.getByText(cifra, { exact: true }).first().waitFor();
      await page.getByText(/unos \$52,790 no pagan/).waitFor();
      await page.getByText("Tienes 2 meses para reclamar").waitFor();
      await page.getByText("La Procuraduría de la Defensa del Trabajo asesora gratis").waitFor();
      await foto("despido");

      // comparar con lo que ofrecen
      await page.getByRole("button", { name: "Comparar con lo que me ofrecen" }).click();
      const oferta = page.getByRole("dialog", { name: "Lo que te ofrecen" });
      await oferta.getByLabel(/^Finiquito/).fill("60000");
      await oferta.getByLabel("Tres meses de sueldo").fill("135000");
      await oferta.getByRole("button", { name: "Comparar" }).click();
      await oferta.getByText(/Te ofrecen \$45,202 menos de lo que marca la ley/).waitFor();
      await oferta.getByText("Usaron $1,500 diarios, sin prestaciones").waitFor();
      await oferta.getByText("$7,397").waitFor();
      await oferta.getByText(/no viene la prima de antigüedad \(artículo 162\) y los tres meses van sin prestaciones \(artículos 84 y 89\)/).waitFor();
      const medida = await oferta.evaluate((d) => ({ dentro: d.scrollWidth, caja: d.clientWidth, tabla: document.querySelector(".toca-tabla")!.getBoundingClientRect().width, culpables: [...d.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > d.getBoundingClientRect().right).map((e) => e.tagName + ":" + (e.textContent ?? "").slice(0, 12)).slice(0, 5) }));
      assert.ok(medida.dentro <= medida.caja, `la ficha de la oferta no cabe a lo ancho: ${JSON.stringify(medida)}`);
      await foto("oferta");
      await oferta.getByRole("button", { name: "Cerrar" }).click();

      // renuncia
      await page.getByRole("button", { name: "Renuncio" }).click();
      await page.getByText("Finiquito, antes de impuestos").waitFor();
      await page.getByText("$60,000", { exact: true }).first().waitFor();
      await page.getByText("Al renunciar pide 15 años; llevas 5").waitFor();
      await page.getByText("Un año para reclamar", { exact: true }).first().waitFor();
      await foto("renuncia");

      // 44 px de toque en el teléfono
      if (pantalla === "390") {
        for (const b of await page.locator(".toca button:visible, .toca a:visible").all()) {
          const caja = (await b.boundingBox())!;
          assert.ok(caja.height >= 43.5, `un control mide ${caja.height} px: ${(await b.innerText()).slice(0, 30)}`);
        }
      }
      assert.deepEqual(errores, []);
      await contexto.close();
    });
  }
}

test("otra persona no ve nada de Lo que te toca", async () => {
  const duena = await (await entorno.contexto(ESCRITORIO)).newPage();
  const area = await persona(duena, "tocaduena");
  const ajena = await (await entorno.contexto(ESCRITORIO)).newPage();
  await registrarse(ajena, usuarioNuevo("tocaajena"));
  await ajena.getByRole("heading", { name: "Inicio" }).waitFor();
  await ajena.goto(`/a/${area}/trabajo/toca/si-te-vas`);
  await ajena.getByText(/no existe, no es de Trabajo o no tienes acceso/).waitFor();
  assert.equal(await ajena.getByText("$240,202").count(), 0);
});
