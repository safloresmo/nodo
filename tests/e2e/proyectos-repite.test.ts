import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1440, height: 900 } } as const;
const CAPTURAS = process.env.CAPTURAS;

const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const mas = (dias: number) => new Date(Date.parse(`${hoy()}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
const diaYMes = (iso: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** La web pinta primero la copia guardada: se espera el valor correcto en vez de leer de inmediato. */
async function hasta<T>(leer: () => Promise<T>, bueno: (v: T) => boolean): Promise<T> {
  let ultimo = await leer();
  for (let i = 0; i < 40 && !bueno(ultimo); i++) {
    await new Promise((r) => setTimeout(r, 250));
    ultimo = await leer();
  }
  return ultimo;
}

/** Controles de menos de 44 px o campos de menos de 16 px dentro de lo visible de `css`, y si algo se sale de la pantalla. */
const medidas = (page: Page, css: string) =>
  page.evaluate((sel) => {
    const visibles = (s: string) => [...document.querySelectorAll<HTMLElement>(s)].filter((e) => e.getClientRects().length > 0 && e.closest("[inert]") === null);
    return {
      campos: visibles(`${sel} input, ${sel} select`).filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).length,
      chicos: visibles(`${sel} .boton, ${sel} input, ${sel} select`).filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => (e.textContent ?? "").trim().slice(0, 30) || e.tagName),
      ancho: document.documentElement.scrollWidth - window.innerWidth,
      salen: visibles(`${sel} *`).filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${e.className}`),
    };
  }, css);

