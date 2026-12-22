import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { revisar } from "./revisar-pantalla.ts";

// La página pública de una cuenta entre amigos (/c/<token>) sin sesión, a 390 y 1280 px, en claro y oscuro.
// Con CAPTURAS=<carpeta> deja una imagen de cada vista.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const VISTAS = [{ ancho: 1280, alto: 900 }, { ancho: 390, alto: 844 }] as const;

async function ponerTema(page: Page, tema: "claro" | "oscuro") {
  await page.evaluate((t) => { document.documentElement.dataset.tema = t; }, tema);
}

/** Una cuenta con $6,000 de gastos entre cuatro: Diego debe $1,000 a Mariana y $500 a Celia, y Bruno $1,500 a Mariana. */
async function crearCuenta(page: Page, area: string, nombre: string, extra: { nota?: string } = {}) {
  await accion(page, "finanzas.crear_cuenta_de_amigos", { area, nombre, tu_nombre: "Mariana", amigos: ["Bruno", "Celia", "Diego"], desde: "2026-12-18", hasta: "2026-12-20", ...extra, motivo: "preparo" });
  await accion(page, "finanzas.anotar_gasto_de_amigos", { area, grupo: nombre, concepto: "Casa en la playa", monto: "4000", division: "igual", anotar: false, fecha: "2026-12-19", motivo: "preparo" });
  await accion(page, "finanzas.anotar_gasto_de_amigos", { area, grupo: nombre, concepto: "Súper <b>x</b>", monto: "2000", division: "igual", pago: "Celia", anotar: false, fecha: "2026-12-19", motivo: "preparo" });
  return (await accion(page, "finanzas.compartir_cuenta_de_amigos", { area, grupo: nombre, motivo: "comparto" })).token as string;
}

