import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// «Planea tu día» y «Cierra tu día». El reloj de las acciones es de la prueba: por la mañana (martes 22 de diciembre, 10:00 en México),
// de noche (20:30 del mismo día) y a la mañana siguiente. La web pinta lo del servidor, que trae la fecha y la hora de la persona.
const MANANA = new Date("2026-12-22T16:00:00Z");
const NOCHE = new Date("2026-12-23T02:30:00Z");
const OTRA_MANANA = new Date("2026-12-23T16:00:00Z");
const HOY = "2026-12-22";
let reloj = MANANA;
let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: () => reloj });
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1280, height: 900 } } as const;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await entorno.base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
/** Lo que se hace durante la prueba queda en el libro con la hora del reloj de la prueba; lo preparado, de días atrás. */
const pasado = () => sql("update ledger set at = $1::timestamptz - interval '3 days'", [MANANA]);
const alReloj = (desde: Date) => sql("update ledger set at = $1 where at > $2", [reloj, new Date(desde.getTime() - 2 * 86_400_000)]);

interface Escenario {
  proyectos: string;
  casa: string;
}
/** Una persona con turno a las 14:00, la luz de hoy, tres tareas, un quehacer y una cita sin hora. */
async function persona(page: Page, prefijo: string): Promise<Escenario> {
  reloj = MANANA;
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  const yo = (await accion<{ usuario: string }>(page, "nucleo.quien_soy", {})).usuario;
  const f = await accion(page, "finanzas.crear_finanzas", { espacio, motivo: "mis finanzas" });
  const cuenta = await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "12000.00", motivo: "saldo" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.recurrentes, datos: { nombre: "Pagar la luz", monto: "540.00", moneda: "MXN", frecuencia: "mensual", siguiente_fecha: HOY, cuenta: cuenta.registro, estado: "activo" }, unidad: "pesos", motivo: "cargo" });
  const t = await accion(page, "trabajo.crear_trabajo", { espacio, motivo: "mi trabajo" });
  await accion(page, "trabajo.definir_empleo", { area: t.area, nombre: "Restaurante", motivo: "empleo" });
  await accion(page, "trabajo.registrar_turno", { area: t.area, fecha: HOY, entrada: "14:00", salida: "21:30", estado: "Programado", motivo: "turno de hoy" });
  const s = await accion(page, "salud.crear_salud", { espacio, motivo: "mi salud" });
  await accion(page, "nucleo.crear_registro", { coleccion: s.colecciones.agenda, datos: { fecha: HOY, que: "Agendar al dentista", tipo: "Cita médica", hecho: false }, motivo: "pendiente" });
  const c = await accion(page, "casa.crear_casa", { espacio, motivo: "mi casa" });
  await accion(page, "casa.definir_quehacer", { area: c.area, tarea: "Sacar la basura", cada_dias: 2, responsable: yo, proxima: HOY, motivo: "quehacer" });
  const p = await accion(page, "proyectos.crear_proyectos", { espacio, motivo: "mis proyectos" });
  await accion(page, "proyectos.nuevo_proyecto", { area: p.area, nombre: "Huerto en casa", motivo: "proyecto" });
  for (const [tarea, vence] of [["Firmar el contrato", "2026-12-20"], ["Comprar macetas", HOY], ["Medir la repisa", "2026-12-23"]]) await accion(page, "proyectos.anadir_tarea_proyecto", { area: p.area, proyecto: "Huerto en casa", tarea, vence, motivo: "tarea" });
  await pasado();
  return { proyectos: p.area, casa: c.area };
}

/** Los planes de una persona de la prueba, por el comienzo de su nombre de usuario. */
const planes = (prefijo: string) => sql("select to_char(day, 'YYYY-MM-DD') as dia, items, note from day_plans p join profiles u using (user_id) where u.username like $1 order by day", [`${prefijo}%`]);

/** A 1280, la página entera; a 390 el cristal de arriba y el de abajo, porque la cabecera y la barra de abajo son fijas. */
async function captura(page: Page, nombre: string, pantalla: string) {
  if (pantalla !== "390") return void (await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: true }));
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: `${CAPTURAS}/${nombre}-arriba.png` });
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.screenshot({ path: `${CAPTURAS}/${nombre}-abajo.png` });
}

