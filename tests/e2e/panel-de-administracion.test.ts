import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { CLAVE, type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

/** Una cuenta que ya hizo `n` cambios en un área con un nombre que el panel nunca debe mostrar. */
async function cuenta(prefijo: string, area: string, n: number) {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  const usuario = usuarioNuevo(prefijo);
  await registrarse(page, usuario);
  await page.waitForURL("**/");
  if (n > 0) {
    const a = await accion(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: area, motivo: "prueba" });
    const { coleccion } = await accion(page, "nucleo.crear_coleccion", { area: a.area, clave: "cosas", nombre: "Cosas", campos: { texto: { tipo: "texto", etiqueta: "Texto" } }, motivo: "prueba" });
    for (let i = 2; i < n; i++) await accion(page, "nucleo.crear_registro", { coleccion, datos: { texto: `dato ${i}` }, motivo: "prueba" });
  }
  return { ctx, page, usuario };
}

async function sinDesborde(page: Page, donde: string) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const { ancho, vista } = await page.evaluate(() => ({ ancho: document.documentElement.scrollWidth, vista: window.innerWidth }));
  assert.ok(ancho <= vista, `${donde}: la página se desborda (${ancho} > ${vista})`);
}

test("el panel muestra cifras y orden correctos, y solo a quien administra", async () => {
  const ana = await cuenta("ana", "Zona-Secreta-Ana", 6);
  const beto = await cuenta("beto", "Zona-Secreta-Beto", 3);
  const caro = await cuenta("caro", "", 0);
  const admin = await entorno.base.admin();
  try {
    await admin.query("update profiles set is_operator = true where username = $1", [ana.usuario]);
    // Caro se registró hace 40 días y nunca volvió: sin sesión ni cambios
    await admin.query("update profiles set created_at = now() - interval '40 days' where username = $1", [caro.usuario]);
    await admin.query(`delete from auth.session where "userId"::text = (select user_id::text from profiles where username = $1)`, [caro.usuario]);
  } finally {
    await admin.end();
  }

  const page = ana.page;
  await page.goto("/yo");
  await page.getByRole("link", { name: "Administrar" }).click();
  await page.waitForURL("**/yo/operador");
  assert.equal(await page.getByRole("link", { name: "Operador", exact: true }).count(), 0);
  await page.getByRole("heading", { name: "Uso de Nodo" }).waitFor();
  const panel = page.locator(".panel-uso");
  await panel.getByRole("heading", { name: "3 cuentas" }).waitFor();
  const cifra = (etiqueta: string) => panel.locator(".uso-cifra").filter({ hasText: etiqueta }).first();
  assert.match(await cifra("Cuentas").innerText(), /3\s+1 sin estrenar/);
  // Caro se registró hace 40 días: fuera de los 30 y 7 días, dentro de los anteriores
  assert.match(await cifra("Nuevas").innerText(), /2\s+1 más que los 30 días anteriores$/);
  assert.match(await cifra("Activas hoy").innerText(), /2/);
  assert.match(await cifra("Activas en 30 días").innerText(), /2\s+67 % del total/);
  assert.match(await cifra("Vuelven").innerText(), /\d/);
  assert.match(await cifra("Cambios").innerText(), /\d+\s+\d+ más que los 30 días anteriores$/);
  // sin nada en el periodo anterior, la comparación no lleva porcentaje
  assert.ok(!/%/.test(await cifra("Cambios").innerText()));
  // dos cuentas con un tipo de área: no se da la cifra
  const areas = panel.locator(".uso-barras li");
  assert.equal(await areas.count(), 1);
  assert.match(await areas.first().innerText(), /menos de 3/);
  assert.ok(!/\d/.test((await areas.first().innerText()).replace("menos de 3", "")));

  // uso reciente: quienes cambiaron hoy primero, la que nunca volvió al final
  const nombres = () => panel.locator(".uso-nombre").evaluateAll((l) => l.map((e) => e.querySelector("span")!.textContent));
  const todas = await nombres();
  assert.equal(todas.length, 3);
  assert.equal(todas[2], caro.usuario);
  assert.match(await panel.locator(".uso-tabla tbody tr").nth(2).innerText(), /Aún no la usa/);
  assert.match(await panel.locator(".uso-tabla tbody tr").first().innerText(), /Hoy/);
  await panel.getByLabel("Ordenar por").selectOption("cambios");
  assert.deepEqual((await nombres()).slice(0, 2), [ana.usuario, beto.usuario]);
  await panel.getByLabel("Ordenar por").selectOption("registro");
  assert.equal((await nombres())[2], caro.usuario);
  assert.equal(await panel.getByLabel("Buscar cuenta").count(), 0);

  // selector de la gráfica
  const boton = (n: string) => panel.getByRole("button", { name: n, exact: true });
  assert.equal(await boton("Cambios").getAttribute("aria-pressed"), "true");
  assert.equal(await panel.locator("caption", { hasText: "Cambios por día, últimos 30 días" }).count(), 1);
  await boton("Personas").click();
  assert.equal(await boton("Personas").getAttribute("aria-pressed"), "true");
  assert.equal(await boton("Cambios").getAttribute("aria-pressed"), "false");
  assert.equal(await panel.locator("caption", { hasText: "Personas por día" }).count(), 1);
  await boton("Cuentas en total").click();
  assert.equal(await panel.locator("caption", { hasText: "Cuentas en total por día" }).count(), 1);

  // el periodo se cambia, se recuerda al recargar y la comparación habla de los días elegidos
  await boton("7 días").click();
  await panel.locator("caption", { hasText: "últimos 7 días" }).waitFor({ state: "attached" });
  assert.equal(await panel.locator("caption", { hasText: "últimos 7 días" }).locator("xpath=ancestor::table//tbody/tr").count(), 7);
  assert.match(await cifra("Nuevas").innerText(), /2 más que los 7 días anteriores$/);
  await page.reload();
  await panel.getByRole("heading", { name: "3 cuentas" }).waitFor();
  assert.equal(await boton("7 días").getAttribute("aria-pressed"), "true");
  assert.match(await cifra("Activas en 7 días").innerText(), /2/);
  await boton("90 días").click();
  await panel.getByText("Activas en 90 días").waitFor();
  assert.match(await cifra("Nuevas").innerText(), /3 más que los 90 días anteriores$/);
  await boton("30 días").click();
  await panel.getByText("Activas en 30 días").waitFor();

  // nada de lo que guarda otra persona
  const html = await panel.innerHTML();
  assert.ok(!/Zona-Secreta/.test(html) && !/@ejemplo\.test/.test(html));
  const pagina = await page.content();
  assert.ok(!pagina.includes("Zona-Secreta-Beto") && !pagina.includes(`${beto.usuario}@ejemplo.test`));
  assert.match(await panel.innerText(), /Solo ves cuentas, conteos y fechas: nunca correos, direcciones IP, nombres de áreas ni lo que guarda cada persona\./);

  // una cuenta normal no ve la pestaña y la acción le dice sin_permiso
  await beto.page.goto("/yo");
  await beto.page.getByRole("heading", { name: "Tu cuenta" }).waitFor();
  assert.equal(await beto.page.getByRole("link", { name: "Administrar" }).count(), 0);
  await beto.page.goto("/yo/operador");
  await beto.page.waitForLoadState("networkidle");
  assert.equal(await beto.page.locator(".panel-uso").count(), 0);
  assert.equal(await beto.page.getByText("Uso de Nodo").count(), 0);
  const res = await beto.page.request.post("/api/v1/acciones/nucleo.uso_de_la_instalacion", { data: { dias: 30 } });
  assert.equal(res.status() >= 400, true);
  assert.match(JSON.stringify(await res.json()), /sin_permiso/);

  // una llave, ni siquiera la de la operadora
  const a = await accion(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: "Para la llave", motivo: "prueba" });
  const { token } = await accion(page, "nucleo.crear_llave", { nombre: "panel", areas: [{ area: a.area, nivel: "datos" }] });
  const conLlave = await fetch(`${entorno.url}/api/v1/acciones/nucleo.uso_de_la_instalacion`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ dias: 30 }) });
  assert.notEqual(conLlave.status, 200);
  assert.ok(!/cuentas/.test(await conLlave.text()));

  // 390 y 1280 px, en ambos temas
  for (const ancho of [390, 1280]) {
    await page.setViewportSize({ width: ancho, height: 900 });
    for (const tema of ["claro", "oscuro"]) {
      await page.goto("/yo/operador");
      await page.evaluate((t) => { document.documentElement.dataset.tema = t; }, tema);
      await panel.getByRole("heading", { name: /cuentas$/ }).waitFor();
      await sinDesborde(page, `${ancho} px, tema ${tema}`);
    }
  }
  await Promise.all([ana.ctx.close(), beto.ctx.close(), caro.ctx.close()]);

  // en un teléfono (puntero táctil) los controles miden 44 px
  const tel = await entorno.contexto({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });
  const movil = await tel.newPage();
  await movil.goto("/entrar");
  await movil.getByLabel("Correo").fill(`${ana.usuario}@ejemplo.test`);
  await movil.getByLabel("Contraseña").fill(CLAVE);
  await movil.getByRole("button", { name: "Entrar", exact: true }).click();
  await movil.waitForURL("**/");
  await movil.goto("/yo/operador");
  await movil.getByRole("heading", { name: /cuentas$/ }).waitFor();
  for (const b of await movil.locator(".panel-uso").getByRole("button").all()) assert.ok((await b.boundingBox())!.height >= 43.5, "botón de menos de 44 px");
  await tel.close();
});

