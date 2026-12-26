import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const movil = { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true } as const;
const capturas = process.env.CAPTURAS;
const sinDesborde = (page: import("playwright-core").Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const alto = (page: import("playwright-core").Page) => page.locator(".pagina").evaluate((e) => Math.round(e.getBoundingClientRect().height));

test("el índice lleva a cada página y atrás vuelve", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("ana"));
  await page.waitForURL("**/");
  await page.goto("/integraciones");
  await page.getByRole("heading", { name: "Integraciones", level: 1 }).waitFor();
  await page.getByRole("button", { name: "Crear llave" }).waitFor();
  await page.getByRole("link", { name: /Mis llaves \(0\)/ }).waitFor();

  // los tres grupos y el buscador
  for (const [grupo, h1] of [["Asistentes", "Asistentes"], ["Programación", "Programación"]]) {
    await page.goto("/integraciones");
    await page.getByRole("link", { name: new RegExp(`^${grupo}`) }).click();
    await page.getByRole("heading", { name: h1!, level: 1 }).waitFor();
    await page.locator("#contenido").getByRole("link", { name: "Volver a Integraciones" }).click();
    await page.getByRole("heading", { name: "Integraciones", level: 1 }).waitFor();
  }
  // las aplicaciones van a la vista en el índice, a un toque
  for (const nombre of ["Widgets", "Enlaces públicos", "Webhooks", "Extensiones", "Librería de APIs", "API y servidor"]) await page.getByRole("link", { name: new RegExp(`^${nombre}`) }).waitFor();
  await page.getByLabel("Buscar por nombre").fill("cursor");
  await page.getByRole("link", { name: /^Cursor/ }).click();
  await page.getByRole("heading", { name: "Cursor", level: 1 }).waitFor();

  const paginas: [string, string][] = [
    ["/integraciones/asistentes/claude", "Claude y Claude Duet"],
    ["/integraciones/asistentes/muse", "Muse (Meta)"],
    ["/integraciones/programacion/codex", "Codex"],
    ["/integraciones/widgets", "Widgets"],
    ["/integraciones/enlaces", "Enlaces públicos"],
    ["/integraciones/webhooks", "Webhooks"],
    ["/integraciones/extensiones", "Extensiones"],
    ["/integraciones/servicios", "Librería de APIs"],
    ["/integraciones/api", "API y servidor"],
    ["/integraciones/llaves", "Mis llaves"],
  ];
  for (const [ruta, h1] of paginas) {
    await page.goto(ruta);
    await page.getByRole("heading", { name: h1, level: 1 }).waitFor();
    assert.equal(await page.title(), `${h1} · nodo`, ruta);
    await page.locator("#contenido").getByRole("link", { name: "Volver a Integraciones" }).click();
    await page.waitForURL("**/integraciones");
  }
  await ctx.close();
});

test("las direcciones viejas siguen funcionando y un id desconocido lo dice", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("beto"));
  await page.waitForURL("**/");

  await page.goto("/integraciones#avanzado");
  await page.waitForURL("**/integraciones/llaves");
  for (const ancla of ["asistentes", "programacion", "aplicaciones"]) {
    await page.goto(`/integraciones#${ancla}`);
    await page.getByRole("heading", { name: "Integraciones", level: 1 }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/integraciones");
  }
  await page.goto("/integraciones?conexion=error&servicio=hevy&mensaje=" + encodeURIComponent("Hevy no concedió la autorización (access_denied)."));
  await page.waitForURL("**/integraciones/servicios**");
  await page.getByRole("alert").filter({ hasText: "Hevy no concedió la autorización" }).waitFor();

  for (const ruta of ["/integraciones/asistentes/no-existe", "/integraciones/programacion/no-existe"]) {
    await page.goto(ruta);
    await page.getByRole("heading", { name: "No encontramos esa integración", level: 1 }).waitFor();
    await page.getByRole("link", { name: "Ver todas las integraciones" }).click();
    await page.getByRole("heading", { name: "Integraciones", level: 1 }).waitFor();
  }
  await ctx.close();
});

