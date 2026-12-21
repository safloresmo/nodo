import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { CLAVE, type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** El código de 6 dígitos de una app de verificación (RFC 6238: SHA-1, 30 s), a partir de la clave en base 32. */
function codigoDe(clave: string): string {
  let bits = "";
  for (const c of clave.replace(/[\s=]/g, "").toUpperCase()) bits += ALFABETO.indexOf(c).toString(2).padStart(5, "0");
  const llave = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", llave).update(contador).digest();
  const o = h[19]! & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, "0");
}

/** «Acceso de soporte» viene abierta en escritorio y plegada en teléfono: se abre solo si hace falta. */
async function abrirSoporte(page: Page) {
  const seccion = page.locator("details", { hasText: "Acceso de soporte" });
  if (!(await seccion.evaluate((d: HTMLDetailsElement) => d.open))) await seccion.locator("summary").click();
}

const correoDe = (usuario: string) => `${usuario}@ejemplo.test`;

async function entrar(page: Page, usuario: string) {
  await page.goto("/entrar");
  await page.getByLabel("Correo").fill(correoDe(usuario));
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
}

async function salir(page: Page) {
  await page.goto("/yo");
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await page.waitForURL("**/entrar");
}

async function nuevaPersona(prefijo: string) {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  const usuario = usuarioNuevo(prefijo);
  await registrarse(page, usuario);
  await page.waitForURL("**/");
  return { contexto, page, usuario };
}

test("verificación en dos pasos: activar, entrar con código y con un código de respaldo", async () => {
  const { contexto, page, usuario } = await nuevaPersona("dos");
  await page.goto("/yo/seguridad");
  await page.getByRole("button", { name: "Activar verificación en dos pasos" }).click();
  const d = page.getByRole("dialog", { name: "Activar verificación en dos pasos" });
  await d.getByLabel("Contraseña").fill(CLAVE);
  await d.getByRole("button", { name: "Continuar" }).click();

  const escanear = page.getByRole("dialog", { name: /Agrega Nodo/ });
  await escanear.getByRole("img", { name: /Código QR/ }).waitFor();
  const clave = (await escanear.locator(".clave-manual").innerText()).replace(/\s/g, "");
  assert.match(clave, /^[A-Z2-7]{16,}$/);
  // un código malo no la activa
  await escanear.getByLabel("Código de 6 dígitos").fill("000000");
  await escanear.getByRole("button", { name: "Verificar y activar" }).click();
  await escanear.getByRole("alert").waitFor();
  await escanear.getByLabel("Código de 6 dígitos").fill(codigoDe(clave));
  await escanear.getByRole("button", { name: "Verificar y activar" }).click();

  const respaldo = page.getByRole("dialog", { name: "Tus códigos de respaldo" });
  await respaldo.getByRole("button", { name: "Ya los guardé" }).waitFor();
  const codigos = await respaldo.getByRole("list", { name: "Códigos de respaldo" }).locator("code").allInnerTexts();
  assert.ok(codigos.length >= 5, JSON.stringify(codigos));
  await respaldo.getByRole("button", { name: "Descargar" }).waitFor();
  await respaldo.getByRole("button", { name: "Ya los guardé" }).click();
  await page.getByRole("heading", { name: /Verificación en dos pasos/ }).getByText("Activada").waitFor();

  // con contraseña, ahora pide código
  await salir(page);
  await entrar(page, usuario);
  await page.getByLabel("Código de verificación").fill(codigoDe(clave));
  await page.getByRole("button", { name: "Verificar" }).click();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();

  // y si no tiene la app a mano, un código de respaldo (que sirve una sola vez)
  await salir(page);
  await entrar(page, usuario);
  await page.getByRole("button", { name: "Usar un código de respaldo" }).click();
  await page.getByLabel("Código de respaldo").fill(codigos[0]!);
  await page.getByRole("button", { name: "Verificar" }).click();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await salir(page);
  await entrar(page, usuario);
  await page.getByRole("button", { name: "Usar un código de respaldo" }).click();
  await page.getByLabel("Código de respaldo").fill(codigos[0]!);
  await page.getByRole("button", { name: "Verificar" }).click();
  await page.getByRole("alert").getByText(/respaldo no sirve/).waitFor();

  // desactivar pide la contraseña y deja entrar sin código
  await page.getByRole("button", { name: "Volver" }).click();
  await page.getByLabel("Correo").fill(correoDe(usuario));
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByLabel("Código de verificación").fill(codigoDe(clave));
  await page.getByRole("button", { name: "Verificar" }).click();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.goto("/yo/seguridad");
  await page.getByRole("button", { name: "Desactivar", exact: true }).click();
  const des = page.getByRole("dialog", { name: /Desactivar/ });
  await des.getByLabel("Contraseña").fill("no-es-la-clave-123");
  await des.getByRole("button", { name: "Desactivar" }).click();
  await des.getByRole("alert").waitFor();
  await des.getByLabel("Contraseña").fill(CLAVE);
  await des.getByRole("button", { name: "Desactivar" }).click();
  await page.getByRole("heading", { name: /Verificación en dos pasos/ }).getByText("Desactivada").waitFor();
  await contexto.close();
});