const NOMBRES = ["Mariana de la Cruz Hernández", "Beto Salas", "Carolina Ibarra", "Diego Montes", "Elena Quiroz", "Fabián Rueda", "Gloria Navarro", "Héctor Lozano", "Inés Paredes", "Joaquín Soto", "Lucía Vera"];

// Una docena de cuentas inventadas con actividad variada; con CAPTURAS=<carpeta> deja además las capturas.
test("quince cuentas: buscar, ordenar, estados y sin desborde", async () => {
  const carpeta = process.env.CAPTURAS;
  const ana = await cuenta("ana", "Zona-Privada", 6);
  const otras: Awaited<ReturnType<typeof cuenta>>[] = [];
  for (const [i, n] of [9, 3, 1, 0, 14, 0, 2, 5, 0, 4, 7].entries()) otras.push(await cuenta(`persona${i}`, `Privada ${i}`, n));
  const u = (i: number) => otras[i]!.usuario;
  const admin = await entorno.base.admin();
  try {
    await admin.query("update profiles set is_operator = true, name = 'Ana Beltrán' where username = $1", [ana.usuario]);
    for (const [i, nombre] of NOMBRES.entries()) await admin.query("update profiles set name = $2 where username = $1", [u(i), nombre]);
    const sinSesion = (i: number[]) => admin.query(`delete from auth.session where "userId"::text in (select user_id::text from profiles where username = any($1))`, [i.map(u)]);
    // actividad repartida por los últimos 80 días, a mano y con llaves
    const area = async (usuario: string, modulo: string) =>
      (await admin.query("insert into areas (workspace_id, module, name) select id, $2, 'Sembrada' from workspaces where owner_id = (select user_id from profiles where username = $1) returning id, workspace_id", [usuario, modulo])).rows[0];
    const hecho = async (usuario: string, a: { id: string; workspace_id: string }, hace: number, veces: number, llave: string | null = null) => {
      for (let k = 0; k < veces; k++)
        await admin.query("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason, at, key_id) values ($1, $2, (select user_id from profiles where username = $3), 'create', 'record', $2, 'prueba', now() - ($4 || ' days')::interval - ($5 || ' minutes')::interval, $6)", [a.workspace_id, a.id, usuario, hace, k, llave]);
    };
    const modulos = ["finanzas", "salud", "trabajo", "casa", "proyectos", "finanzas", "finanzas", "deseados", "casa", "casa"];
    for (const [i, m] of modulos.entries()) await area(u(i), m);
    const pasado = async (i: number, dias: number[]) => {
      const a = (await admin.query("select a.id, a.workspace_id from areas a join workspaces w on w.id = a.workspace_id where w.owner_id = (select user_id from profiles where username = $1) limit 1", [u(i)])).rows[0];
      for (const d of dias) await hecho(u(i), a, d, 1 + (d % 4));
    };
    const llave = (await admin.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) select user_id, 'Llave', 'llave', 'x', 'nd' from profiles where username = $1 returning id", [u(0)])).rows[0].id;
    const ar0 = (await admin.query("select a.id, a.workspace_id from areas a join workspaces w on w.id = a.workspace_id where w.owner_id = (select user_id from profiles where username = $1) limit 1", [u(0)])).rows[0];
    for (const d of [0, 1, 4, 6, 10, 18, 33, 52]) await hecho(u(0), ar0, d, 3 + d, llave);
    await pasado(0, [1, 2, 3, 5, 8, 9, 12, 20, 33, 41, 47, 60, 75]);
    await pasado(1, [2, 6, 7, 31, 35, 70]);
    await pasado(4, [0, 1, 2, 3, 4, 5, 6, 10, 11, 29, 34, 36]);
    await pasado(7, [4, 40, 45, 50]);
    await pasado(9, [3, 9, 15, 38, 62]);
    // Diego se registró hace 45 días y nunca la usó; Fabián, hace 12; Inés solo estuvo hace 50 días
    await admin.query("delete from ledger where actor_user_id in (select user_id from profiles where username = any($1))", [[u(3), u(5), u(8)]]);
    await pasado(8, [50, 55]);
    await admin.query("update profiles set created_at = now() - interval '45 days' where username = $1", [u(3)]);
    await admin.query("update profiles set created_at = now() - interval '12 days' where username = $1", [u(5)]);
    await admin.query("update profiles set created_at = now() - interval '70 days' where username = $1", [u(8)]);
    await admin.query("update profiles set created_at = now() - interval '25 days' where username = $1", [u(4)]);
    await admin.query("update profiles set created_at = now() - interval '60 days' where username = $1", [u(1)]);
    await sinSesion([3, 5, 8]);
    await admin.query("update profiles set deletion_requested_at = now() where username = $1", [u(6)]);
    for (const [tipo, estado, hace] of [["enviar_resumen", "failed", 2], ["enviar_resumen", "failed", 5], ["avisar_push", "failed", 9], ["enviar_resumen", "pending", 0]] as const) {
      await admin.query("insert into jobs (kind, user_id, key, state, finished_at) values ($1, (select user_id from profiles where username = $2), $3, $4, now() - ($5 || ' days')::interval)", [tipo, u(0), `k${hace}${tipo}`, estado, hace]);
    }
  } finally {
    await admin.end();
  }
  await accion(ana.page, "nucleo.crear_codigo_de_registro", { dias: 7, usos: 3 });

  const page = ana.page;
  await page.goto("/yo/operador");
  const panel = page.locator(".panel-uso");
  await panel.getByRole("heading", { name: "15 cuentas" }).waitFor();
  const nombres = () => panel.locator(".uso-nombre").evaluateAll((l) => l.map((e) => e.querySelector("span")!.textContent));
  assert.equal((await nombres()).length, 15);
  assert.match(await panel.innerText(), /Ningún trabajo|enviar_resumen/);
  assert.match(await panel.locator(".uso-barras").innerText(), /Finanzas\s+3 cuentas/);
  assert.match(await panel.locator(".uso-barras").innerText(), /Salud\s+menos de 3/);

  // estados de cada cuenta
  const fila = (nombre: string) => panel.locator(".uso-tabla tbody tr").filter({ hasText: nombre });
  assert.match(await fila("Diego Montes").innerText(), /Sin estrenar/);
  assert.ok(!/Inactiva/.test(await fila("Diego Montes").innerText()));
  assert.match(await fila("Fabián Rueda").innerText(), /Nueva/);
  assert.match(await fila("Gloria Navarro").innerText(), /Pidió borrarse/);
  assert.match(await fila("Inés Paredes").innerText(), /Inactiva hace más de 30 días/);

  // buscar por nombre o por usuario
  await panel.getByLabel("Buscar cuenta").fill("quiroz");
  assert.deepEqual(await nombres(), ["Elena Quiroz"]);
  await panel.getByLabel("Buscar cuenta").fill(u(10));
  assert.deepEqual(await nombres(), ["Lucía Vera"]);
  await panel.getByLabel("Buscar cuenta").fill("zzz");
  await panel.getByText("Ninguna cuenta coincide con la búsqueda.").waitFor();
  await panel.getByLabel("Buscar cuenta").fill("");

  // ordenar
  await panel.getByLabel("Ordenar por").selectOption("cambios");
  const porCambios = await nombres();
  assert.equal(porCambios[0], "Elena Quiroz");
  await panel.getByLabel("Ordenar por").selectOption("registro");
  assert.equal((await nombres())[14], "Inés Paredes");
  await panel.getByLabel("Ordenar por").selectOption("uso");
  assert.ok((await nombres()).slice(-3).includes("Diego Montes"));

  for (const ancho of [390, 1280]) {
    await page.setViewportSize({ width: ancho, height: 900 });
    for (const tema of ["claro", "oscuro"]) {
      await page.goto("/yo/operador");
      await page.evaluate((t) => { document.documentElement.dataset.tema = t; }, tema);
      await panel.getByRole("heading", { name: "15 cuentas" }).waitFor();
      await sinDesborde(page, `${ancho} px, tema ${tema}`);
      if (carpeta) {
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
        await page.screenshot({ path: `${carpeta}/panel-${ancho}-${tema}.png`, fullPage: true });
      }
      // ningún texto se sale de su caja en la tabla
      const salido = await page.evaluate(() => [...document.querySelectorAll(".panel-uso *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow === "visible" && e.clientWidth > 0 && !e.closest("svg, thead, .oculto-a-la-vista")).map((e) => `${e.tagName}.${e.className} ${e.textContent?.slice(0, 40)}`));
      assert.deepEqual(salido, [], `${ancho} px, tema ${tema}: algo se sale de su caja`);
    }
  }
  await ana.ctx.close();
  for (const o of otras) await o.ctx.close();
});

test("pedir acceso desde la entrada llega al panel, y el enlace que se da abre la cuenta", async () => {
  const jefa = await cuenta("jefa", "", 0);
  const admin = await entorno.base.admin();
  try {
    await admin.query("update profiles set is_operator = true where username = $1", [jefa.usuario]);
  } finally {
    await admin.end();
  }
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto("/entrar");
  await page.getByRole("link", { name: "Solicitar acceso" }).click();
  await page.getByLabel("Nombre").fill("Lola Prueba");
  await page.getByLabel("Correo").fill("lola.prueba@ejemplo.test");
  await page.getByLabel("Para qué la quieres (opcional)").fill("Para llevar los gastos de mi casa");
  await sinDesborde(page, "solicitar acceso");
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/pedir-390.png` });
  await page.getByRole("button", { name: "Enviar solicitud" }).click();
  await page.getByRole("heading", { name: "Solicitud enviada" }).waitFor();

  const panel = jefa.page;
  await panel.goto("/yo/operador");
  const hoja = panel.getByRole("region", { name: "Solicitudes de acceso" });
  await hoja.getByText("Lola Prueba").waitFor();
  await hoja.getByText(/Sin responder/).waitFor();
  if (process.env.CAPTURAS) await panel.screenshot({ path: `${process.env.CAPTURAS}/panel-antes.png` });
  await hoja.getByRole("button", { name: "Dar acceso" }).click();
  const enlace = await hoja.getByLabel("Enlace para crear su cuenta").inputValue();
  const correo = decodeURIComponent((await hoja.getByRole("link", { name: "Escribirle" }).getAttribute("href"))!);
  assert.ok(correo.startsWith("mailto:lola.prueba@ejemplo.test?") && correo.includes(enlace), correo);
  for (const ancho of [390, 1280]) {
    await panel.setViewportSize({ width: ancho, height: 900 });
    await sinDesborde(panel, `solicitudes a ${ancho}`);
    if (process.env.CAPTURAS) await panel.screenshot({ path: `${process.env.CAPTURAS}/panel-${ancho}.png` });
  }

  await page.goto(enlace);
  await page.getByLabel("Nombre", { exact: true }).fill("Lola");
  await page.getByLabel("Nombre de usuario").fill(usuarioNuevo("lola"));
  await page.getByLabel("Correo").fill("lola.prueba@ejemplo.test");
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await page.waitForURL("**/");
  await panel.reload();
  await hoja.getByText(/Ya creó su cuenta/).waitFor();
  await hoja.getByRole("button", { name: "Quitar" }).click();
  await panel.getByRole("dialog").getByRole("button", { name: "Quitar" }).click();
  await hoja.getByText("Nadie ha pedido acceso").waitFor();
});
