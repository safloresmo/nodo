import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { revisar } from "./revisar-pantalla.ts";

// «Compartir esta área como plantilla»: una persona comparte la estructura de un área con un enlace; otra la ve sin cuenta,
// la instala en su espacio, la reporta, y la primera ve la cuenta y los reportes y deja de compartirla.
// Con CAPTURAS=<carpeta> deja una imagen de cada vista a 390 y 1280 px.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const PLACAS = "ZZ-999-secreto";
const COCHE = {
  colecciones: {
    coches: { nombre: "Coches", campos: { nombre: { tipo: "texto", requerido: true, etiqueta: "Nombre" }, placas: { tipo: "texto", etiqueta: "Placas" } } },
    servicios: {
      nombre: "Servicios",
      campos: { coche: { tipo: "relacion", coleccion: "coches", etiqueta: "Coche" }, fecha: { tipo: "fecha", requerido: true, etiqueta: "Fecha" }, costo: { tipo: "dinero", moneda: "MXN", etiqueta: "Costo" } },
    },
  },
  tableros: [{ nombre: "Mi coche", bloques: [{ id: "gasto", tipo: "cifra", opciones: { coleccion: "servicios", operacion: "suma", campo: "costo", titulo: "Gastado" } }] }],
};

test("compartir un área como plantilla, verla sin cuenta, instalarla, reportarla y dejar de compartirla", async () => {
  const faltas: string[] = [];
  // quien comparte
  const ctxAna = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const ana = await ctxAna.newPage();
  await registrarse(ana, usuarioNuevo("ana"));
  await ana.waitForURL("**/");
  const armada = await accion<{ area: string; colecciones: Record<string, string> }>(ana, "nucleo.armar_area", { espacio: await espacioPersonal(ana), nombre: "Coche", definicion: COCHE, motivo: "prueba" });
  await accion(ana, "nucleo.crear_registro", { coleccion: armada.colecciones.coches, datos: { nombre: "Mi coche", placas: PLACAS }, motivo: "prueba" });

  await ana.goto("/integraciones/extensiones");
  await ana.getByRole("heading", { name: "Extensiones", level: 1 }).waitFor();
  await ana.getByRole("button", { name: "Compartir con un enlace" }).click();
  const ficha = ana.getByRole("dialog");
  const previa = ficha.getByRole("region", { name: "Lo que se compartiría" });
  await previa.getByText("Servicios").waitFor();
  await previa.getByText("Mi coche").waitFor();
  assert.equal(await ficha.getByText(PLACAS).count(), 0, "la vista previa no lleva datos");
  if (CAPTURAS) await ana.screenshot({ path: `${CAPTURAS}/plantilla-enlace-compartir-1280.png` });
  await ficha.getByRole("button", { name: "Crear enlace" }).click();
  const url = (await ana.locator(".enlace-nuevo pre").textContent())!;
  assert.match(url, /\/p\/nodo_p_[A-Za-z0-9]{40}$/);

  // quien la recibe, sin cuenta
  const ctxBeto = await entorno.contexto({ viewport: { width: 390, height: 844 } });
  const beto = await ctxBeto.newPage();
  const errores: string[] = [];
  beto.on("pageerror", (e) => errores.push(e.message));
  const llamadas: string[] = [];
  beto.on("request", (r) => new URL(r.url()).pathname.startsWith("/api/v1/") && llamadas.push(r.url()));
  await beto.goto(url);
  await beto.getByRole("heading", { level: 1, name: "Coche" }).waitFor();
  const vista = beto.getByRole("region", { name: "Lo que creará Coche" });
  await vista.getByText("Servicios").waitFor();
  await vista.getByText("Mi coche").waitFor();
  assert.equal(await beto.getByText(PLACAS).count(), 0);
  await beto.getByRole("link", { name: "Entrar para instalarla" }).waitFor();
  faltas.push(...(await revisar(beto, "plantilla sin sesión 390px")));
  if (CAPTURAS) await beto.screenshot({ path: `${CAPTURAS}/plantilla-enlace-publica-390.png`, fullPage: true });

  // se registra y vuelve a la plantilla para instalarla
  await registrarse(beto, usuarioNuevo("beto"));
  await beto.waitForURL("**/");
  await beto.goto(url);
  await beto.getByRole("button", { name: "Instalar en mi Nodo" }).waitFor();
  faltas.push(...(await revisar(beto, "plantilla con sesión 390px")));
  if (CAPTURAS) await beto.screenshot({ path: `${CAPTURAS}/plantilla-enlace-instalar-390.png`, fullPage: true });
  await beto.setViewportSize({ width: 1280, height: 900 });
  if (CAPTURAS) await beto.screenshot({ path: `${CAPTURAS}/plantilla-enlace-instalar-1280.png`, fullPage: true });
  await beto.getByRole("button", { name: "Instalar en mi Nodo" }).click();
  await beto.waitForURL("**/a/*");
  const { areas } = await accion<{ areas: { nombre: string; colecciones: { nombre: string }[] }[] }>(beto, "nucleo.listar_areas", {});
  const suya = areas.find((a) => a.nombre === "Coche")!;
  assert.deepEqual(suya.colecciones.map((c) => c.nombre).filter((n) => n !== "Notas").sort(), ["Coches", "Servicios"]);

  // reportar
  await beto.goto(url);
  await beto.getByRole("button", { name: "Reportar esta plantilla" }).click();
  const reporte = beto.getByRole("dialog");
  await reporte.getByLabel("Motivo").selectOption("datos_personales");
  await reporte.getByLabel("Qué viste (opcional)").fill("trae un nombre");
  await reporte.getByRole("button", { name: "Reportar" }).click();
  await reporte.getByText("Gracias: quien la compartió verá tu reporte").waitFor();
  assert.deepEqual(errores, []);

  // quien comparte ve la cuenta y el reporte, y deja de compartir
  await ana.reload();
  const fila = ana.locator(".compartidas .fila", { hasText: "Coche" });
  await fila.getByText("1 instalación").waitFor();
  await fila.getByText("Reporte del").waitFor();
  await fila.getByText("datos personales · trae un nombre").waitFor();
  if (CAPTURAS) await ana.screenshot({ path: `${CAPTURAS}/plantilla-enlace-lista-1280.png`, fullPage: true });
  await ana.setViewportSize({ width: 390, height: 844 });
  if (CAPTURAS) await ana.screenshot({ path: `${CAPTURAS}/plantilla-enlace-lista-390.png`, fullPage: true });
  await ana.getByRole("button", { name: "Dejar de compartir «Coche»" }).click();
  await ana.getByRole("dialog").getByRole("button", { name: "Dejar de compartir" }).click();
  await ana.getByText("Aún no compartes ninguna.").waitFor();
  await beto.goto(url);
  await beto.getByText("Esta plantilla no existe o ya no se comparte.").waitFor();
  assert.deepEqual(faltas, []);
});