const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const caja = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const cosa = (page: Page, nombre: RegExp | string) => page.locator(".tu-dia-pagina .cosa").filter({ hasText: nombre });
const toast = (page: Page) => page.locator(".aviso.ver");

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Tu día a ${pantalla} px (${tema}): planear con turno, el renglón del Inicio, y cerrar de noche`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      await persona(page, `tudia${pantalla === "390" ? "movil" : "escr"}${tema}`);

      // por la mañana, el Inicio ofrece planear
      await page.goto("/");
      const entrada = page.locator(".hoy-dia").getByRole("link", { name: "Planea tu día" });
      await entrada.waitFor();
      await entrada.click();
      await page.getByRole("heading", { name: "Planea tu día" }).waitFor();
      await cosa(page, "Pagar la luz").waitFor();

      // lo que se puede elegir: lo de hoy y atrasado, y de mañana lo de Proyectos; el turno no se elige
      for (const nombre of ["Pagar la luz", "Sacar la basura", "Firmar el contrato", "Comprar macetas", "Medir la repisa", "Agendar al dentista"]) assert.equal(await cosa(page, nombre).count(), 1, nombre);
      assert.equal(await cosa(page, /Restaurante/).count(), 0, "el turno es parte del día, no se elige");
      await page.getByText("Atrasado 2 días").waitFor();
      // la luz trae su monto (de otra área: no se registra aquí)
      await cosa(page, "Pagar la luz").getByText("$540.00").waitFor();

      for (const nombre of ["Pagar la luz", "Comprar macetas", "Sacar la basura", "Agendar al dentista"]) await cosa(page, nombre).click();
      await page.getByText("4 de 5 como máximo").waitFor();
      await page.getByText("Cuatro cosas antes de tu turno de las 14:00").waitFor();
      const foco = page.getByRole("region", { name: "Tu plan de hoy" });
      await foco.getByText("Restaurante, 14:00–21:30").waitFor();
      assert.equal(await foco.locator("li").count(), 5, "cuatro elegidas y el turno");

      // el máximo es cinco: con cinco, lo demás se bloquea
      await cosa(page, "Firmar el contrato").click();
      await page.getByText("5 de 5 como máximo").waitFor();
      assert.equal(await cosa(page, "Medir la repisa").isDisabled(), true);
      await cosa(page, "Firmar el contrato").click();
      await page.getByText("4 de 5 como máximo").waitFor();
      assert.ok((await desborde(page)) <= 0, "no desborda");

      if (pantalla === "390") {
        // la barra de abajo: sobre la navegación y sin taparla; un solo «Empezar el día»
        const barra = await caja(page, ".barra-plan");
        const nav = await caja(page, "nav.abajo");
        assert.ok(barra.y + barra.height <= nav.y + 1, `la barra (${barra.y + barra.height}) queda sobre la navegación (${nav.y})`);
        assert.equal(await page.getByRole("button", { name: "Empezar el día" }).count(), 1, "un solo botón visible");
        await page.locator(".barra-plan").getByText("4 elegidas").waitFor();
        const dentro = await page.evaluate(() => {
          const n = document.querySelector("nav.abajo")!.getBoundingClientRect();
          return document.elementFromPoint(n.x + n.width / 2, n.y + n.height / 2)?.closest("nav.abajo") !== null;
        });
        assert.equal(dentro, true, "la navegación no queda tapada");
        // la última tarjeta no queda debajo de la barra: se puede llegar a ella
        await foco.scrollIntoViewIfNeeded();
        for (const b of await page.locator(".tu-dia-pagina :is(.cosa, .boton, .barra-plan .boton):visible").all()) assert.ok(((await b.boundingBox())?.height ?? 44) >= 43.5, "44 px de toque");
      } else {
        const izq = await caja(page, ".tu-dia-pagina .doce > .hoja:nth-child(1)");
        const der = await caja(page, ".tu-dia-pagina .doce > .hoja.foco");
        assert.ok(Math.abs(der.x - (izq.x + izq.width) - 12) <= 1, "sin huecos de más entre tarjetas");
        assert.equal(await page.locator(".barra-plan").isVisible(), false, "la barra solo existe en teléfono");
      }
      if (CAPTURAS) await captura(page, `tu-dia-planea-${pantalla}-${tema}`, pantalla);

      await page.getByRole("button", { name: "Empezar el día" }).click();
      await page.getByRole("heading", { name: "Inicio" }).waitFor();
      await page.locator(".hoy-dia").getByRole("link", { name: "Tu día, 0 de 4" }).waitFor();
      // ya planeado, cada cosa lleva su botón (hacerla, o abrir su pantalla) con 44 px de toque
      await page.goto("/tu-dia");
      await page.getByText("0 de 4 hechas").waitFor();
      for (const b of await page.locator(".tu-dia-pagina .tu-dia :is(.boton, a.boton):visible").all()) assert.ok(((await b.boundingBox())?.height ?? 44) >= 43.5, "44 px de toque");
      assert.ok((await desborde(page)) <= 0);
      if (CAPTURAS) await captura(page, `tu-dia-plan-guardado-${pantalla}-${tema}`, pantalla);
      assert.equal((await planes("tudia"))[0]!.items.length > 0 ? (await sql("select jsonb_array_length(items) as n from day_plans p join profiles u using (user_id) where u.username like $1", [`tudia${pantalla === "390" ? "movil" : "escr"}${tema}%`]))[0].n : 0, 4);

      // de noche, el Inicio ofrece cerrar
      reloj = NOCHE;
      await page.goto("/");
      await page.locator(".hoy-dia").getByRole("link", { name: "Cierra tu día" }).click();
      await page.getByRole("heading", { name: "Cierra tu día" }).waitFor();
      await page.getByRole("heading", { name: "Hiciste 0 de 4" }).waitFor();
      const pendientes = page.locator(".tu-dia-pagina .pendiente");
      assert.equal(await pendientes.count(), 4);
      for (const b of await page.locator(".tu-dia-pagina .pendiente .segmentos button:visible").all()) assert.ok(((await b.boundingBox())?.height ?? 44) >= 43.5);
      assert.ok((await desborde(page)) <= 0);
      if (CAPTURAS) await captura(page, `tu-dia-cierra-${pantalla}-${tema}`, pantalla);
      if (pantalla === "1280") {
        // sin huecos entre tarjetas y la nota amarilla no queda vacía
        const hechos = await caja(page, ".cierre-hechos");
        const manana = await caja(page, ".cerrar-dia");
        const quedo = await caja(page, ".cierre-columna:last-child > .hoja:first-child");
        const nota = await caja(page, ".hoja.nota");
        assert.ok(Math.abs(manana.y - (hechos.y + hechos.height) - 12) <= 1, "mañana pegada a lo hecho");
        assert.ok(Math.abs(nota.y - (quedo.y + quedo.height) - 12) <= 1, "la nota pegada a lo que quedó");
        assert.ok(Math.abs(manana.y + manana.height - (nota.y + nota.height)) <= 1, "las dos columnas terminan a la vez");
        const vacio = await page.locator(".hoja.nota").evaluate((el) => el.getBoundingClientRect().height - [...el.children].reduce((n, c) => n + c.getBoundingClientRect().height, 0));
        assert.ok(vacio <= 60, `la nota no se estira sin contenido (sobran ${vacio}px)`);
      }
      assert.deepEqual(errores, []);
    });
  }
}

test("hacer, deshacer y cerrar: el área hace lo suyo, el dinero abre su pantalla, y lo que queda pasa a otro día sin mover la tarea", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO, colorScheme: "light" });
  const page = await contexto.newPage();
  await persona(page, "tudiahacer");
  await page.goto("/tu-dia");
  for (const nombre of ["Sacar la basura", "Comprar macetas", "Pagar la luz"]) await cosa(page, nombre).click();
  await page.getByRole("button", { name: "Escribir otra cosa" }).click();
  await page.getByLabel("Qué quieres hacer hoy").fill("Llamar a mamá");
  await page.getByRole("button", { name: "Añadir" }).click();
  await page.getByText("4 de 5 como máximo").waitFor();
  await page.getByRole("button", { name: "Empezar el día" }).click();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();

  await page.goto("/tu-dia");
  const foco = page.getByRole("region", { name: "Tu plan de hoy" });
  await foco.getByText("0 de 4 hechas").waitFor();
  // lo de dinero se abre en su pantalla; no hay forma de registrarlo desde aquí
  assert.equal(await foco.getByRole("button", { name: /Marcar como hecha: Pagar la luz/ }).count(), 0);
  assert.match((await foco.getByRole("link", { name: "Abrir Pagar la luz" }).getAttribute("href")) ?? "", /\/a\/.+\/vence$/);

  // la acción del área, con su deshacer
  await foco.getByRole("button", { name: "Marcar como hecha: Sacar la basura" }).click();
  await foco.getByText("1 de 4 hechas").waitFor();
  await toast(page).getByText("Hecha: Sacar la basura").waitFor();
  await toast(page).getByRole("button", { name: "Deshacer" }).click();
  await foco.getByText("0 de 4 hechas").waitFor();
  await foco.getByRole("button", { name: "Marcar como hecha: Sacar la basura" }).click();
  await foco.getByText("1 de 4 hechas").waitFor();
  // lo escrito a mano se marca aquí
  await foco.getByRole("button", { name: "Marcar como hecha: Llamar a mamá" }).click();
  await foco.getByText("2 de 4 hechas").waitFor();
  await foco.getByRole("button", { name: /Quitar la marca/ }).click();
  await foco.getByText("1 de 4 hechas").waitFor();
  await foco.getByRole("button", { name: "Marcar como hecha: Llamar a mamá" }).click();
  await foco.getByText("2 de 4 hechas").waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/tu-dia-plan-guardado-1280-claro.png`, fullPage: true });
  await page.goto("/");
  await page.locator(".hoy-dia").getByRole("link", { name: "Tu día, 2 de 4" }).waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/tu-dia-inicio-1280-claro.png`, fullPage: true });

  // lo anotado hoy fuera del plan cuenta aparte y sin montos
  await accion(page, "finanzas.registrar_movimiento", { area: (await accion<{ areas: { area: string; nombre: string }[] }>(page, "nucleo.listar_areas", {})).areas.find((a) => a.nombre === "Finanzas")!.area, cuenta: "Nómina", concepto: "Café", monto: "45.00", fecha: HOY, motivo: "prueba" });
  reloj = NOCHE;
  await alReloj(MANANA);
  await page.goto("/");
  await page.locator(".hoy-dia").getByRole("link", { name: "Cierra tu día" }).waitFor();
  await page.goto("/tu-dia/cierre");
  await page.getByRole("heading", { name: "Hiciste 2 de 4, y otra cosa que no estaba en el plan" }).waitFor();
  assert.equal(await page.getByText("$45").count(), 0);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/tu-dia-cierra-con-hechos-1280-claro.png`, fullPage: true });
  assert.equal(await page.getByText("De tu plan").count(), 2);

  // lo que quedó: la luz a otro día (con fecha) y las macetas a mañana; la tarea no cambia de fecha
  const luz = page.getByRole("group", { name: "Qué hacer con: Pagar la luz" });
  assert.equal(await page.getByRole("group", { name: "Qué hacer con: Comprar macetas" }).getByRole("button", { name: "Mañana" }).getAttribute("aria-pressed"), "true");
  await luz.getByRole("button", { name: "Otro día" }).click();
  await page.getByLabel("Qué día").fill("2026-12-28");
  await page.getByRole("textbox", { name: "Una línea de hoy" }).fill("El patio ya tiene lugar para las macetas.");
  await page.locator(".cerrar-dia").getByText("Comprar macetas").waitFor();
  await page.getByRole("button", { name: "Cerrar el día" }).click();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  assert.equal(await page.locator(".hoy-dia").count(), 0, "cerrado el día, el Inicio ya no lo ofrece");
  assert.equal((await sql("select data->>'vence' as v from records where data->>'tarea' = 'Comprar macetas'"))[0].v, HOY, "pasar a mañana no cambia la tarea");
  const mios = await planes("tudiahacer");
  assert.equal(mios.find((p) => p.dia === "2026-12-28")!.items[0].texto, "Pagar la luz");
  assert.equal(mios.find((p) => p.dia === "2026-12-23")!.items[0].viene_de, HOY);
  assert.equal(mios.find((p) => p.dia === HOY)!.note, "El patio ya tiene lugar para las macetas.");

  // cerrado, la página lo dice y no deja cambiar
  await page.goto("/tu-dia");
  await page.getByText("Tu día ya está cerrado").waitFor();
  await page.goto("/tu-dia/cierre");
  await page.getByText(/Cerraste tu día a las/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Cerrar el día" }).count(), 0);

  // a la mañana siguiente, lo que pasó a mañana ya está elegido; el día anterior se ve con su línea
  reloj = OTRA_MANANA;
  await page.goto("/");
  await page.locator(".hoy-dia").getByRole("link", { name: "Planea tu día" }).waitFor();
  await page.goto("/tu-dia");
  await page.getByText("Una cosa para hoy").waitFor();
  assert.equal(await cosa(page, "Comprar macetas").getAttribute("aria-pressed"), "true");
  await page.getByText("El patio ya tiene lugar para las macetas.").waitFor();
  await page.getByText("2 de 4").waitFor();

  // sin señal, escribir avisa que hace falta
  await contexto.setOffline(true);
  await page.getByRole("button", { name: "Empezar el día" }).click();
  await toast(page).getByText("Hace falta señal para guardar tu día").waitFor();
  await contexto.setOffline(false);
});

