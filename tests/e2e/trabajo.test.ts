import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const panel = (page: Page) => page.getByRole("region", { name: "Lo de hoy en el trabajo" });
const ayer = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date(Date.now() - 86_400_000));
const hace = (ms: number) => new Date(Date.now() - ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** Los campos que abren el teclado y miden menos de 16 px, los controles de menos de 44 px y lo que se sale de la pantalla. */
const medidas = (page: Page) =>
  page.evaluate(() => {
    const visibles = (css: string) => [...document.querySelectorAll<HTMLElement>(css)].filter((e) => e.getClientRects().length > 0 && e.closest("[inert]") === null);
    return {
      campos: visibles(".trabajo-rapido input, .trabajo-rapido select").map((e) => ({ campo: e.getAttribute("aria-label") ?? e.id, px: parseFloat(getComputedStyle(e).fontSize) })).filter((e) => e.px < 16),
      controles: visibles(".trabajo-rapido .boton, .trabajo-rapido input, .trabajo-rapido select").map((e) => ({ boton: (e.textContent ?? "").trim().slice(0, 30) || e.tagName, alto: Math.round(e.getBoundingClientRect().height) })).filter((e) => e.alto < 44),
      ancho: document.documentElement.scrollWidth,
      ventana: window.innerWidth,
      culpables: [...document.body.querySelectorAll<HTMLElement>(".trabajo-rapido, .trabajo-rapido *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${e.className}`),
    };
  });

test("desde el teléfono: primer empleo con su tarifa, fichar entrada y salida, registrar un turno, anotar un cobro y pasarlo a Finanzas con confirmación", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("ana"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", motivo: "mi trabajo" });
  await page.goto(`/a/${area}`);

  // sin empleo, lo primero es el empleo; la tarifa pide confirmación porque cambia lo que se calcula que ganas
  await page.getByRole("region", { name: "Tu primer empleo" }).waitFor();
  await page.getByLabel("Empleo o lugar").fill("Restaurante");
  await page.getByLabel("Pago por hora (opcional)").fill("100.00");
  await page.getByRole("button", { name: "Crear empleo" }).click();
  await page.getByRole("alert").getByText(/cambia lo que se calcula que ganas/).waitFor();
  await page.getByRole("button", { name: "Confirmar" }).click();
  await panel(page).waitFor();

  // la entrada se ficha con un toque y el botón pasa a ser la salida
  await panel(page).getByRole("button", { name: "Fichar entrada" }).click();
  await page.locator(".aviso.ver").getByText(/Entrada fichada a las/).waitFor();
  await panel(page).getByRole("button", { name: "Fichar salida" }).waitFor();
  // el turno abierto empezó hace tres horas (así la salida da horas de verdad)
  const abierto = (await accion<any>(page, "trabajo.resumen_trabajo", { area, campos: ["en_curso"] })).en_curso;
  await accion(page, "trabajo.corregir_turno", { area, turno: abierto.turno, entrada: hace(3 * 3_600_000), motivo: "prueba" });
  await page.reload();
  await panel(page).getByRole("button", { name: "Fichar salida" }).click();
  await page.locator(".aviso.ver").getByText(/Salida fichada: 3 h · \$300\.\d\d estimados/).waitFor();
  await panel(page).getByRole("button", { name: "Fichar entrada" }).waitFor();

  // un turno de ayer escrito a mano, con descanso y propinas: 7.5 horas a 100.00
  await panel(page).getByLabel("Día").fill(ayer());
  await panel(page).getByLabel("Entrada").fill("08:00");
  await panel(page).getByLabel("Salida").fill("16:00");
  await panel(page).getByLabel("Descanso (min)").fill("30");
  await panel(page).getByLabel("Propinas").fill("50.00");
  await panel(page).getByRole("button", { name: "Guardar turno" }).click();
  await page.locator(".aviso.ver").getByText("Turno guardado: 7.5 h · $750.00 estimados").waitFor();
  const turnos = (await accion<any>(page, "trabajo.resumen_trabajo", { area, campos: ["turnos_recientes"] })).turnos_recientes;
  assert.equal(turnos.length, 2);
  // la semana dibujada: siete tarjetas, y la de ayer (si cae en esta semana) trae sus 7.5 h; nada se sale a 390 px
  await page.reload();
  await panel(page).getByRole("region", { name: "Tu semana" }).waitFor();
  assert.equal(await page.locator(".trabajo-checador").count(), 7);
  assert.ok((await page.locator(".trabajo-checador.hecho").count()) >= 1 || new Date().getDay() === 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  // un cobro, y la oferta de registrarlo en Finanzas: solo si se elige y se confirma
  const f = await accion<{ area: string; colecciones: Record<string, string> }>(page, "finanzas.crear_finanzas", { espacio, motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "1000.00", motivo: "arranque" });
  await page.reload();
  await panel(page).getByLabel("Recibí").fill("500.00");
  await panel(page).getByLabel("Me descontaron").fill("20.00");
  await panel(page).getByRole("button", { name: "Anotar cobro" }).click();
  await page.locator(".aviso.ver").getByText(/Cobro anotado\. Te deben/).waitFor();
  const oferta = page.getByRole("region", { name: "Registrar en Finanzas" });
  await oferta.waitFor();
  await oferta.getByLabel("Cuenta donde entró").fill("Nómina");
  await oferta.getByRole("button", { name: "Registrar en Finanzas" }).click();
  await oferta.getByRole("button", { name: "Confirmar" }).click();
  await page.locator(".aviso.ver").getByText("Registrado como ingreso en Finanzas").waitFor();
  // la huella evita que repetirlo duplique el ingreso
  const pagos = await accion<any>(page, "nucleo.leer_registros", { coleccion: (await accion<any>(page, "nucleo.listar_areas", {})).areas.find((a: any) => a.area === area).colecciones.find((c: any) => c.clave === "pagos").coleccion });
  const receta = await accion<any>(page, "trabajo.ingreso_para_finanzas", { area, pago: pagos.registros[0].registro ?? pagos.registros[0].id });
  const otra = await accion<any>(page, "finanzas.registrar_movimiento", { ...receta.entrada, area: f.area, cuenta: "Nómina", motivo: "otra vez" });
  assert.equal(otra.repetido, true);

  // el tablero principal dice lo ganado y las horas, y en el teléfono todo cabe con campos de 16 px y controles de 44 px
  await page.reload();
  await panel(page).waitFor();
  const m = await medidas(page);
  assert.deepEqual(m.campos, [], "campos de menos de 16 px");
  assert.deepEqual(m.controles, [], "controles de menos de 44 px");
  assert.ok(m.ancho <= m.ventana, `más ancho que la pantalla (${m.ancho} > ${m.ventana}) por ${m.culpables.join(", ")}`);
  assert.deepEqual(m.culpables, []);
  await ctx.close();
});

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const hoyMx = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const mesDe = (ym: string, n = 0) => {
  const total = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
};
const rotuloDe = (ym: string) => `${MESES[Number(ym.slice(5, 7)) - 1]!.replace(/^./, (c) => c.toUpperCase())} de ${ym.slice(0, 4)}`;

test("el calendario de Trabajo: días con su color y su leyenda, ir a otro mes, a hoy, por teclado y deslizando; el calendario genérico añade en la fecha que se toca", async () => {
  const ym = hoyMx().slice(0, 7);
  const siguiente = mesDe(ym, 1);
  const usuario = usuarioNuevo("cal");
  for (const [nombre, contextoOpciones] of [["computadora", { viewport: { width: 1280, height: 900 } }], ["teléfono", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]] as const) {
    const ctx = await entorno.contexto(contextoOpciones);
    const page = await ctx.newPage();
    await registrarse(page, nombre === "computadora" ? usuario : `${usuario}t`);
    await page.waitForURL("**/");
    const espacio = await espacioPersonal(page);
    const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", motivo: "mi trabajo" });
    await accion(page, "trabajo.definir_empleo", { area, nombre: "Restaurante", moneda: "MXN", motivo: "prueba" });
    // vacaciones por la acción, y un día de cada tipo: completo (7 h 30), medio día (4 h) y por horas (6 h), más un festivo del mes que viene
    const marca = await accion<any>(page, "trabajo.marcar_dias", { area, tipo: "Vacaciones", desde: `${ym}-10`, hasta: `${ym}-12`, motivo: "vacaciones" });
    assert.equal(marca.dias_marcados, 3);
    for (const [dia, salida] of [["03", "15:30"], ["04", "12:00"], ["05", "14:00"]] as const) await accion(page, "trabajo.registrar_turno", { area, fecha: `${ym}-${dia}`, entrada: "08:00", salida, estado: "Programado", motivo: "plan" });
    await accion(page, "trabajo.registrar_festivo", { area, fecha: `${siguiente}-15`, nombre: "Aniversario", motivo: "festivo" });

    await page.goto(`/a/${area}`);
    await page.getByRole("link", { name: "Calendario", exact: true }).click();
    const cal = page.locator('[data-calendario="calendario"]');
    await cal.waitFor();
    // la leyenda con los tipos que hay, cada uno con su marca de forma y su nombre
    const leyenda = cal.getByRole("list", { name: "Leyenda de colores" });
    for (const tipo of ["Día completo", "Medio día", "Por horas", "Vacaciones"]) await leyenda.getByText(tipo, { exact: true }).waitFor();
    assert.equal(await cal.getByRole("columnheader").first().innerText(), "lun", "la semana empieza en lunes");
    // las vacaciones son una barra de tres días; cada día anuncia su fecha y cuántos eventos tiene
    const celda = (dia: string, mes = ym) => cal.locator(`[data-fecha="${mes}-${dia}"]`);
    for (const d of ["10", "11", "12"]) assert.match((await celda(d).getAttribute("aria-label")) ?? "", /1 evento/);
    assert.match((await celda("09").getAttribute("aria-label")) ?? "", /sin eventos/);
    assert.equal(await cal.locator(".cal-ev.cat-4").count() >= 3 || nombre === "teléfono", true);
    if (nombre === "teléfono") assert.ok((await celda("10").locator(".cal-punto.cat-4").count()) === 1, "en el teléfono el evento es un punto con su forma");

    // otro mes: el siguiente, con su festivo; y de vuelta a hoy
    await cal.getByRole("button", { name: "Mes siguiente" }).click();
    await cal.getByRole("button", { name: rotuloDe(siguiente) }).waitFor();
    // la rejilla del mes llega antes que sus eventos: se espera a que la celda los traiga
    await cal.locator(`[data-fecha="${siguiente}-15"][aria-label*="1 evento"]`).waitFor();
    await cal.getByRole("button", { name: "Hoy" }).click();
    await cal.getByRole("button", { name: rotuloDe(ym) }).waitFor();

    // teclado: AvPág al mes siguiente, RePág de vuelta, Inicio a hoy, flechas entre días
    await celda(hoyMx().slice(8)).focus();
    await page.keyboard.press("PageDown");
    await cal.getByRole("button", { name: rotuloDe(siguiente) }).waitFor();
    // sin esperar a nada: la tecla siguiente llega con el día del mes nuevo ya enfocado
    await page.keyboard.press("PageUp");
    await page.keyboard.press("PageDown");
    await page.keyboard.press("PageUp");
    await cal.getByRole("button", { name: rotuloDe(ym) }).waitFor();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("role")), "gridcell");
    await page.keyboard.press("Home");
    await cal.getByRole("button", { name: "Hoy" }).isDisabled();

    // saltar a un mes tocando el título
    await cal.getByRole("button", { name: rotuloDe(ym) }).click();
    const selector = page.getByRole("dialog", { name: "Ir a un mes" });
    await selector.waitFor();
    await selector.getByRole("button", { name: "Año siguiente" }).click();
    await selector.getByRole("button", { name: "Ene", exact: true }).click();
    await cal.getByRole("button", { name: rotuloDe(`${Number(ym.slice(0, 4)) + 1}-01`) }).waitFor();
    await cal.getByRole("button", { name: "Hoy" }).click();

    // la vista se recuerda por bloque: la semana sigue siendo semana al recargar
    await cal.getByRole("button", { name: "Semana", exact: true }).click();
    await cal.getByRole("button", { name: "Semana", exact: true }).and(page.locator("[aria-pressed=true]")).waitFor();
    await page.reload();
    await cal.getByRole("button", { name: "Semana", exact: true }).and(page.locator("[aria-pressed=true]")).waitFor();
    await cal.getByRole("button", { name: "Mes", exact: true }).click();

    if (nombre === "teléfono") {
      // deslizar con el dedo: a la izquierda, el mes siguiente; a la derecha, el anterior
      const deslizar = (de: number, a: number) =>
        page.evaluate(([x0, x1]) => {
          const el = document.querySelector('[data-calendario="calendario"] .cal-contenido')!;
          const ev = (tipo: string, x: number) => el.dispatchEvent(new PointerEvent(tipo, { bubbles: true, pointerType: "touch", pointerId: 7, clientX: x, clientY: 420 }));
          ev("pointerdown", x0!);
          ev("pointerup", x1!);
        }, [de, a]);
      await deslizar(320, 120);
      await cal.getByRole("button", { name: rotuloDe(siguiente) }).waitFor();
      await deslizar(100, 320);
      await cal.getByRole("button", { name: rotuloDe(ym) }).waitFor();
      // un gesto vertical no cambia de mes
      await page.evaluate(() => {
        const el = document.querySelector('[data-calendario="calendario"] .cal-contenido')!;
        el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", pointerId: 8, clientX: 200, clientY: 300 }));
        el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch", pointerId: 8, clientX: 210, clientY: 480 }));
      });
      await cal.getByRole("button", { name: rotuloDe(ym) }).waitFor();
      // todo cabe: sin desbordar y con controles de 44 px
      const m = await page.evaluate(() => ({
        ancho: document.documentElement.scrollWidth,
        ventana: window.innerWidth,
        chicos: [...document.querySelectorAll<HTMLElement>('[data-calendario="calendario"] .boton, [data-calendario="calendario"] .cal-vista, [data-calendario="calendario"] .cal-rotulo')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 44).map((e) => (e.textContent ?? "").trim()),
      }));
      assert.deepEqual(m.chicos, [], "controles de menos de 44 px");
      assert.ok(m.ancho <= m.ventana, `más ancho que la pantalla (${m.ancho} > ${m.ventana})`);
    }

    // tocar un día muestra sus eventos
    await celda("10").click();
    await cal.getByRole("region", { name: /Eventos del/ }).getByText("Vacaciones").first().waitFor();
    await ctx.close();
  }

  // el calendario genérico (Casa): al tocar un día ofrece añadir con la fecha puesta
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("casa"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "casa.crear_casa", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "casa" });
  await page.goto(`/a/${area}`);
  await page.getByRole("link", { name: "Vencimientos y despensa" }).click();
  const cal = page.locator('[data-calendario="calendario"]');
  await cal.waitFor();
  await cal.locator(`[data-fecha="${ym}-12"]`).click();
  await cal.getByRole("button", { name: "Añadir en esta fecha" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.waitFor();
  assert.equal(await ficha.getByLabel("Fecha", { exact: true }).inputValue(), `${ym}-12`);
  await ctx.close();
});

test("la tarjeta «¿Trabajaste hoy?»: un día de horario ya cuenta solo y «No fui» registra la ausencia", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("solo"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio: await espacioPersonal(page), nombre: "Trabajo", motivo: "mi trabajo" });
  await accion(page, "trabajo.definir_empleo", { area, nombre: "Tienda", moneda: "MXN", ingreso: ayer(), motivo: "prueba" });
  await accion(page, "trabajo.definir_horario", { area, empleo: "Tienda", nombre: "Todos", dias: ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"], entrada: "00:00", salida: "00:01", motivo: "prueba" });
  await page.goto(`/a/${area}`);
  const tarjeta = page.getByRole("group", { name: "¿Trabajaste hoy?" });
  await tarjeta.getByText("✓ Sí (se cuenta solo)").waitFor();
  assert.equal((await accion<any>(page, "trabajo.resumen_trabajo", { area, campos: ["turnos_recientes"] })).turnos_recientes.length >= 1, true);
  await tarjeta.getByRole("button", { name: "No fui" }).click();
  await tarjeta.getByRole("button", { name: "Falta" }).click();
  await page.locator(".aviso.ver").getByText("Anotado: hoy no fuiste (falta)").waitFor();
  await tarjeta.waitFor({ state: "detached" });
  await ctx.close();
});

test("con sueldo fijo no se ficha: se marca el día y no hay registro de horas", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("fijo"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio: await espacioPersonal(page), nombre: "Trabajo", motivo: "mi trabajo" });
  await accion(page, "trabajo.definir_empleo", { area, nombre: "Planta", moneda: "MXN", ingreso: ayer(), periodo_pago: "Semanal", sueldo_periodo: "5000", motivo: "prueba" });
  await accion(page, "trabajo.definir_horario", { area, empleo: "Planta", nombre: "Todos", dias: ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"], entrada: "00:00", salida: "00:01", motivo: "prueba" });
  await page.goto(`/a/${area}`);
  const tarjeta = page.getByRole("group", { name: "¿Trabajaste hoy?" });
  await tarjeta.waitFor();
  await page.getByText(/^Te pagan el /).waitFor();
  assert.equal(await page.getByRole("button", { name: /Fichar/ }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Guardar turno" }).count(), 0);
  assert.equal(await tarjeta.getByRole("button", { name: /Llegué tarde/ }).count(), 0);
  await tarjeta.getByRole("button", { name: "Sí trabajé" }).click();
  await page.locator(".aviso.ver").getByText("Anotado: trabajaste hoy").waitFor();
  await tarjeta.waitFor({ state: "detached" });
  await page.getByText("Hoy trabajado").waitFor();
  // un día anterior que no fue trabajo, sin horas
  await page.getByText("Marcar otro día").click();
  await page.getByLabel("Día", { exact: true }).fill(ayer());
  await page.getByRole("group", { name: "¿Qué fue ese día?" }).getByRole("button", { name: "Vacaciones" }).click();
  await page.locator(".aviso.ver").getByText(/Anotado: .*vacaciones/).waitFor();
  // con nómina, lo pagado lo dicen los recibos: no hay «Cobro» que capturar
  assert.equal(await page.getByRole("button", { name: "Anotar cobro" }).count(), 1);
  await accion(page, "trabajo.activar_parte", { area, parte: "nomina", motivo: "prueba" });
  await page.reload();
  await page.getByText(/^Te pagan el /).waitFor();
  assert.equal(await page.getByRole("button", { name: "Anotar cobro" }).count(), 0);
  await ctx.close();
});

test("a 390 px, un área nueva con sueldo fijo no habla de horas; con un empleo por horas vuelve todo", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("sinhoras"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio: await espacioPersonal(page), nombre: "Trabajo", motivo: "mi trabajo" });
  await accion(page, "trabajo.definir_empleo", { area, nombre: "Oficina", moneda: "MXN", ingreso: ayer(), periodo_pago: "Quincenal", sueldo_periodo: "8000", motivo: "prueba" });
  await accion(page, "trabajo.definir_horario", { area, empleo: "Oficina", nombre: "Todos", dias: ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"], entrada: "00:00", salida: "00:01", motivo: "prueba" });
  await page.goto(`/a/${area}`);
  await page.getByRole("group", { name: "¿Trabajaste hoy?" }).waitFor();
  await page.getByText("Ganado en el periodo (estimado)").waitFor();
  const pestanas = page.getByRole("navigation", { name: "Tableros" });
  await pestanas.getByRole("link", { name: "Horas y pago" }).waitFor({ state: "detached" });
  assert.deepEqual(await pestanas.getByRole("link").allTextContents(), ["Hoy", "Calendario"]);
  for (const texto of [/Horas del periodo/, /Horas de esta semana/, /Últimos turnos/, /Promedio por hora/]) assert.equal(await page.getByText(texto).count(), 0, String(texto));
  for (const nombre of [/Fichar/, /Hice horas extra/, /Guardar turno/]) assert.equal(await page.getByRole("button", { name: nombre }).count(), 0, String(nombre));
  const m = await medidas(page);
  assert.deepEqual([m.campos, m.controles], [[], []]);
  assert.ok(m.ancho <= m.ventana, `la página se sale de la pantalla: ${m.culpables.join(", ")}`);
  

  // un empleo por horas: las horas vuelven
  await accion(page, "trabajo.definir_empleo", { area, nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", motivo: "prueba" });
  await page.reload();
  await page.getByText("Horas del periodo").waitFor();
  assert.deepEqual(await pestanas.getByRole("link").allTextContents(), ["Hoy", "Calendario", "Horas y pago"]);
  await ctx.close();
});