test("Cuenta pública: sin sesión, elegir nombre, avisar, a mano y enlace falso", async () => {
  const dueno = await entorno.contexto();
  const admin = await dueno.newPage();
  await registrarse(admin, usuarioNuevo("cuentapub"));
  await admin.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(admin, "finanzas.crear_finanzas", { espacio: await espacioPersonal(admin), nombre: "Finanzas", motivo: "mis cuentas" });
  const area = f.area as string;
  const faltas: string[] = [];

  let i = 0;
  for (const tema of ["claro", "oscuro"] as const) {
    for (const v of VISTAS) {
      const token = await crearCuenta(admin, area, `Viaje ${++i}`, { nota: "Cena <i>juntos</i> el sábado" });
      // contexto limpio: nada de sesión ni cookies, y nada que le pregunte a /api/
      const ctx = await entorno.contexto({ viewport: { width: v.ancho, height: v.alto } });
      const page = await ctx.newPage();
      const api: string[] = [];
      const datos: string[] = [];
      page.on("request", (r) => {
        const u = new URL(r.url());
        if (u.pathname.startsWith("/api/")) api.push(u.pathname);
        if (u.pathname.endsWith("/datos")) datos.push(r.postData() ?? "");
      });
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      await page.goto(`/c/${token}`);
      await ponerTema(page, tema);
      const donde = `${tema} ${v.ancho}px`;
      const foto = (n: string) => CAPTURAS && page.screenshot({ path: `${CAPTURAS}/cuenta-publica-${n}-${v.ancho}-${tema}.png`, fullPage: true });

      // sin nombre elegido: el resumen y la invitación
      await page.getByRole("heading", { level: 1, name: `Viaje ${i}` }).waitFor();
      await page.getByText("Mariana te compartió la cuenta. 18 al 20 de diciembre.").waitFor();
      await page.getByText("Toca tu nombre para ver lo que te toca.").waitFor();
      await page.getByText("Casa en la playa").waitFor();
      // el texto de la nota y del concepto es texto: nunca marcas
      await page.getByText("Cena <i>juntos</i> el sábado").waitFor();
      await page.getByText("Súper <b>x</b>").waitFor();
      assert.equal(await page.locator("main b:text-is('x'), main i").count(), 0, "las marcas escritas no se vuelven marcas");
      faltas.push(...(await revisar(page, `sin nombre ${donde}`)));
      await foto("sin-nombre");

      // con nombre
      await page.getByRole("button", { name: "Diego" }).click();
      await page.getByText("Diego, te toca pagar $1,500").waitFor();
      await page.getByText("En dos pagos y quedan todos a mano.").waitFor();
      await page.getByRole("heading", { name: "A Mariana" }).waitFor();
      await page.getByRole("heading", { name: "A Celia" }).waitFor();
      await page.getByText("$4,000 entre cuatro").waitFor();
      assert.equal(await page.getByRole("button", { name: "Diego" }).getAttribute("aria-pressed"), "true");
      faltas.push(...(await revisar(page, `con nombre ${donde}`)));
      await foto("con-nombre");

      // «Ocultar datos sensibles» tapa montos y nombres
      await page.getByRole("button", { name: /Ocultar datos sensibles/ }).first().click();
      await page.getByRole("button", { name: "Entendido" }).click({ timeout: 1500 }).catch(() => {});
      assert.equal(await page.getByText("$1,500").count(), 0, "los montos se tapan");
      assert.equal(await page.getByText("Mariana", { exact: false }).count(), 0, "los nombres se tapan");
      await foto("oculto");
      await page.getByRole("button", { name: /Mostrar datos/ }).first().click();
      await page.getByText("Diego, te toca pagar $1,500").waitFor();

      // Ya le pagué: solo { de, a }, y se queda en «esperando»
      const envios: string[] = [];
      page.on("request", (r) => r.url().endsWith("/avisar") && envios.push(r.postData() ?? ""));
      const antes = datos.length;
      await page.getByRole("button", { name: "Ya le pagué" }).first().click();
      await page.getByRole("button", { name: "Avisaste: esperando a que lo confirme" }).waitFor();
      assert.equal(envios.length, 1);
      assert.deepEqual(Object.keys(JSON.parse(envios[0]!)).sort(), ["a", "de"]);
      assert.ok(datos.length > antes && datos.slice(antes).every((d) => !d.includes('"abierta":true')), "recargar no cuenta otra apertura");
      assert.equal(await page.getByRole("button", { name: "Ya le pagué" }).count(), 1, "el otro pago sigue por avisar");
      faltas.push(...(await revisar(page, `aviso ${donde}`)));
      await foto("aviso");
      await page.reload();
      await page.getByRole("button", { name: "Diego" }).click();
      await page.getByRole("button", { name: "Avisaste: esperando a que lo confirme" }).waitFor();

      assert.deepEqual(api, [], "la página nunca llama a /api/");
      assert.deepEqual(await ctx.cookies(), [], "ni pone cookies");
      assert.deepEqual(errores, []);
      await ctx.close();
    }
  }

  // a mano
  const tokenMano = await crearCuenta(admin, area, "Viaje a mano");
  for (const [de, a] of [["Bruno", "yo"], ["Diego", "yo"], ["Diego", "Celia"]]) await accion(admin, "finanzas.anotar_pago_de_amigos", { area, grupo: "Viaje a mano", de, a, anotar: false, motivo: "preparo" });
  // enlace que no existe
  for (const v of VISTAS) {
    const ctx = await entorno.contexto({ viewport: { width: v.ancho, height: v.alto } });
    const page = await ctx.newPage();
    await page.goto(`/c/${tokenMano}`);
    await page.getByText("Todos a mano. Gracias por pagar").waitFor();
    faltas.push(...(await revisar(page, `a mano ${v.ancho}px`)));
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/cuenta-publica-a-mano-${v.ancho}-claro.png`, fullPage: true });
    await page.goto(`/c/nodo_c_${"a".repeat(40)}`);
    await page.getByText("Este enlace no existe o ya no abre. Pídele a quien te lo mandó uno nuevo.").waitFor();
    faltas.push(...(await revisar(page, `no existe ${v.ancho}px`)));
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/cuenta-publica-no-existe-${v.ancho}-claro.png`, fullPage: true });
    await ctx.close();
  }
  assert.deepEqual(faltas, []);
});
