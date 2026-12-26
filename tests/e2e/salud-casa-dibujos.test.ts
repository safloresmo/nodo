import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const dia = (n: number) => new Intl.DateTimeFormat("en-CA").format(new Date(Date.now() + n * 86_400_000));
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const VISTAS = [
  { ancho: 1280, opciones: { viewport: { width: 1280, height: 900 } } },
  { ancho: 390, opciones: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
] as const;

for (const v of VISTAS) {
  test(`salud: cada pantalla dibuja sus datos y nada se sale (${v.ancho})`, async () => {
    const page = await (await entorno.contexto(v.opciones)).newPage();
    await registrarse(page, usuarioNuevo("dibujos"));
    await page.waitForURL("**/");
    const s = await accion<{ area: string; colecciones: Record<string, string> }>(page, "salud.crear_salud", { espacio: await espacioPersonal(page), motivo: "prueba" });
    const crear = (coleccion: string, datos: unknown[]) => Promise.all(datos.map((d) => accion(page, "nucleo.crear_registro", { coleccion, datos: d, motivo: "prueba" })));
    await crear(s.colecciones.pesajes!, [0, 1, 2, 3].map((i) => ({ fecha: dia(-21 + i * 7), kilos: 82 - i }))); 
    await crear(s.colecciones.metas!, [{ tipo: "peso", valor: 75, inicio: 82 }]);
    await crear(s.colecciones.agenda!, [{ fecha: dia(3), que: "Dentista", tipo: "Cita médica", hora: "17:00", hecho: false }]);
    await crear(s.colecciones.habitos!, [{ dia: dia(0), agua: true, sueno: false }, { dia: dia(-1), agua: true, sueno: true }]);
    await accion(page, "salud.registrar_entreno", { area: s.area, fecha: dia(0), actividad: "Empuje", tipo: "Fuerza", ejercicios: [{ nombre: "Press de banca", series: [{ peso_kg: 60, repeticiones: 8 }] }], minutos: 50, motivo: "prueba" });
    await accion(page, "salud.registrar_comidas", { area: s.area, fecha: dia(0), comidas: [{ momento: "Comida", descripcion: "Pollo", calorias: 600, proteina: 40, carbohidratos: 50, grasa: 10 }], motivo: "prueba" });

    const abrir = async (ruta: string, sel: string) => {
      await page.goto(`/a/${s.area}/salud/${ruta}`);
      await page.locator(sel).first().waitFor();
      assert.ok((await desborde(page)) <= 1, `${ruta}: la página se sale ${await desborde(page)} px`);
    };
    await abrir("hoy", ".sal-arco");
    assert.equal(await page.locator(".sal-hojas > *").count(), 7, "siete hojas parejas, con el botiquín y los gastos, tras la losa del peso");
    if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/salud-hoy-${v.ancho}.png`, fullPage: true });
    await abrir("peso", ".sal-bascula");
    // la carátula va del inicio a la meta, y la aguja está en lo avanzado 
    assert.deepEqual(await page.locator(".sal-bascula .sb-valor").allTextContents(), ["82.0", "75.0"]);
    const r = await accion<{ peso: { meta: { avance: number } } }>(page, "salud.resumen_salud", { area: s.area });
    assert.equal(await page.locator(".sal-bascula .sb-avance").getAttribute("stroke-dasharray"), `${r.peso.meta.avance} 101`);
    await abrir("entrenos", ".sal-barra-dib");
    assert.ok((await page.locator(".sal-barra-dib .sbr-disco").count()) >= 2, "la barra trae discos para 60 kg");
    await page.locator(".sal-semana li[data-hecho]").first().waitFor();
    assert.equal(await page.locator(".sal-semana li[data-hecho]").count(), 1, "hoy tiene entreno");
    await abrir("alimentacion", ".sal-plato");
    await abrir("habitos", ".sal-tira");
    assert.equal(await page.locator(".sal-tira").first().locator("i").count(), v.ancho === 1280 ? 30 : 14);
    await abrir("agenda", ".sal-calendario");
    assert.equal((await page.locator(".sal-calendario .sc-dia").textContent())?.trim(), String(Number(dia(3).slice(8))));
    // el plato con objetivo: borde de meta y comida a su medida; pasado del objetivo, en rojo
    const meta = await accion<{ registro: string; version: number }>(page, "nucleo.crear_registro", { coleccion: s.colecciones.metas!, datos: { tipo: "calorias", valor: 2000 }, motivo: "prueba" });
    await abrir("alimentacion", ".sal-plato .sp-meta");
    assert.equal(await page.locator(".sal-plato .sp-comida[data-pasado]").count(), 0);
    const radio = Number(await page.locator(".sal-plato .sp-comida").getAttribute("r"));
    assert.ok(Math.abs(radio - 58 * Math.sqrt(600 / 2000)) < 0.5, `la comida mide ${radio}`);
    await accion(page, "nucleo.cambiar_registro", { coleccion: s.colecciones.metas!, registro: meta.registro, version: meta.version, campos: { valor: 500 }, motivo: "prueba" });
    await page.reload();
    await page.locator(".sal-plato .sp-comida[data-pasado]").waitFor();
    if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/plato-pasado-${v.ancho}.png` });
    // con los importes ocultos ni la báscula ni la barra dicen cantidades
    await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
    await page.goto(`/a/${s.area}/salud/peso`);
    await page.locator(".sal-bascula").waitFor();
    assert.equal(await page.locator(".sal-bascula .sb-valor, .sal-bascula .sb-aguja, .sal-bascula .sb-avance").count(), 0, "la báscula queda sin aguja ni cifras");
    await page.goto(`/a/${s.area}/salud/entrenos`);
    await page.locator(".sal-barra-dib").waitFor();
    assert.equal(await page.locator(".sal-barra-dib .sbr-disco, .sal-barra-dib .sbr-peso, .sal-barra-total").count(), 0, "la barra queda sin discos ni cifras");
  });

  test(`casa: la casa, la canasta y la balanza dicen lo mismo que el texto (${v.ancho})`, async () => {
    const page = await (await entorno.contexto(v.opciones)).newPage();
    await registrarse(page, usuarioNuevo("casadib"));
    await page.waitForURL("**/");
    const k = await accion<{ area: string; colecciones: Record<string, string> }>(page, "casa.crear_casa", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "prueba" });
    for (const [tarea, cuarto, n] of [["Trapear", "Sala", -2], ["Sacar la basura", "Cocina", 0], ["Regar", "Patio", 5]] as const) await accion(page, "casa.definir_quehacer", { area: k.area, tarea, cada_dias: 3, responsable: "yo", proxima: dia(n), cuarto, motivo: "prueba" });
    await accion(page, "nucleo.crear_registro", { coleccion: k.colecciones.super!, datos: { cosa: "Leche", cantidad: "2 litros" }, motivo: "prueba" });
    await page.goto(`/a/${k.area}`);
    const mapa = page.locator(".casa-mapa");
    await mapa.locator(".cuarto").first().waitFor();
    assert.equal(await mapa.locator(".cuarto").count(), 3);
    assert.ok(await mapa.getByRole("button", { name: /^Sala.*atrasado/ }).count(), "la sala va atrasada");
    assert.equal(await mapa.locator(".cuarto[data-atrasado]", { hasText: "Patio" }).count(), 0, "el patio va al corriente");
    // tocar un cuarto filtra «Hacer ahora»
    await mapa.getByRole("button", { name: /^Sala/ }).click();
    const ahora = page.locator(".casa-ahora");
    assert.equal(await ahora.locator(".casa-urgencia > li").count(), 1);
    await ahora.getByRole("button", { name: "Ver todos" }).click();
    assert.equal(await ahora.locator(".casa-urgencia > li").count(), 2, "sala y cocina");
    await page.locator(".casa-canasta").waitFor();
    assert.ok((await desborde(page)) <= 1, `la página se sale ${await desborde(page)} px`);
    // sin gastos, una sola hoja con la balanza que invita
    await page.getByRole("link", { name: "Dinero de la casa" }).click();
    await page.locator(".casa-vacio-hoja .casa-balanza").waitFor();
    assert.equal(await page.locator(".hoja").count(), 1, "una sola hoja, no seis");
    assert.ok((await desborde(page)) <= 1);
  });
}