test("Muse: el mensaje se copia sin llave y la llave se crea con su nombre puesto", async () => {
  const ctx = await entorno.contexto();
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: entorno.url });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("carla"));
  await page.waitForURL("**/");
  await accion(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "prueba" });
  await page.goto("/integraciones/asistentes/muse");
  await page.getByText("Aún no se ha probado con Nodo").waitFor();
  assert.ok((await page.getByRole("link", { name: /Ayuda de Meta/ }).getAttribute("href"))!.startsWith("https://www.meta.com/help/superintelligence/"));

  await page.getByRole("button", { name: "Copiar mensaje para Muse" }).click();
  await page.getByText("Mensaje copiado").waitFor();
  const mensaje = await page.evaluate(() => navigator.clipboard.readText());
  for (const texto of [`${entorno.url}/mcp`, "Nodo", "Streamable HTTP", "OAuth", "Authorization: Bearer", "quien_soy", "ventana segura"]) assert.ok(mensaje.includes(texto), texto);
  assert.ok(!/nodo_[A-Za-z0-9]{10}/.test(mensaje), "el mensaje no lleva ninguna llave");

  // la llave: nombre puesto, ninguna área elegida
  await page.getByRole("button", { name: "Crear llave para Muse" }).click();
  const ficha = page.getByRole("dialog");
  assert.equal(await ficha.getByLabel("Nombre").inputValue(), "Muse");
  assert.equal(await ficha.getByLabel("Casa · ").inputValue(), "", "ninguna área viene elegida");
  assert.equal(await ficha.getByRole("button", { name: "Crear llave" }).isDisabled(), true);
  await ficha.getByLabel("Casa · ").selectOption("leer");
  await ficha.getByRole("button", { name: "Crear llave" }).click();
  const token = await ficha.getByLabel("Llave «Muse»").inputValue();
  assert.match(token, /^nodo_/);
  await ficha.getByText("nunca en el chat").waitFor();
  await page.mouse.click(2, 2);
  assert.equal(await ficha.isVisible(), true, "tocar fuera no cierra la llave sin confirmar");
  await ficha.getByRole("button", { name: "Ya la guardé" }).click();
  assert.equal(await page.getByLabel(/Llave «Muse»/).count(), 0, "la llave no se vuelve a mostrar");

  // comprobar: aún sin usar; después de usarla, la página lo ve
  await page.getByText("Todavía no se ha usado.").waitFor();
  const res = await fetch(`${entorno.url}/api/v1/acciones/nucleo.quien_soy`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" });
  assert.equal(res.status, 200);
  await page.getByRole("button", { name: "Revisar de nuevo" }).click();
  await page.getByText(/Se usó por última vez/).waitFor();
  await ctx.close();
});

test("a 390 px, desde el índice se crea una llave en un solo diálogo, se copia y se encuentra; se abre, se cambia y se guarda", async () => {
  const ctx = await entorno.contexto(movil);
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: entorno.url });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("dora"));
  await page.waitForURL("**/");
  const { area } = await accion(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "prueba" });
  for (const n of ["uno", "dos", "tres", "cuatro"]) await accion(page, "nucleo.crear_llave", { nombre: n, areas: [{ area, nivel: "leer" }] });

  await page.goto("/integraciones");
  await page.getByRole("link", { name: /Mis llaves \(4\)/ }).waitFor();
  assert.ok(await sinDesborde(page), "el índice no desborda");
  const botones = await page.locator(".botones-llaves .boton").evaluateAll((bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }));
  assert.deepEqual(botones[0], botones[1], "los dos botones, en la misma fila y del mismo alto");
  assert.ok(botones[0]![1]! >= 44);
  const altoIndice = await alto(page);

  await page.getByRole("button", { name: "Crear llave" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByLabel("Nombre").fill("quinta");
  await ficha.getByLabel("Casa · ").selectOption("leer");
  assert.equal(await ficha.getByLabel("Días que vale").isVisible(), false, "caducidad y crear áreas van plegados");
  await ficha.getByRole("button", { name: "Crear llave" }).click();
  const token = await ficha.getByLabel("Llave «quinta»").inputValue();
  await ficha.getByRole("button", { name: "Copiar llave" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), token);
  await ficha.getByRole("heading", { name: "Siguiente paso" }).waitFor();
  assert.ok(await sinDesborde(page), "la llave creada no desborda");
  await ficha.getByRole("button", { name: "Ya la guardé" }).click();

  await page.getByRole("link", { name: /Mis llaves \(5\)/ }).click();
  await page.getByRole("link", { name: "Abrir «quinta»" }).waitFor();
  assert.ok(await sinDesborde(page), "Mis llaves no desborda");
  const altoLlaves = await alto(page);

  // abrirla, cambiar su nivel, guardar y volver
  await page.getByRole("link", { name: "Abrir «quinta»" }).click();
  await page.getByLabel("Casa · ").selectOption("datos");
  await Promise.all([page.waitForResponse((r) => r.url().includes("/acciones/nucleo.editar_llave") && r.ok()), page.getByRole("button", { name: "Guardar", exact: true }).click()]);
  await page.getByText("Cambios guardados", { exact: false }).waitFor();
  assert.equal(await page.getByLabel("Casa · ").inputValue(), "datos");
  await page.getByRole("link", { name: "Volver a Mis llaves" }).first().click();
  await page.getByRole("link", { name: "Abrir «quinta»" }).waitFor();
  if (capturas) await import("node:fs/promises").then((fs) => fs.writeFile(`${capturas}/alturas.txt`, `indice ${altoIndice}px\nmis llaves (5) ${altoLlaves}px\n`));
  await ctx.close();
});