for (const [nombre, contexto] of [["390", TELEFONO], ["1440", ESCRITORIO]] as const) {
  test(`${nombre}: una tarea que se repite crea la siguiente al hacerla, se deshace y se crea y edita desde la ficha`, async () => {
    const ctx = await entorno.contexto({ ...contexto, colorScheme: "dark" });
    const page: Page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`repite${nombre}`));
    await page.waitForURL("**/");
    const { area, colecciones } = await accion<{ area: string; colecciones: Record<string, string> }>(page, "proyectos.crear_proyectos", { espacio: await espacioPersonal(page), nombre: "Proyectos", motivo: "mis proyectos" });
    const motivo = "preparo la prueba";
    await accion(page, "proyectos.nuevo_proyecto", { area, nombre: "Casa nueva", etapa: "Construcción", motivo });
    await accion(page, "proyectos.anadir_tarea_proyecto", { area, proyecto: "Casa nueva", tarea: "Regar las plantas", vence: mas(-3), repite: "Cada semana", prioridad: "Alta", motivo });
    const tareas = async (que: string) => (await accion<{ registros: { datos: any }[] }>(page, "nucleo.leer_registros", { coleccion: colecciones.tareas })).registros.map((r) => r.datos).filter((d) => d.tarea === que);

    await page.goto(`/a/${area}`);
    const panel = page.getByRole("region", { name: "Proyectos", exact: true });
    await panel.getByRole("button", { name: "Hecha: Regar las plantas" }).click();
    const aviso = page.locator(".aviso.ver");
    await aviso.getByText(`Hecha. La siguiente es el ${diaYMes(mas(4))}`).waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/proyectos-repite-aviso-${nombre}.png` });
    const dos = await hasta(() => tareas("Regar las plantas"), (t) => t.length === 2);
    assert.deepEqual(dos.map((t) => [t.hecha, t.vence]).sort(), [[false, mas(4)], [true, mas(-3)]].sort());
    assert.equal(dos.find((t) => !t.hecha).prioridad, "Alta");

    // Deshacer revierte las dos: la tarea vuelve a estar abierta y la siguiente ya no cuenta
    await aviso.getByRole("button", { name: "Deshacer" }).click();
    await aviso.getByText("«Regar las plantas» vuelve a estar por hacer").waitFor();
    const vuelta = await hasta(() => tareas("Regar las plantas"), (t) => t.length === 1);
    assert.deepEqual([vuelta[0].hecha, vuelta[0].vence], [false, mas(-3)]);
    await panel.getByRole("button", { name: "Hecha: Regar las plantas" }).waitFor();

    // hacerla otra vez deja una sola abierta, no dos
    await panel.getByRole("button", { name: "Hecha: Regar las plantas" }).click();
    await aviso.getByText(`Hecha. La siguiente es el ${diaYMes(mas(4))}`).waitFor();
    assert.equal((await hasta(() => tareas("Regar las plantas"), (t) => t.length === 2)).filter((t) => !t.hecha).length, 1);

    // desde la ficha: «Se repite» al crear y al editar, y la tarea dice «Cada mes»
    await panel.getByRole("button", { name: /^Casa nueva/ }).click();
    const ficha = page.getByRole("dialog");
    const nueva = ficha.locator(".proy-tarea-nueva");
    await nueva.getByLabel("Nueva tarea").fill("Revisar las cuentas");
    await nueva.getByLabel("Se repite").selectOption("Cada mes");
    await nueva.getByText("Para que se repita, elige una fecha.").waitFor();
    assert.equal(await nueva.getByRole("button", { name: "Añadir" }).isDisabled(), true);
    await nueva.getByLabel("Vence").fill("2030-01-31");
    await nueva.getByRole("button", { name: "Añadir" }).click();
    await aviso.getByText("Tarea añadida").waitFor();
    await ficha.getByText("jue 31 ene 2030 · Cada mes").waitFor();
    assert.equal((await hasta(() => tareas("Revisar las cuentas"), (t) => t.length === 1))[0].repite, "Cada mes");
    if (nombre === "390") assert.deepEqual(await medidas(page, "dialog[open]"), { campos: 0, chicos: [], ancho: 0, salen: [] });

    await ficha.getByRole("button", { name: "Cambiar: Revisar las cuentas" }).click();
    const edicion = ficha.locator(".proy-editar");
    await edicion.getByLabel("Se repite").selectOption("Cada año");
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/proyectos-repite-ficha-${nombre}.png` });
    await edicion.getByRole("button", { name: "Guardar" }).click();
    await ficha.getByText("jue 31 ene 2030 · Cada año").waitFor();
    assert.equal((await tareas("Revisar las cuentas"))[0].repite, "Cada año");

    // hecha desde la ficha: pasa por hacer_tarea y crea la siguiente, el 31 de enero del año que sigue a hoy
    await ficha.getByRole("button", { name: "Hecha: Revisar las cuentas" }).click();
    await aviso.getByText("Hecha. La siguiente es el 31 de enero").waitFor();
    assert.equal((await hasta(() => tareas("Revisar las cuentas"), (t) => t.length === 2)).filter((t) => !t.hecha).length, 1);
  });

  test(`${nombre}: la revisión de la semana pasa por lo atrasado, los proyectos sin siguiente paso y lo que vence en 7 días`, async () => {
    const ctx = await entorno.contexto({ ...contexto, colorScheme: "dark" });
    const page: Page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`revision${nombre}`));
    await page.waitForURL("**/");
    const { area, colecciones } = await accion<{ area: string; colecciones: Record<string, string> }>(page, "proyectos.crear_proyectos", { espacio: await espacioPersonal(page), nombre: "Proyectos", motivo: "mis proyectos" });
    const motivo = "preparo la prueba";
    await accion(page, "proyectos.nuevo_proyecto", { area, nombre: "Tienda en línea", etapa: "Construcción", motivo });
    await accion(page, "proyectos.nuevo_proyecto", { area, nombre: "Cuaderno de viaje", etapa: "Pruebas", motivo });
    await accion(page, "proyectos.nuevo_proyecto", { area, nombre: "Una idea", etapa: "Idea", motivo });
    await accion(page, "proyectos.anadir_tarea_proyecto", { area, proyecto: "Tienda en línea", tarea: "Pagar el dominio", vence: mas(-5), motivo });
    await accion(page, "proyectos.anadir_tarea_proyecto", { area, proyecto: "Tienda en línea", tarea: "Subir las fotos", vence: mas(-2), motivo });
    await accion(page, "proyectos.anadir_tarea_proyecto", { area, proyecto: "Tienda en línea", tarea: "Mandar la factura", vence: mas(3), motivo });
    await accion(page, "proyectos.anadir_tarea_proyecto", { area, proyecto: "Tienda en línea", tarea: "Tarea lejana", vence: mas(20), motivo });

    await page.goto(`/a/${area}`);
    const panel = page.getByRole("region", { name: "Proyectos", exact: true });
    await panel.getByRole("button", { name: "Revisión de la semana" }).click();
    const rev = page.getByRole("dialog", { name: "Revisión de la semana" });
    await rev.getByRole("heading", { name: "Atrasadas" }).waitFor();
    // el orden: atrasadas, sin siguiente paso, lo que vence; la idea y lo lejano no salen
    assert.deepEqual(await rev.getByRole("heading", { level: 3 }).allTextContents(), ["Atrasadas", "Proyectos sin siguiente paso", "Vence en los próximos 7 días"]);
    assert.equal(await rev.getByText("Una idea").count(), 0);
    assert.equal(await rev.getByText("Tarea lejana").count(), 0);
    assert.equal(await rev.getByText("Cuaderno de viaje").count(), 1);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/proyectos-revision-${nombre}.png` });
    if (nombre === "390") assert.deepEqual(await medidas(page, "dialog[open]"), { campos: 0, chicos: [], ancho: 0, salen: [] });

    const aviso = page.locator(".aviso.ver");
    await rev.getByRole("button", { name: "Hecha: Pagar el dominio" }).click();
    await aviso.getByText(/«Pagar el dominio» hecha/).waitFor();
    await rev.getByRole("button", { name: "Hecha: Pagar el dominio" }).waitFor({ state: "detached" });

    await rev.getByRole("button", { name: "Cambiar la fecha: Subir las fotos" }).click();
    await rev.getByLabel("Nueva fecha").fill(mas(2));
    await rev.getByRole("button", { name: "Guardar" }).click();
    await aviso.getByText(/«Subir las fotos» ahora es para el/).waitFor();
    // ya no está atrasada: pasó a lo que vence esta semana, y la sección de atrasadas se fue
    await rev.getByRole("heading", { name: "Atrasadas" }).waitFor({ state: "detached" });
    assert.deepEqual(await rev.getByRole("heading", { level: 3 }).allTextContents(), ["Proyectos sin siguiente paso", "Vence en los próximos 7 días"]);

    await rev.getByLabel("¿Cuál es el siguiente paso?").fill("Escribir el primer día");
    await rev.getByRole("button", { name: "Añadir" }).click();
    await aviso.getByText("Tarea añadida a «Cuaderno de viaje»").waitFor();
    await rev.getByRole("heading", { name: "Proyectos sin siguiente paso" }).waitFor({ state: "detached" });
    const nuevas = await hasta(async () => (await accion<{ registros: { datos: any }[] }>(page, "nucleo.leer_registros", { coleccion: colecciones.tareas })).registros.map((r) => r.datos.tarea), (t) => t.includes("Escribir el primer día"));
    assert.ok(nuevas.includes("Escribir el primer día"));

    // sin nada pendiente, lo dice en una frase
    for (const que of ["Subir las fotos", "Mandar la factura", "Escribir el primer día"]) await accion(page, "proyectos.hacer_tarea", { area, tarea: que, motivo });
    await accion(page, "proyectos.anadir_tarea_proyecto", { area, proyecto: "Cuaderno de viaje", tarea: "Siguiente", motivo });
    await page.reload();
    await panel.getByRole("button", { name: "Revisión de la semana" }).click();
    await page.getByRole("dialog", { name: "Revisión de la semana" }).getByText("Todo en orden").waitFor();
  });
}
