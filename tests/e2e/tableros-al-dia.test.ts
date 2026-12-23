import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Un área hecha con una versión anterior recibe sola sus pestañas nuevas al abrir la app, sin tocar el menú, y una segunda carga
// con la misma versión no vuelve a llamar a las acciones. Lo editado y lo archivado por la persona se respeta.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

async function sql<T = any>(texto: string, params: unknown[] = []): Promise<T[]> {
  const admin = await entorno.base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
}
const nombres = async (area: string) => (await sql("select name from dashboards where area_id = $1 and visible order by name", [area])).map((r) => r.name as string);

async function hasta<T>(que: () => Promise<T | false>, mensaje: string): Promise<T> {
  for (let i = 0; i < 80; i++) {
    const r = await que();
    if (r !== false) return r;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(mensaje);
}

test("un área vieja recibe sola sus pestañas nuevas, respeta lo editado y lo archivado, y la segunda carga no llama a nada", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("aldia"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "impuestos.crear_impuestos", { espacio, nombre: "Impuestos", motivo: "prueba" });
  const completos = await nombres(area);
  assert.ok(completos.includes("Declaración") && completos.includes("Documentos") && completos.includes("Este año"));

  // un área de antes: le faltan dos pestañas, una de las que sí tiene la editó la persona y otra la archivó
  await sql("delete from dashboards where area_id = $1 and name = 'Declaración'", [area]);
  await sql("update dashboards set definition = jsonb_set(definition, '{bloques}', '[]'), version = version + 1 where area_id = $1 and name = 'Este año'", [area]);
  await sql("update dashboards set visible = false, version = version + 1 where area_id = $1 and name = 'Documentos'", [area]);
  await sql("delete from dashboards where area_id = $1 and name = 'Cotejo'", [area]);

  const llamadas: string[] = [];
  page.on("request", (r) => /\/acciones\/[a-z]+\.actualizar_/.test(r.url()) && llamadas.push(r.url().split("/").pop()!));
  await page.goto("/");
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  // sin tocar el menú: llegan solas
  await hasta(async () => (await nombres(area)).includes("Declaración") && (await nombres(area)).includes("Cotejo"), "las pestañas nuevas no llegaron solas");
  const despues = await nombres(area);
  assert.deepEqual(despues.filter((n) => n.includes("(nuevo)")), [], "sin copia «(nuevo)»");
  assert.ok(!despues.includes("Documentos"), "lo archivado no vuelve");
  assert.equal((await sql("select count(*)::int as n from dashboards where area_id = $1 and name = 'Documentos'", [area]))[0].n, 1);
  assert.equal((await sql("select jsonb_array_length(definition -> 'bloques') as n from dashboards where area_id = $1 and name = 'Este año'", [area]))[0].n, 0, "lo editado se respeta");
  assert.ok(llamadas.length >= 1);
  assert.ok(llamadas.every((l) => l === "impuestos.actualizar_impuestos"));

  // la segunda carga, con la misma versión de la app, no llama a las acciones
  llamadas.length = 0;
  await page.reload();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.waitForTimeout(6000);
  assert.deepEqual(llamadas, []);
  await contexto.close();
});

test("sin conexión no se pone nada al día", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("aldia"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { area } = await accion<{ area: string }>(page, "impuestos.crear_impuestos", { espacio: await espacioPersonal(page), nombre: "Impuestos", motivo: "prueba" });
  await sql("delete from dashboards where area_id = $1 and name = 'Declaración'", [area]);
  const llamadas: string[] = [];
  page.on("request", (r) => /\/acciones\/[a-z]+\.actualizar_/.test(r.url()) && llamadas.push(r.url()));
  await page.goto("/");
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await contexto.setOffline(true);
  await page.waitForTimeout(6000);
  assert.deepEqual(llamadas, []);
  assert.ok(!(await nombres(area)).includes("Declaración"));
  await contexto.close();
});