for (const esquema of ["light", "dark"] as const) {
  test(`a 390 px y con tema ${esquema === "light" ? "claro" : "oscuro"} el índice, Muse y una página caben`, async () => {
    const ctx = await entorno.contexto({ ...movil, colorScheme: esquema });
    const page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`tema${esquema}`));
    await page.waitForURL("**/");
    for (const [ruta, h1, nombre] of [["/integraciones", "Integraciones", "indice"], ["/integraciones/asistentes/muse", "Muse (Meta)", "muse"], ["/integraciones/asistentes/grok", "Grok y Grok Bot", "grok"], ["/integraciones/llaves", "Mis llaves", "llaves"]] as const) {
      await page.goto(ruta);
      await page.getByRole("heading", { name: h1, level: 1 }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.tema), esquema === "light" ? "claro" : "oscuro");
      assert.ok(await sinDesborde(page), `${ruta} no desborda`);
      const chicos = await page.locator("#contenido a.boton, #contenido button.boton, #contenido .renglon-enlace").evaluateAll((es) => es.filter((e) => e.getBoundingClientRect().height < 44 && e.getBoundingClientRect().height > 0).length);
      assert.equal(chicos, 0, `${ruta}: controles de menos de 44 px`);
      if (capturas) await page.screenshot({ path: `${capturas}/${nombre}-${esquema}.png`, fullPage: true });
    }
    await ctx.close();
  });
}

test("el explorador de la API busca, copia, prueba una lectura y pide confirmar una escritura", async () => {
  const ctx = await entorno.contexto();
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  const page = await ctx.newPage();
  await page.setViewportSize(movil.viewport);
  await registrarse(page, usuarioNuevo("eva"));
  await page.waitForURL("**/");
  await page.goto("/integraciones/api");
  await page.getByLabel("Buscar una acción").fill("listar_areas");
  const lectura = page.locator("#accion-nucleo\\.listar_areas");
  await lectura.waitFor();
  await lectura.locator("summary").click();
  assert.ok(await sinDesborde(page));
  await lectura.getByRole("button", { name: "Copiar curl" }).click();
  await page.getByText("curl copiado").waitFor();
  await lectura.getByRole("button", { name: "Probar" }).click();
  await lectura.locator(".api-respuesta pre").waitFor();
  assert.ok(await sinDesborde(page));

  await page.getByLabel("Buscar una acción").fill("anotar_gasto");
  const escritura = page.locator(".api-accion:not(#accion-nucleo\\.listar_areas)").first();
  await escritura.locator("summary").click();
  await escritura.getByRole("button", { name: "Probar" }).click();
  await page.getByRole("alertdialog").waitFor();
  assert.equal(await escritura.locator(".api-respuesta").count(), 0);
  await page.getByRole("button", { name: "Cancelar" }).click();
  // el enlace a una acción la abre
  await page.goto("/integraciones/api#accion-nucleo.listar_areas");
  await page.locator("#accion-nucleo\\.listar_areas[open]").waitFor();
  await ctx.close();
});

