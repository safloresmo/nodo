import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function agenda(ancho: number, alto: number, movil: boolean) {
  const contexto = await entorno.contexto({ viewport: { width: ancho, height: alto }, isMobile: movil, hasTouch: movil });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("semana"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Agenda", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", {
    area,
    clave: "citas",
    nombre: "citas",
    campos: { titulo: { tipo: "texto", requerido: true, etiqueta: "Título" }, fecha: { tipo: "fecha", requerido: true, etiqueta: "Fecha" } },
    motivo: "prueba",
  });
  const hoy = new Date();
  for (const [titulo, fecha] of [["Revisión con el dentista", local(hoy)], ["Comida con la familia", local(hoy)]]) {
    await accion(page, "nucleo.crear_registro", { coleccion, datos: { titulo, fecha }, motivo: "prueba" });
  }
  const { tablero } = await accion(page, "nucleo.crear_tablero", {
    area,
    nombre: "Agenda",
    definicion: { bloques: [{ id: "semana", tipo: "calendario", ancho: 12, opciones: { titulo: "Semana", coleccion, campo_fecha: "fecha", campo_titulo: "titulo", vista: "semana" } }] },
    motivo: "prueba",
  });
  await page.goto(`/a/${area}/${tablero}`);
  return { page, contexto };
}

test("en el teléfono la semana es una lista de días y el título del evento se lee completo", async () => {
  const { page, contexto } = await agenda(390, 844, true);
  // hoy muestra además sus eventos en un panel aparte: aquí interesa el de la rejilla
  const evento = page.getByRole("button", { name: "Revisión con el dentista" }).first();
  await evento.waitFor();
  if (process.env.CAPTURA) await page.screenshot({ path: process.env.CAPTURA });
  const caja = await evento.evaluate((b) => {
    const r = b.getBoundingClientRect();
    return { ancho: r.width, alto: r.height, recortado: b.scrollWidth > b.clientWidth + 1, desborda: r.right > innerWidth };
  });
  assert.ok(caja.ancho >= 200, `ancho ${caja.ancho}`);
  assert.ok(caja.alto >= 44, `alto ${caja.alto}`);
  assert.equal(caja.recortado, false);
  assert.equal(caja.desborda, false);
  // en el teléfono solo se ven los días con algo y hoy, como filas; los demás no ocupan lugar
  const dias = await page.locator(".cal-sem-dia").evaluateAll((ds) => ds.map((d) => ({ top: Math.round(d.getBoundingClientRect().top), alto: d.getBoundingClientRect().height })));
  assert.equal(dias.length, 7);
  const visibles = dias.filter((d) => d.alto > 0).map((d) => d.top);
  assert.equal(visibles.length, 1, "solo hoy, que es el único día con eventos");
  await contexto.close();
});

test("en escritorio la semana sigue en siete columnas", async () => {
  const { page, contexto } = await agenda(1280, 900, false);
  await page.getByRole("button", { name: "Revisión con el dentista" }).first().waitFor();
  const tops = await page.locator(".cal-sem-dia").evaluateAll((ds) => ds.map((d) => Math.round(d.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 1);
  await contexto.close();
});

test("los aros del calendario van a paso parejo en un tablero ancho y en el teléfono", async () => {
  for (const [ancho, alto, movil] of [[1280, 900, false], [390, 844, true]] as const) {
    const { page, contexto } = await agenda(ancho, alto, movil);
    await page.getByRole("button", { name: "Mes", exact: true }).click();
    const aros = page.locator(".cal-anillos i");
    await page.locator(".cal-anillos").waitFor();
    // solo los aros que se ven dentro de la tira: los de las orillas se recortan
    const xs = await aros.evaluateAll((l) => {
      const caja = l[0]!.parentElement!.getBoundingClientRect();
      return l.map((e) => e.getBoundingClientRect()).filter((r) => r.left >= caja.left && r.right <= caja.right).map((r) => r.left);
    });
    assert.ok(xs.length >= 10, `se ven ${xs.length} aros a ${ancho}`);
    const pasos = xs.slice(1).map((x, i) => Math.round(x - xs[i]!));
    assert.ok(pasos.every((p) => p >= 24 && p <= 30), `paso de los aros a ${ancho}: ${pasos.join(", ")}`);
    if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/aros-${ancho}.png` });
    await contexto.close();
  }
});