test("cerrar las demás sesiones deja solo esta", async () => {
  const { contexto, page, usuario } = await nuevaPersona("ses");
  const otro = await entorno.contexto();
  const otraPagina = await otro.newPage();
  await entrar(otraPagina, usuario);
  await otraPagina.getByRole("heading", { name: "Inicio" }).waitFor();

  await page.goto("/yo/seguridad");
  const sesiones = page.getByRole("region", { name: "Sesiones abiertas" });
  await sesiones.locator(".fila-sesion").nth(1).waitFor();
  assert.equal(await sesiones.locator(".fila-sesion").count(), 2);
  assert.equal(await sesiones.getByText("Este dispositivo").count(), 1);
  await sesiones.getByRole("button", { name: "Cerrar las demás sesiones" }).click();
  await page.getByRole("dialog", { name: "Cerrar las demás sesiones" }).getByRole("button", { name: "Cerrar las demás" }).click();
  await page.locator(".aviso.ver").getByText("Se cerraron las demás sesiones").waitFor();
  await sesiones.getByRole("button", { name: "Cerrar las demás sesiones" }).waitFor({ state: "detached" });
  assert.equal(await sesiones.locator(".fila-sesion").count(), 1);

  // la otra ya no tiene sesión
  await otraPagina.reload();
  await otraPagina.waitForURL("**/entrar**");
  await Promise.all([contexto.close(), otro.close()]);
});