test("webhooks en el teléfono: elegir colecciones, ver la guía de la firma y que el formulario avise del error", async () => {
  const ctx = await entorno.contexto(movil);
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("wanda"));
  await page.waitForURL("**/");
  const { espacios } = await accion<{ espacios: { espacio: string; tipo: string }[] }>(page, "nucleo.listar_espacios", {});
  const { area } = await accion(page, "nucleo.crear_area", { espacio: espacios.find((e) => e.tipo === "personal")!.espacio, nombre: "Casa", motivo: "prueba" });
  for (const [clave, nombre] of [["super", "Súper"], ["libros", "Libros"]]) await accion(page, "nucleo.crear_coleccion", { area, clave, nombre, campos: { cosa: { tipo: "texto" } }, motivo: "prueba" });

  await page.goto("/integraciones/webhooks");
  await page.getByRole("heading", { name: "Webhooks", level: 1 }).waitFor();
  await page.getByText("Qué recibe tu servidor y cómo comprobar la firma").click();
  await page.getByText("registro.creado | registro.cambiado").waitFor();
  for (const evento of ["tarea.hecha | cargo.pagado", "sincronizacion.fallo"]) await page.getByText(evento).first().waitFor();
  assert.ok(await sinDesborde(page), "la guía no desborda a 390px");

  await page.getByRole("button", { name: "Nuevo webhook" }).click();
  const dialogo = page.getByRole("dialog");
  for (const nombre of ["Tarea hecha", "Cargo pagado", "Falló una sincronización"]) {
    const casilla = dialogo.getByRole("checkbox", { name: nombre });
    await casilla.check();
    assert.equal(await casilla.isChecked(), true, `${nombre} se puede marcar`);
  }
  await dialogo.getByLabel("Área").selectOption({ value: area });
  await dialogo.getByLabel("Nombre").fill("Mi servidor");
  await dialogo.getByRole("checkbox", { name: "Libros" }).check();
  const marca = await dialogo.getByRole("checkbox", { name: "Libros" }).boundingBox();
  const fila = await dialogo.locator("label.casilla", { hasText: "Libros" }).boundingBox();
  assert.ok(marca!.width <= 24 && marca!.x - fila!.x < 12, "la casilla va a la izquierda de su texto, no a todo el ancho");
  assert.ok(fila!.height >= 44 - 1, "la fila de la casilla mide 44 px");
  // el entorno de pruebas no trae la clave de conexiones: crear dice por qué en vez de fallar callado (el envío real se prueba en el worker)
  await dialogo.getByLabel("Dirección").fill("https://127.0.0.1/nodo");
  await dialogo.getByRole("button", { name: "Crear webhook" }).click();
  await dialogo.getByRole("alert").waitFor();
  assert.ok(await sinDesborde(page), "el formulario no desborda a 390px");
  await ctx.close();
});

test("en el teléfono el volver dice «Integraciones» completo mientras el título de arriba no se ve", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("atras"));
  await page.waitForURL("**/");
  await page.goto("/integraciones/widgets");
  const atras = page.locator(".barra-superior .atras");
  await atras.waitFor();
  assert.match(await atras.innerText(), /Integraciones/);
  const [visible, total] = await atras.evaluate((e) => [e.clientWidth, e.scrollWidth]);
  assert.ok(total <= visible, `el volver se corta: ${total} de ${visible} px`);
  await contexto.close();
});

test("en escritorio el texto de una integración no pasa de una línea cómoda", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 800 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("ancho"));
  await page.waitForURL("**/");
  await page.goto("/integraciones/homeassistant");
  const p = page.locator(".pagina-int > p.gris").first();
  await p.waitFor();
  const [ancho, letra] = await p.evaluate((e) => [e.getBoundingClientRect().width, parseFloat(getComputedStyle(e).fontSize)]);
  assert.ok(ancho <= letra * 50, `el párrafo mide ${Math.round(ancho)} px`);
  await contexto.close();
});