test("ocultar el renglón del Inicio se recuerda, tapa los montos y se vuelve a mostrar desde Tu día", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO, colorScheme: "light" });
  const page = await contexto.newPage();
  await persona(page, "tudiaocultar");
  await page.goto("/");
  await page.locator(".hoy-dia").getByRole("button", { name: "Ocultar este renglón del Inicio" }).click();
  assert.equal(await page.locator(".hoy-dia").count(), 0);
  await page.reload();
  await page.locator("section.hoy").waitFor();
  assert.equal(await page.locator(".hoy-dia").count(), 0, "se recuerda");
  // oculto, la página sigue a un paso: desde la paleta (Ctrl K) y, ahí, vuelve a mostrarse
  await page.getByRole("button", { name: /Buscar o hacer algo/ }).waitFor();
  await page.keyboard.press("Control+k");
  const paleta = page.getByRole("dialog", { name: "Buscar o hacer algo" });
  await paleta.getByRole("option", { name: /Planea tu día/ }).click();
  await page.getByRole("heading", { name: "Planea tu día" }).waitFor();
  await cosa(page, "Pagar la luz").getByText("$540.00").waitFor();
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await page.reload();
  await cosa(page, "Pagar la luz").waitFor();
  assert.equal(await page.getByText("$540").count(), 0, "con los datos ocultos, el monto no queda escrito");
  await page.getByRole("button", { name: /Mostrar «Tu día» en el Inicio/ }).click();
  await page.goto("/");
  await page.locator(".hoy-dia").getByRole("link", { name: "Planea tu día" }).waitFor();
});

test("dos dispositivos: el que lleva una versión vieja no pisa el plan del otro", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO, colorScheme: "light" });
  const uno = await contexto.newPage();
  await persona(uno, "tudiaconflicto");
  const dos = await contexto.newPage();
  await uno.goto("/tu-dia");
  await dos.goto("/tu-dia");
  await cosa(uno, "Sacar la basura").click();
  await cosa(dos, "Pagar la luz").click();
  await uno.getByRole("button", { name: "Empezar el día" }).click();
  await uno.getByRole("heading", { name: "Inicio" }).waitFor();
  await dos.getByRole("button", { name: "Empezar el día" }).click();
  await toast(dos).getByText(/cambió en otro dispositivo/).waitFor();
  assert.deepEqual((await planes("tudiaconflicto"))[0]!.items.map((c: any) => c.texto), ["Sacar la basura"]);
});
