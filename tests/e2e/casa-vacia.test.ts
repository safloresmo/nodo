import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS ?? "";
const dentroDe = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA");

for (const [nombre, width, height] of [["movil", 390, 844], ["laptop", 1280, 800], ["ancho", 1856, 1000]] as const) {
  test(`una casa con pocos datos no deja huecos ni un techo suelto (${nombre})`, async () => {
    const contexto = await entorno.contexto({ viewport: { width, height }, colorScheme: "dark" });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo("vacia"));
    await page.waitForURL("**/");
    const espacio = await espacioPersonal(page);
    const { area } = await accion<{ area: string }>(page, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "prueba" });
    const medir = async (paso: string) => {
      await page.goto(`/a/${area}`);
      await page.locator(".casa-mapa .techo").waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/casa-vacia-${paso}-${nombre}.png`, fullPage: true });
      const m = await page.evaluate(() => {
        const caja = (s: string) => document.querySelector(s)!.getBoundingClientRect();
        return {
          techo: caja(".casa-mapa .techo").width / caja(".casa-mapa .cuartos").width,
          fichas: [...document.querySelectorAll(".casa-fichas .hoja")].map((e) => Math.round(e.getBoundingClientRect().height)),
          desborde: document.documentElement.scrollWidth - innerWidth,
        };
      });
      assert.ok(m.techo > 1 && m.techo < 1.2, `${paso}: el techo cubre la casa, no más (${m.techo})`);
      assert.ok(m.desborde <= 0, `${paso}: sin desborde`);
      return m;
    };

    const vacia = await medir("sin-nada");
    await page.getByText("Todavía no hay quehaceres en tu casa.").waitFor();
    assert.ok(Math.max(...vacia.fichas) < 190, `fichas vacías bajitas: ${vacia.fichas}`);
    if (width > 1000) assert.equal(new Set(vacia.fichas).size, 1, `fichas parejas: ${vacia.fichas}`);

    // el botón de la nota amarilla se lee y los enlaces con forma de botón no van subrayados
    const contraste = await page.locator(".hoja.nota .boton").first().evaluate((e) => {
      const lienzo = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const luz = (...colores: string[]) => {
        for (const c of colores) { lienzo.fillStyle = c; lienzo.fillRect(0, 0, 1, 1); }
        const [r, g, b] = [...lienzo.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const nota = getComputedStyle(e.closest(".hoja")!).backgroundColor;
      const { color, backgroundColor } = getComputedStyle(e);
      const [x, y] = [luz(nota, backgroundColor), luz(nota, backgroundColor, color)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    });
    assert.ok(contraste >= 4.5, `el botón de la nota se lee (${contraste.toFixed(2)})`);
    assert.equal(await page.getByRole("link", { name: "Abrir el inventario" }).evaluate((e) => getComputedStyle(e).textDecorationLine), "none");

    const quehacer = (tarea: string, cuarto?: string) => accion(page, "casa.definir_quehacer", { area, tarea, cada_dias: 7, responsable: "yo", proxima: dentroDe(3), ...(cuarto ? { cuarto } : {}), motivo: "prueba" });
    await quehacer("Barrer");
    await medir("sin-cuartos");
    await page.getByText("Nada te toca por ahora. La casa va al corriente.").waitFor();
    await page.getByRole("heading", { name: "Lo que sigue" }).waitFor();
    await quehacer("Limpiar el refri", "Cocina");
    await medir("un-cuarto");
    await quehacer("Limpiar el baño", "Baño");
    await medir("dos-cuartos");
    await contexto.close();
  });
}