test("exportar: se pide, se prepara, se baja una sola vez y pide confirmar si la sesión es vieja", async () => {
  const { contexto, page, usuario } = await nuevaPersona("exp");
  await page.goto("/yo/datos");
  await page.getByText("Todavía no has pedido ninguna exportación.").waitFor();
  await page.getByRole("button", { name: "Pedir exportación" }).click();
  await page.getByText(/Preparándose/).first().waitFor();
  // mientras se prepara no se puede pedir otra, y la pantalla sigue usable
  assert.equal(await page.getByRole("button", { name: "Preparando…" }).isDisabled(), true);

  await entorno.trabajos();
  const bajar = page.getByRole("button", { name: "Descargar", exact: true });
  await bajar.waitFor({ timeout: 15_000 });

  // la sesión se hizo vieja: pide la contraseña y entonces baja
  const admin = await entorno.base.admin();
  try {
    await admin.query('update auth.session set "createdAt" = now() - interval \'2 hours\' where "userId"::text = (select id::text from auth."user" where email = $1)', [correoDe(usuario)]);
  } finally {
    await admin.end();
  }
  await bajar.click();
  const conf = page.getByRole("dialog", { name: "Confirma que eres tú" });
  await conf.getByLabel("Correo").fill(correoDe(usuario));
  await conf.getByLabel("Contraseña").fill(CLAVE);
  const descarga = page.waitForEvent("download");
  await conf.getByRole("button", { name: "Confirmar" }).click();
  const archivo = await descarga;
  assert.match(archivo.suggestedFilename(), /^nodo-datos-\d{4}-\d{2}-\d{2}\.zip$/);
  const ruta = await archivo.path();
  assert.equal((await readFile(ruta)).subarray(0, 2).toString(), "PK");

  await page.getByText(/Ya la descargaste/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Descargar", exact: true }).count(), 0);
  // la segunda vez ya no hay nada que bajar
  const { exportaciones } = await accion(page, "nucleo.ver_mis_exportaciones", {});
  const otra = await page.request.post(`/api/v1/exportaciones/${exportaciones[0].exportacion}/descargar`, { data: {} });
  assert.equal(otra.status(), 404);
  await contexto.close();
});

test("borrar la cuenta: obliga a elegir por cada espacio compartido y se puede cancelar al volver a entrar", async () => {
  const ana = await nuevaPersona("ana");
  const beto = await nuevaPersona("beto");
  const { espacio } = await accion(ana.page, "nucleo.crear_espacio", { nombre: "Hogar" });
  const admin = await entorno.base.admin();
  try {
    await admin.query("insert into memberships (workspace_id, user_id, role) select $1, user_id, 'admin' from profiles where username = $2", [espacio, beto.usuario]);
  } finally {
    await admin.end();
  }

  await ana.page.goto("/yo/datos");
  await ana.page.getByRole("button", { name: "Revisar y borrar mi cuenta" }).click();
  const d = ana.page.getByRole("dialog", { name: "Borrar mi cuenta" });
  await d.getByText(/Tienes 30 días para cambiar de opinión/).waitFor();
  await d.getByText(/«Hogar», compartido con 1 persona/).waitFor();
  await d.getByText(/Persona eliminada/).first().waitFor();
  // sin elegir no se puede seguir
  assert.equal(await d.getByRole("button", { name: "Continuar" }).isDisabled(), true);
  await d.getByLabel("Pasar la propiedad a otra persona").check();
  await d.getByLabel("Nueva persona dueña").selectOption({ index: 0 });
  await d.getByRole("button", { name: "Continuar" }).click();

  const frase = `borrar la cuenta de ${ana.usuario}`;
  const confirmar = ana.page.getByRole("dialog", { name: "Confirma el borrado" });
  assert.equal(await confirmar.getByRole("button", { name: "Borrar mi cuenta" }).isDisabled(), true);
  await confirmar.getByLabel(/Escribe «/).fill("borrar la cuenta");
  assert.equal(await confirmar.getByRole("button", { name: "Borrar mi cuenta" }).isDisabled(), true);
  await confirmar.getByLabel(/Escribe «/).fill(frase);
  await confirmar.getByRole("button", { name: "Borrar mi cuenta" }).click();
  await ana.page.waitForURL("**/entrar");

  // el espacio pasó a Beto
  const c = await entorno.base.admin();
  try {
    const dueno = (await c.query("select p.username from workspaces w join profiles p on p.user_id = w.owner_id where w.id = $1", [espacio])).rows[0].username;
    assert.equal(dueno, beto.usuario);
  } finally {
    await c.end();
  }

  // al volver a entrar solo hay una pantalla: cancelar
  await entrar(ana.page, ana.usuario);
  await ana.page.getByRole("heading", { name: /Tu cuenta se borrará el/ }).waitFor();
  assert.equal(await ana.page.getByRole("navigation", { name: "Principal" }).count(), 0);
  await ana.page.getByRole("button", { name: "Cancelar el borrado" }).click();
  await ana.page.getByRole("heading", { name: "Inicio" }).waitFor();
  await Promise.all([ana.contexto.close(), beto.contexto.close()]);
});

test("soporte: la dueña concede, la operadora abre la sesión y ve la franja, la dueña ve el registro y revoca a media sesión", async () => {
  const ana = await nuevaPersona("duena");
  const dani = await nuevaPersona("oper");
  const admin = await entorno.base.admin();
  try {
    await admin.query("update profiles set is_operator = true where username = $1", [dani.usuario]);
  } finally {
    await admin.end();
  }
  const espacio = await espacioPersonal(ana.page);
  const { area } = await accion(ana.page, "nucleo.crear_area", { espacio, nombre: "Casa", modulo: "casa", motivo: "prueba" });
  const { coleccion } = await accion(ana.page, "nucleo.crear_coleccion", { area, clave: "super", nombre: "súper", campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" } }, motivo: "prueba" });
  await accion(ana.page, "nucleo.crear_registro", { coleccion, datos: { cosa: "leche de almendra" }, motivo: "prueba" });

  // la operadora sin concesión no tiene nada que abrir y no ve la franja
  await dani.page.goto("/yo/operador");
  await dani.page.getByText("Nadie te ha dado acceso por ahora.").waitFor();
  assert.equal(await dani.page.getByRole("region", { name: "Modo soporte" }).count(), 0);

  // Ana concede el acceso a su área Casa
  await ana.page.goto("/yo");
  await abrirSoporte(ana.page);
  await ana.page.getByRole("button", { name: "Dejar que soporte me ayude" }).click();
  const d = ana.page.getByRole("dialog", { name: "Dejar que soporte me ayude" });
  const valor = await d.locator("option", { hasText: "Un área: Casa" }).getAttribute("value");
  await d.getByLabel("Qué puede ver").selectOption(valor!);
  assert.equal(await d.getByLabel("Por cuánto tiempo").inputValue(), "24");
  await d.getByRole("button", { name: "Conceder acceso" }).click();
  await ana.page.getByText(/Vigente · vence/).waitFor();

  // Dani abre una sesión con motivo y ve la franja en toda la aplicación
  await dani.page.reload();
  await dani.page.getByRole("button", { name: "Abrir sesión" }).first().click();
  const abrir = dani.page.getByRole("dialog", { name: "Abrir una sesión de soporte" });
  await abrir.getByLabel("Motivo").fill("ayuda con el súper");
  await abrir.getByRole("button", { name: "Abrir sesión" }).click();
  await dani.page.waitForURL("**/soporte");
  const franja = dani.page.getByRole("region", { name: "Modo soporte" });
  await franja.getByText("Estás viendo datos de otra persona, solo lectura.").waitFor();
  await dani.page.getByLabel("Colección").selectOption({ label: "súper" });
  await dani.page.getByText("leche de almendra").waitFor();
  await dani.page.goto("/");
  await franja.getByText("Estás viendo datos de otra persona, solo lectura.").waitFor();

  // Ana ve lo que se miró
  await ana.page.reload();
  await abrirSoporte(ana.page);
  const seccion = ana.page.locator("details", { hasText: "Acceso de soporte" });
  await seccion.getByText(/ayuda con el súper/).waitFor();
  await seccion.getByText(/consultas:/).waitFor();

  // y revoca a media sesión: la franja de Dani se va
  await seccion.getByRole("button", { name: /Revocar el acceso/ }).click();
  await seccion.getByText(/Revocado/).waitFor();
  await dani.page.reload();
  await dani.page.getByRole("heading", { name: "Inicio" }).waitFor();
  await franja.waitFor({ state: "detached" });
  await dani.page.goto("/soporte");
  await dani.page.getByText("No tienes una sesión de soporte abierta.").waitFor();

  // y sin sesión de soporte, el área ajena no se lee
  const res = await dani.page.request.post("/api/v1/acciones/nucleo.leer_registros", { data: { coleccion } });
  assert.notEqual(res.status(), 200);
  await Promise.all([ana.contexto.close(), dani.contexto.close()]);
});

const camposChicos = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("input, select, textarea")]
      .filter((e) => !["checkbox", "radio", "hidden", "button", "submit"].includes((e as HTMLInputElement).type) && e.getClientRects().length > 0)
      .map((e) => `${e.tagName}:${e.getAttribute("autocomplete") ?? ""}:${parseFloat(getComputedStyle(e).fontSize)}`)
      .filter((e) => Number(e.split(":").pop()) < 16),
  );
const botonesChicos = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, a.boton, .secciones-yo a, select, input:not([type=checkbox]):not([type=radio])")]
      .filter((e) => e.getClientRects().length > 0 && !e.closest("[inert], header, .abajo"))
      .map((e) => ({ t: (e.textContent || e.getAttribute("aria-label") || e.tagName).trim().slice(0, 30), h: e.getBoundingClientRect().height }))
      .filter((e) => e.h < 43.5),
  );
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("en el teléfono: la cuenta no se sale de la pantalla, los campos son de 16 px y los controles de 44 px", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  const usuario = usuarioNuevo("movil");
  await registrarse(page, usuario);
  await page.waitForURL("**/");
  const { espacio } = await accion(page, "nucleo.crear_espacio", { nombre: "Un espacio con un nombre bastante largo para probar" });
  const otra = await nuevaPersona("otra");
  const c = await entorno.base.admin();
  try {
    await c.query("insert into memberships (workspace_id, user_id, role) select $1, user_id, 'admin' from profiles where username = $2", [espacio, otra.usuario]);
  } finally {
    await c.end();
  }

  const revisar = async (donde: string) => {
    assert.ok((await desborde(page)) <= 0, `${donde}: se sale por la derecha`);
    assert.deepEqual(await camposChicos(page), [], `${donde}: campos de menos de 16 px`);
    assert.deepEqual(await botonesChicos(page), [], `${donde}: controles de menos de 44 px`);
  };
  for (const ancho of [320, 390]) {
    await page.setViewportSize({ width: ancho, height: 800 });
    for (const ruta of ["/yo", "/yo/seguridad", "/yo/datos"]) {
      await page.goto(ruta);
      await page.getByRole("navigation", { name: "Secciones de tu cuenta" }).waitFor();
      await page.waitForLoadState("networkidle");
      await revisar(`${ruta} a ${ancho} px`);
    }
  }

  await page.setViewportSize({ width: 320, height: 640 });
  const pie = (donde: string) =>
    page.evaluate((d) => {
      const a = document.querySelector<HTMLElement>("dialog[open] .acciones");
      return a ? getComputedStyle(a).backgroundColor : `${d}: sin pie`;
    }, donde);
  const conPie = async (donde: string) => {
    const fondo = await pie(donde);
    assert.doesNotMatch(fondo, /^rgba\(0, 0, 0, 0\)$|sin pie/, `${donde}: el pie de la hoja necesita fondo propio`);
  };

  await page.goto("/yo/seguridad");
  await page.getByRole("button", { name: "Activar verificación en dos pasos" }).click();
  const d = page.getByRole("dialog", { name: "Activar verificación en dos pasos" });
  assert.equal(await d.getByLabel("Contraseña").getAttribute("autocomplete"), "current-password");
  await revisar("contraseña de dos pasos");
  await conPie("contraseña de dos pasos");
  await d.getByLabel("Contraseña").fill(CLAVE);
  await d.getByRole("button", { name: "Continuar" }).click();
  const esc = page.getByRole("dialog", { name: /Agrega Nodo/ });
  await esc.getByRole("img", { name: /Código QR/ }).waitFor();
  assert.equal(await esc.getByLabel("Código de 6 dígitos").getAttribute("autocomplete"), "one-time-code");
  await revisar("código QR");
  await conPie("código QR");
  await page.keyboard.press("Escape");

  await page.goto("/yo/datos");
  await page.getByRole("button", { name: "Revisar y borrar mi cuenta" }).click();
  const b = page.getByRole("dialog", { name: "Borrar mi cuenta" });
  await b.getByLabel("Eliminar el espacio y todo lo suyo, para todas las personas").waitFor();
  await revisar("revisión del borrado");
  await conPie("revisión del borrado");
  await b.getByLabel("Pasar la propiedad a otra persona").check();
  await revisar("elegir a quién pasar el espacio");
  await b.getByRole("button", { name: "Continuar" }).click();
  await revisar("confirmación del borrado");
  await conPie("confirmación del borrado");
  await page.keyboard.press("Escape");

  // la única operadora no puede borrarse: se le dice por qué y no se le ofrece seguir
  const admin = await entorno.base.admin();
  try {
    // otra prueba del archivo dejó a otra persona operadora: aquí debe ser la única
    await admin.query("update profiles set is_operator = (username = $1)", [usuario]);
  } finally {
    await admin.end();
  }
  await page.goto("/yo/datos");
  await page.getByRole("button", { name: "Revisar y borrar mi cuenta" }).click();
  await b.getByRole("alert").getByText(/única operadora/).waitFor();
  assert.equal(await b.getByRole("button", { name: "Continuar" }).count(), 0);
  await revisar("operadora única");
  await page.keyboard.press("Escape");
  for (const ancho of [320, 390]) {
    await page.setViewportSize({ width: ancho, height: 800 });
    await page.goto("/yo/operador");
    await page.getByRole("heading", { name: "Sesiones de soporte" }).waitFor();
    await page.waitForLoadState("networkidle");
    await revisar(`/yo/operador a ${ancho} px`);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/yo");
  await abrirSoporte(page);
  await page.getByRole("button", { name: "Dejar que soporte me ayude" }).click();
  await page.getByRole("dialog", { name: "Dejar que soporte me ayude" }).getByLabel("Qué puede ver").waitFor();
  await revisar("conceder soporte");
  await conPie("conceder soporte");
  await page.keyboard.press("Escape");

  await page.goto("/yo/seguridad");
  await page.getByRole("region", { name: "Contraseña" }).getByLabel(/^Contraseña nueva/).waitFor();
  assert.equal(await page.getByLabel(/^Contraseña nueva/).getAttribute("autocomplete"), "new-password");
  await contexto.close();
  await otra.contexto.close();
});
