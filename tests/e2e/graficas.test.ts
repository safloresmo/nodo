import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { BrowserContext, Locator, Page } from "playwright-core";
import { sembrarTodo, type Sembrado } from "./datos-ricos.ts";
import { type Entorno, accion, delMenu, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Los tableros llenos de datos inventados: cada uno muestra sus gráficas, nada se sale de la pantalla,
// las gráficas se cambian de forma, se recorren con el teclado y respetan «reducir movimiento».

let entorno: Entorno;
let sembrado: Sembrado;
let estado: Awaited<ReturnType<BrowserContext["storageState"]>>;

before(async () => {
  entorno = await levantar();
  const contexto = await entorno.contexto({ viewport: { width: 1440, height: 900 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("graf"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  sembrado = await sembrarTodo(page);
  estado = await contexto.storageState();
  await contexto.close();
});
after(() => entorno?.parar());

/** Cambia la forma de una gráfica desde su control discreto. */
async function forma(hoja: Locator, nombre: string): Promise<void> {
  await hoja.getByRole("button", { name: /Cambiar la forma de la gráfica/ }).click();
  await hoja.getByRole("button", { name: nombre, exact: true }).click();
}
const formaActual = async (hoja: Locator) => (await hoja.getByRole("button", { name: /Cambiar la forma de la gráfica/ }).getAttribute("aria-label")) ?? "";

const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const COMPUTADORA = { viewport: { width: 1440, height: 900 } } as const;
const abrir = (disp: typeof TELEFONO | typeof COMPUTADORA, extra: object = {}) => entorno.contexto({ storageState: estado, ...disp, ...extra });

// [módulo, tablero, gráficas como mínimo, listas como máximo]
const ESPERADO: [string, string, number, number][] = [
  ["finanzas", "Finanzas", 9, 5],
  ["finanzas", "Inversiones", 4, 4],
  ["finanzas", "Deudas", 3, 2],
  ["finanzas", "Ingresos", 4, 1],
  ["finanzas", "Proyecciones", 3, 1],
  ["casa", "Hoy en casa", 1, 5],
  ["casa", "Vencimientos y despensa", 2, 2],
  ["salud", "Cuerpo", 5, 1],
  ["salud", "Rutina", 2, 1],
  ["salud", "Hoy", 3, 2],
  ["salud", "Entrenamiento", 3, 2],
  ["salud", "Alimentación", 1, 2],
  ["trabajo", "Tablero", 3, 2],
  ["trabajo", "Semana", 1, 2],
  ["proyectos", "Mis proyectos", 3, 1],
  ["proyectos", "Bitácora e ideas", 2, 2],
  ["estudio", "Semestre", 0, 1], // el avance por materia lo dibuja el panel de Estudio
  ["estudio", "Estudio y apuntes", 3, 1],
  ["viajes", "Viajes", 0, 2],
  ["viajes", "Maleta y gastos", 0, 2],
  ["deseados", "Por comprar", 1, 1],
];

for (const [nombre, disp] of [["teléfono", TELEFONO], ["computadora", COMPUTADORA]] as const) {
  test(`en ${nombre}: cada tablero muestra sus gráficas, ninguna falla y nada es más ancho que la pantalla`, async () => {
    const contexto = await abrir(disp, { reducedMotion: "reduce" });
    const page = await contexto.newPage();
    const errores: string[] = [];
    page.on("pageerror", (e) => errores.push(e.message));
    for (const [modulo, tablero, graficas, listas] of ESPERADO) {
      const t = sembrado.tableros[modulo]!.find((x) => x.nombre === tablero)!;
      await page.goto(`/a/${sembrado.areas[modulo]}/${t.tablero}`);
      await page.locator(".rejilla .hoja").first().waitFor();
      await page.waitForTimeout(150);
      const medidas = await page.evaluate(() => ({
        // una gráfica que aún no tiene con qué dibujarse sale como renglón de «Todavía sin datos»
        graficas: document.querySelectorAll(".hoja .grafica, .hoja .progreso, .hoja .mini, .sin-datos li").length,
        listas: document.querySelectorAll(".hoja .lista-filas").length,
        fallas: document.querySelectorAll(".rejilla .estado[role=alert]").length,
        pagina: document.documentElement.scrollWidth - innerWidth,
        hojas: Math.max(...[...document.querySelectorAll<HTMLElement>(".rejilla > .hoja")].map((h) => h.getBoundingClientRect().right - innerWidth)),
      }));
      const donde = `${nombre}, ${modulo}/${tablero}`;
      assert.ok(medidas.graficas >= graficas, `${donde}: ${medidas.graficas} gráficas, se esperaban ${graficas}`);
      assert.ok(medidas.listas <= listas, `${donde}: ${medidas.listas} listas, como mucho ${listas}`);
      assert.equal(medidas.fallas, 0, `${donde}: un bloque falló`);
      assert.ok(medidas.pagina <= 0, `${donde}: la página se sale ${medidas.pagina}px`);
      assert.ok(medidas.hojas <= 1, `${donde}: una hoja se sale ${medidas.hojas}px`);
    }
    assert.deepEqual(errores, []);
    await contexto.close();
  });
}

for (const ancho of [1440, 1920]) {
  test(`a ${ancho} px cada fila de la rejilla llega al borde derecho, en cada tablero`, async () => {
    const contexto = await entorno.contexto({ storageState: estado, viewport: { width: ancho, height: 900 }, reducedMotion: "reduce" });
    const page = await contexto.newPage();
    for (const [modulo, tablero] of ESPERADO) {
      const t = sembrado.tableros[modulo]!.find((x) => x.nombre === tablero)!;
      await page.goto(`/a/${sembrado.areas[modulo]}/${t.tablero}`);
      await page.locator(".rejilla .hoja").first().waitFor();
      const cortas = await page.evaluate(() => {
        const rejilla = document.querySelector<HTMLElement>(".rejilla")!;
        const borde = rejilla.getBoundingClientRect().right;
        const filas = new Map<number, number>();
        for (const h of rejilla.querySelectorAll<HTMLElement>(":scope > .hoja")) {
          const r = h.getBoundingClientRect();
          if (r.height > 0) filas.set(Math.round(r.top), Math.max(filas.get(Math.round(r.top)) ?? 0, r.right));
        }
        return [...filas].filter(([, fin]) => borde - fin > 2).map(([top, fin]) => `fila en ${top}: faltan ${Math.round(borde - fin)} px`);
      });
      assert.deepEqual(cortas, [], `${modulo}/${tablero} a ${ancho} px`);
    }
    await contexto.close();
  });
}

test("a 1280 px ninguna hoja queda más corta que la más alta de su fila, en cada tablero", async () => {
  const contexto = await entorno.contexto({ storageState: estado, viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const page = await contexto.newPage();
  // las hojas de una misma fila (mismo borde de arriba) con su alto: la diferencia con la más alta
  const cortas = (selector: string) =>
    page.evaluate((sel) => {
      const filas = new Map<number, { hoja: HTMLElement; alto: number }[]>();
      for (const hoja of document.querySelectorAll<HTMLElement>(sel)) {
        const r = hoja.getBoundingClientRect();
        if (r.height > 0) filas.set(Math.round(r.top), [...(filas.get(Math.round(r.top)) ?? []), { hoja, alto: r.height }]);
      }
      return [...filas.values()].flatMap((fila) => {
        const max = Math.max(...fila.map((x) => x.alto));
        return fila.filter((x) => max - x.alto > 2).map((x) => `${x.hoja.getAttribute("aria-label") ?? x.hoja.textContent?.slice(0, 30)}: ${x.alto.toFixed(0)} de ${max.toFixed(0)}`);
      });
    }, selector);
  for (const [modulo, tablero] of ESPERADO) {
    const t = sembrado.tableros[modulo]!.find((x) => x.nombre === tablero)!;
    await page.goto(`/a/${sembrado.areas[modulo]}/${t.tablero}`);
    await page.locator(".rejilla .hoja").first().waitFor();
    const mas = page.getByRole("button", { name: "Más gráficas" });
    if (await mas.count()) await mas.click();
    assert.deepEqual(await cortas(".rejilla > .hoja"), [], `${modulo}/${tablero}`);
  }
  await contexto.close();
});

/**
 * Lo que mide un vacío interior: el espacio entre el final de lo último que tiene contenido en una hoja (texto, dibujo o una pieza con
 * fondo, como una barra) y el borde de abajo de la hoja, contra el alto de la hoja.
 */
const vaciosInteriores = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].flatMap((hoja) => {
    const caja = hoja.getBoundingClientRect();
    if (caja.height === 0) return [];
    // eximidas, a propósito: la nota amarilla (es tan alta como su fila, como un papel pegado), la hoja que solo explica por qué está vacía
    // y la hoja junto a un calendario de mes, que es lo alto de la fila y no se puede achicar a la medida de su vecina
    const vecinas = [...(hoja.parentElement?.children ?? [])].filter((h) => h !== hoja && Math.abs(h.getBoundingClientRect().top - caja.top) < 2);
    if (hoja.classList.contains("nota") || hoja.querySelector(".estado") !== null || vecinas.some((h) => h.querySelector(".cal") !== null)) return [];
    let fin = caja.top;
    const ver = (r: DOMRect) => {
      if (r.width > 0 && r.height > 0) fin = Math.max(fin, r.bottom);
    };
    const vacio = (e: Element) => getComputedStyle(e).visibility === "hidden" || e.closest("[hidden], [inert]") !== null;
    for (const e of hoja.querySelectorAll("*")) {
      if (vacio(e)) continue;
      const estilo = getComputedStyle(e);
      if (["SVG", "svg", "IMG", "CANVAS", "INPUT", "BUTTON", "VIDEO"].includes(e.tagName) && estilo.display !== "none") ver(e.getBoundingClientRect());
      // una pieza hueca con fondo (la barra de avance, una casilla del mapa, un turno) también es contenido
      else if (e.children.length === 0 && estilo.backgroundColor !== "rgba(0, 0, 0, 0)" && estilo.display !== "none") ver(e.getBoundingClientRect());
      for (const n of e.childNodes) {
        if (n.nodeType !== Node.TEXT_NODE || !n.textContent?.trim()) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        ver(r.getBoundingClientRect());
      }
    }
    const hueco = caja.bottom - parseFloat(getComputedStyle(hoja).paddingBottom) - fin;
    return [{ nombre: hoja.getAttribute("aria-label") ?? hoja.textContent?.slice(0, 30) ?? "", alto: Math.round(caja.height), hueco: Math.round(Math.max(0, hueco)) }];
  });

/** La parte de su alto que una hoja deja sin contenido abajo, como mucho; más es un hueco que se ve. */
const UMBRAL_DE_VACIO = 0.4;
test("a 1280 px ninguna hoja de plantilla deja un vacío interior grande, en cada tablero y en el inicio", async () => {
  const contexto = await entorno.contexto({ storageState: estado, viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const page = await contexto.newPage();
  const vacios: string[] = [];
  const revisar = async (donde: string, selector: string) => {
    for (const v of await page.evaluate(vaciosInteriores, selector)) {
      if (process.env.VACIOS) console.log(donde, v.nombre, v.alto, v.hueco, (v.hueco / v.alto).toFixed(2));
      if (v.hueco / v.alto > UMBRAL_DE_VACIO) vacios.push(`${donde}: «${v.nombre}» deja ${v.hueco} de ${v.alto} px vacíos`);
    }
  };
  for (const [modulo, tablero] of ESPERADO) {
    const t = sembrado.tableros[modulo]!.find((x) => x.nombre === tablero)!;
    await page.goto(`/a/${sembrado.areas[modulo]}/${t.tablero}`);
    await page.locator(".rejilla .hoja").first().waitFor();
    const mas = page.getByRole("button", { name: "Más gráficas" });
    if (await mas.count()) await mas.click();
    await revisar(`${modulo}/${tablero}`, ".rejilla > .hoja");
  }
  await page.goto("/");
  await page.locator(".vistazo-hojas").nth(7).waitFor();
  // cada tarjeta lee lo suyo por su cuenta: se mide cuando ninguna sigue cargando
  await page.waitForFunction(() => ![...document.querySelectorAll(".vistazo-hojas > .hoja")].some((h) => h.textContent === "Cargando…"));
  await revisar("inicio", ".vistazo-hojas > .hoja");
  assert.deepEqual(vacios, []);
  await contexto.close();
});

test("un logotipo que ya cargó se sigue viendo al volver a entrar, cuando el navegador lo da de su memoria", async () => {
  const contexto = await abrir(COMPUTADORA, { reducedMotion: "reduce" });
  const page = await contexto.newPage();
  const t = sembrado.tableros.finanzas!.find((x) => x.nombre === "Finanzas")!;
  const ruta = `/a/${sembrado.areas.finanzas}/${t.tablero}`;
  const vistos = () => page.locator(".logo-marca img.listo").count();
  await page.goto(ruta);
  await page.locator(".logo-marca img.listo").first().waitFor();
  const primera = await vistos();
  assert.ok(primera > 0);
  // varias vueltas: la imagen ya está en la memoria y carga antes de que la página termine de montarse
  for (let i = 0; i < 4; i++) {
    await page.goto("/");
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    await page.goto(ruta);
    await page.locator(".rejilla .hoja").first().waitFor();
    await page.waitForFunction((n) => document.querySelectorAll(".logo-marca img.listo").length >= n, primera, { timeout: 5_000 });
  }
  await contexto.close();
});

test("en una lista, si algún renglón lleva la caja del logotipo, todos la llevan", async () => {
  const contexto = await abrir(COMPUTADORA, { reducedMotion: "reduce" });
  const page = await contexto.newPage();
  for (const [modulo, tablero] of ESPERADO.filter(([m]) => m === "finanzas")) {
    const t = sembrado.tableros[modulo]!.find((x) => x.nombre === tablero)!;
    await page.goto(`/a/${sembrado.areas[modulo]}/${t.tablero}`);
    await page.locator(".rejilla .hoja").first().waitFor();
    const desiguales = await page.evaluate(() =>
      [...document.querySelectorAll(".lista-filas")].flatMap((l) => {
        const filas = [...l.querySelectorAll(".fila-lista")];
        const con = filas.filter((f) => f.querySelector(".logo-marca")).length;
        return con === 0 || con === filas.length ? [] : [`${con} de ${filas.length}`];
      }),
    );
    assert.deepEqual(desiguales, [], `${modulo}/${tablero}`);
  }
  await contexto.close();
});

test("el inicio muestra cada área de un vistazo y cabe en teléfono y en computadora", async () => {
  for (const disp of [TELEFONO, COMPUTADORA]) {
    const contexto = await abrir(disp, { reducedMotion: "reduce" });
    const page = await contexto.newPage();
    await page.goto("/");
    await page.locator(".vistazo").first().waitFor();
    await page.locator(".vistazo-hojas").nth(7).waitFor();
    await page.locator(".vistazo-hojas .hoja .cifra-valor, .vistazo-hojas .hoja .grafica, .vistazo-hojas .hoja .progreso").nth(7).waitFor({ state: "attached" });
    await page.waitForFunction(() => [...document.querySelectorAll(".vistazo")].filter((v) => v.querySelector(".hoja") && !v.querySelector(".hoja > [role=status], .hoja > [role=alert]")).length >= 7);
    const m = await page.evaluate(() => ({
      areas: document.querySelectorAll(".vistazo").length,
      conHoja: [...document.querySelectorAll(".vistazo")].filter((v) => v.querySelector(".hoja") && !v.querySelector(".hoja > [role=status], .hoja > [role=alert]")).length,
      ancho: document.documentElement.scrollWidth - innerWidth,
    }));
    assert.equal(m.areas, 8);
    assert.ok(m.conHoja >= 7, `${m.conHoja} áreas con su cifra o su gráfica`);
    assert.ok(m.ancho <= 0);
    await contexto.close();
  }
});

test("«Registrar» queda dentro de su fila de «Hoy», sin pisar la raya, en teléfono", async () => {
  const contexto = await abrir(TELEFONO, { reducedMotion: "reduce" });
  const page = await contexto.newPage();
  await page.goto("/");
  await page.locator(".hoy-area li .boton").first().waitFor();
  const fuera = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".hoy-area li")].flatMap((li) => {
      const b = li.querySelector<HTMLElement>(".boton");
      if (!b) return [];
      const [rl, rb] = [li.getBoundingClientRect(), b.getBoundingClientRect()];
      // la raya es el borde de abajo de la fila: el botón debe terminar antes de ella, con aire
      return rb.bottom <= rl.bottom - 4 && rb.top >= rl.top ? [] : [li.textContent];
    }),
  );
  assert.deepEqual(fuera, []);
  await contexto.close();
});

test("la ficha de un registro es ancha en computadora y sus botones quedan a la vista; el ejemplo de la API no se corta", async () => {
  const contexto = await abrir(COMPUTADORA, { reducedMotion: "reduce" });
  const page = await contexto.newPage();
  await page.goto(`/a/${sembrado.areas.finanzas}`);
  await page.getByRole("region", { name: "Últimos movimientos" }).locator(".abrir-fila").first().click();
  const ficha = page.getByRole("dialog");
  await ficha.getByRole("button", { name: "Guardar" }).waitFor();
  const caja = (await ficha.boundingBox())!;
  const guardar = (await ficha.getByRole("button", { name: "Guardar" }).boundingBox())!;
  assert.ok(caja.width >= 800, `la ficha mide ${caja.width}`);
  assert.ok(guardar.y + guardar.height <= 900 && guardar.y >= 0, "Guardar queda a la vista");
  await page.keyboard.press("Escape");

  await page.goto("/integraciones/api");
  await page.locator(".copiable pre").first().waitFor();
  const cortados = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".copiable pre")].filter((p) => p.scrollWidth > p.clientWidth + 1).length);
  assert.equal(cortados, 0);
  await contexto.close();
});

test("una gráfica cambia de forma, la recuerda en el tablero y, si no se puede guardar ahí, en el dispositivo", async () => {
  const contexto = await abrir(COMPUTADORA);
  const page = await contexto.newPage();
  const area = sembrado.areas.finanzas!;
  const tablero = sembrado.tableros.finanzas![0]!.tablero;
  await page.goto(`/a/${area}/${tablero}`);
  const hoja = page.getByRole("region", { name: "Gasto por categoría" });
  // sin otra elección, «Gasto por categoría» se dibuja como bloques; la dona sigue a un toque
  await hoja.locator(".reparto-bloques").waitFor();
  await forma(hoja, "Dona");
  await hoja.locator(".reparto-dona").waitFor();
  const guardado = page.waitForResponse((r) => r.url().includes("cambiar_tablero") && r.ok());
  await forma(hoja, "Filas");
  await hoja.locator(".reparto-filas").waitFor();
  assert.match(await formaActual(hoja), /ahora Filas/);
  await guardado;
  // quedó en la definición del tablero: otra sesión la ve igual
  const vista = await accion(page, "finanzas.ver_tablero_finanzas", { tablero });
  assert.equal(vista.definicion.bloques.find((b: any) => b.id === "categorias").opciones.forma, "filas");
  await page.reload();
  await page.getByRole("region", { name: "Gasto por categoría" }).locator(".reparto-filas").waitFor();

  // sin poder escribir en el tablero, la elección queda en el dispositivo
  await page.route("**/cambiar_tablero", (r) => r.abort());
  await forma(page.getByRole("region", { name: "Gasto por categoría" }), "Apilada");
  await page.getByRole("region", { name: "Gasto por categoría" }).locator(".reparto-apilada").waitFor();
  await page.unroute("**/cambiar_tablero");
  await page.reload();
  await page.getByRole("region", { name: "Gasto por categoría" }).locator(".reparto-apilada").waitFor();
  // y la serie de líneas cambia entre área, línea y barras
  const saldo = page.getByRole("region", { name: "Saldo, semana a semana" });
  await forma(saldo, "Barras");
  await saldo.locator(".col-barra").first().waitFor();
  await forma(saldo, "Línea");
  await saldo.locator(".linea-trazo").waitFor();
  assert.equal(await saldo.locator(".plano-area").count(), 0);
  await contexto.close();
});

test("una gráfica se recorre con el teclado, anuncia su lectura y trae su tabla para lector de pantalla", async () => {
  const contexto = await abrir(COMPUTADORA, { reducedMotion: "reduce" });
  const page = await contexto.newPage();
  await page.goto(`/a/${sembrado.areas.finanzas}/${sembrado.tableros.finanzas![0]!.tablero}`);
  const hoja = page.getByRole("region", { name: "Gasto por categoría" });
  // otra prueba pudo dejar fijada otra forma en el tablero
  await forma(hoja, "Dona");
  await hoja.locator(".reparto-dona").waitFor();
  // el tablero se vuelve a leer tras fijar la forma; el cursor no debe quedar sobre la leyenda cuando cambie la página
  await page.waitForLoadState("networkidle");
  await page.mouse.move(0, 0);
  const grafica = hoja.getByRole("group", { name: /partes\. Usa las flechas/ });
  await grafica.waitFor();
  const lectura = hoja.locator(".lectura");
  assert.equal(await lectura.getAttribute("aria-live"), "polite");
  assert.match(await lectura.innerText(), /^Total:/);
  await grafica.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const segunda = (await hoja.locator(".leyenda li").nth(1).locator(".leyenda-nombre").innerText()).trim();
  const dicho = await lectura.innerText();
  assert.ok(dicho.startsWith(segunda), `la lectura debería empezar con «${segunda}» y dice «${dicho}»`);
  await page.keyboard.press("Escape");
  assert.match(await lectura.innerText(), /^Total:/);
  // la tabla trae lo mismo que la leyenda, con porcentaje
  const filas = await hoja.locator("table tbody tr").count();
  assert.equal(filas, await hoja.locator(".leyenda li").count());
  assert.equal(await hoja.locator("table caption").innerText(), "Gasto por categoría");
  // el valor sale sin depender del color: en la leyenda, con su porcentaje
  assert.match(await hoja.locator(".leyenda li").first().innerText(), /\$[\d,]+\.\d\d\s+\d+\s%/);

  // el mapa de calor se recorre por semanas (izquierda y derecha) y por días (arriba y abajo)
  const mapa = page.getByRole("region", { name: "Días de gasto" });
  const celdas = mapa.getByRole("group", { name: /Usa las flechas/ });
  await celdas.focus();
  await page.keyboard.press("ArrowDown");
  const primero = await mapa.locator(".lectura").innerText();
  await page.keyboard.press("ArrowRight");
  assert.notEqual(await mapa.locator(".lectura").innerText(), primero);
  assert.equal(await mapa.locator(".celda-dia.activa").count(), 1);
  await contexto.close();
});

test("las gráficas explican qué falta cuando no hay datos o hay pocos", async () => {
  const contexto = await abrir(COMPUTADORA, { reducedMotion: "reduce" });
  const page = await contexto.newPage();
  const espacio = sembrado.espacio;
  const vacia = await accion(page, "salud.crear_salud", { espacio, nombre: "Salud vacía", motivo: "prueba" });
  const { tableros } = await accion(page, "nucleo.listar_tableros", { area: vacia.area });
  await page.goto(`/a/${vacia.area}/${tableros.find((t: any) => t.nombre === "Hoy").tablero}`);
  await page.getByRole("region", { name: "Días que entrené" }).waitFor();
  // las que no tienen nada van juntas al final, cada una con lo que le falta
  const sinDatos = page.getByRole("region", { name: "Todavía sin datos" }).getByRole("listitem");
  await sinDatos.filter({ hasText: "Tu peso y su tendencia" }).getByText(/Aún no hay registros con fecha y valor/).waitFor();
  await page.getByRole("region", { name: "Días que entrené" }).getByText(/No hay registros en las últimas 16 semanas/).waitFor();
  await sinDatos.filter({ hasText: "Minutos entrenados esta semana" }).getByText(/Sin registros esta semana ni la anterior/).waitFor();
  await page.getByRole("region", { name: "Calorías por día" }).getByText(/Aún no hay registros con fecha y valor/).waitFor();
  await contexto.close();
});

test("con «reducir movimiento» nada se anima; sin él, las gráficas entran", async () => {
  const url = `/a/${sembrado.areas.finanzas}/${sembrado.tableros.finanzas![0]!.tablero}`;
  const quieto = await abrir(COMPUTADORA, { reducedMotion: "reduce" });
  const p1 = await quieto.newPage();
  await p1.goto(url);
  await p1.locator(".hoja .grafica").first().waitFor();
  await p1.waitForTimeout(300);
  assert.equal(await p1.evaluate(() => document.getAnimations().length), 0);
  await quieto.close();

  const normal = await abrir(COMPUTADORA, { reducedMotion: "no-preference" });
  const p2 = await normal.newPage();
  await p2.goto(url);
  await p2.waitForFunction(() => document.querySelector(".plano .linea-trazo") !== null && document.getAnimations().length > 0, null, { timeout: 5000 });
  // lo que se anima es solo transform, opacity y clip-path; el anillo se llena con su propio trazo
  const propiedades = await p2.evaluate(() => [...new Set(document.getAnimations().flatMap((a) => ((a.effect as KeyframeEffect | null)?.getKeyframes() ?? []).flatMap((k) => Object.keys(k))))].filter((k) => !["offset", "easing", "composite", "computedOffset"].includes(k)));
  for (const p of propiedades) assert.ok(["transform", "opacity", "clipPath", "strokeDasharray"].includes(p), `se anima ${p}`);
  await normal.close();
});

test("el editor fija la forma de una gráfica", async () => {
  const contexto = await abrir(COMPUTADORA, { reducedMotion: "reduce" });
  const page = await contexto.newPage();
  await page.goto(`/a/${sembrado.areas.finanzas}/${sembrado.tableros.finanzas![0]!.tablero}`);
  await delMenu(page, "Editar tablero");
  await page.getByRole("button", { name: "Configurar Gasto por categoría" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Forma de la gráfica").selectOption("apilada");
  await dlg.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.locator(".aviso.ver").getByText(/^Se guardó/).waitFor();
  const vista = await accion(page, "finanzas.ver_tablero_finanzas", { tablero: sembrado.tableros.finanzas![0]!.tablero });
  assert.equal(vista.definicion.bloques.find((b: any) => b.id === "categorias").opciones.forma, "apilada");
  await contexto.close();
});

test("tu dinero por día: se eligen los meses o las fechas, y al revés lo dice", async () => {
  for (const [w, captura] of [[390, "movil"], [1440, "escritorio"]] as const) {
    const c = await entorno.contexto({ storageState: estado, viewport: { width: w, height: 900 }, colorScheme: "dark" });
    const page = await c.newPage();
    const t = sembrado.tableros.finanzas!.find((x) => x.nombre === "Proyecciones")!;
    await page.goto(`/a/${sembrado.areas.finanzas}/${t.tablero}`);
    const hoja = page.locator(".rejilla .hoja", { hasText: "Tu dinero, día por día" });
    const plano = hoja.locator(".plano");
    const dias = async () => Number((await plano.getAttribute("aria-label"))!.match(/(\d+) puntos/)![1]);
    await plano.waitFor();
    assert.ok((await dias()) >= 60 && (await dias()) <= 63, "abre con dos meses");
    await hoja.getByRole("button", { name: "6 meses" }).click();
    assert.ok((await dias()) >= 181);
    await hoja.getByRole("button", { name: "Fechas" }).click();
    const desde = await hoja.getByLabel("Desde").inputValue();
    const mas = (n: number) => new Date(Date.parse(desde) + n * 86_400_000).toISOString().slice(0, 10);
    await hoja.getByLabel("Desde").fill(mas(5));
    await hoja.getByLabel("Hasta").fill(mas(19));
    assert.equal(await dias(), 15);
    if (process.env.SALIDA) await hoja.screenshot({ path: `${process.env.SALIDA}/rango-${captura}.png` });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nada se sale de la pantalla");
    await hoja.getByLabel("Hasta").fill(mas(1));
    await hoja.getByText("No hay días que mostrar entre esas fechas.").waitFor();
    await c.close();
  }
});

test("Finanzas abre con el patrimonio neto, luego el plan y luego lo demás", async () => {
  for (const [w, h] of [[390, 844], [1440, 900]] as const) {
    const c = await entorno.contexto({ storageState: estado, viewport: { width: w, height: h }, colorScheme: "dark" });
    const page = await c.newPage();
    await page.goto(`/a/${sembrado.areas.finanzas}`);
    const arriba = async (selector: string) => (await page.locator(selector).first().boundingBox())!.y;
    await page.locator(".panel-en-rejilla .fin-puedes").waitFor();
    await page.locator(".panel-en-rejilla .fin-plan").first().waitFor();
    const orden = [await arriba(".rejilla-area > .hoja"), await arriba(".fin-plan"), await arriba(".fin-puedes"), await arriba(".rejilla-area > .hoja:has-text(\"Lo que vence pronto\")")];
    assert.deepEqual(orden, [...orden].sort((a, b) => a - b), `a ${w} px: ${orden}`);
    assert.match(await page.locator(".rejilla-area > .hoja").first().innerText(), /Patrimonio neto/);
    assert.ok(orden[0]! < h / 2, "el patrimonio se ve al entrar");
    if (process.env.SALIDA) await page.screenshot({ path: `${process.env.SALIDA}/orden-${w}.png`, fullPage: true });
    await c.close();
  }
});
