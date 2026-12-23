import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { CLAVE, type Entorno, abrirMenuDelArea, accion, delMenu, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

/** Cuenta nueva con su primera área, creada desde la pantalla. Devuelve el id del área. */
async function cuentaConArea(page: Page, prefijo: string, nombre = "Casa"): Promise<string> {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("button", { name: "Crear mi primera área" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill(nombre);
  await page.getByRole("dialog").getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+$/);
  return page.url().split("/a/")[1]!;
}

const haceDias = (n: number) => new Intl.DateTimeFormat("en-CA").format(new Date(Date.now() - n * 86_400_000));
const bloques = (page: Page) => page.locator("section.bloque");
const titulos = (page: Page) => bloques(page).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
/** El aviso sale antes de que el tablero termine de repintarse: se espera a que los bloques estén en ese orden, sin leer a medias. */
async function esperarTitulos(page: Page, esperados: string[]): Promise<void> {
  await page.waitForFunction((t) => JSON.stringify([...document.querySelectorAll("section.bloque")].map((e) => e.getAttribute("aria-label"))) === JSON.stringify(t), esperados);
  assert.deepEqual(await titulos(page), esperados);
}

test("una cuenta nueva arma área, colección, tablero y bloques solo desde la pantalla", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await cuentaConArea(page, "edu");
  const aviso = page.locator(".aviso.ver");

  // colección con tres campos: texto con opciones, dinero y fecha
  await delMenu(page, "Colecciones", "link");
  await page.getByRole("button", { name: "Nueva colección" }).click();
  await page.getByLabel("Nombre de la colección").fill("Gastos");
  const campos = page.locator(".campo-editor");
  await campos.nth(0).getByRole("textbox", { name: /^Etiqueta/ }).fill("Categoría");
  await campos.nth(0).getByLabel("Valores permitidos").fill("Comida\nCasa\nOcio");
  await page.getByRole("button", { name: "Añadir campo" }).click();
  await campos.nth(1).getByRole("textbox", { name: /^Etiqueta/ }).fill("Monto");
  await campos.nth(1).getByLabel("Tipo").selectOption("dinero");
  await page.getByRole("button", { name: "Añadir campo" }).click();
  await campos.nth(2).getByRole("textbox", { name: /^Etiqueta/ }).fill("Fecha");
  await campos.nth(2).getByLabel("Tipo").selectOption("fecha");
  await page.getByRole("button", { name: "Crear colección" }).click();
  await aviso.getByText("Se creó «Gastos».").waitFor();

  // el camino corto: un tablero con una lista
  await page.getByRole("button", { name: "Crear un tablero con una lista de esta colección" }).click();
  await page.waitForURL(/\/a\/[^/]+\/[^/]+$/);
  const lista = page.locator('section[aria-label="Gastos"], section.sin-datos');
  await lista.getByText("Todavía no hay registros.").waitFor();

  // tres registros por la ficha
  const gastos: [string, string, string][] = [
    ["Comida", "120.50", "2026-12-01"],
    ["Casa", "300", "2026-12-05"],
    ["Comida", "79.50", "2026-12-09"],
  ];
  for (const [categoria, monto, fecha] of gastos) {
    await lista.getByRole("button", { name: "Añadir" }).first().click();
    const ficha = page.getByRole("dialog");
    await ficha.getByLabel("Categoría").selectOption(categoria);
    await ficha.getByLabel("Monto").fill(monto);
    await ficha.getByLabel("Fecha").fill(fecha);
    await ficha.getByRole("button", { name: "Añadir", exact: true }).click();
    await aviso.getByText("Registro añadido").waitFor();
  }
  await lista.getByText("$79.50").waitFor();
  assert.equal(await lista.locator(".fila-lista").count(), 3);

  // el aviso de «Registro añadido» no pasa al modo edición
  await delMenu(page, "Editar tablero");
  await page.getByRole("toolbar", { name: "Edición del tablero" }).waitFor();
  await page.locator(".aviso:not(.ver)").waitFor({ timeout: 2000 });

  // una cifra de suma
  await page.getByRole("button", { name: "Añadir bloque" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Cifra/ }).click();
  await page.getByRole("dialog").getByLabel("Título (opcional)").fill("Total gastado");
  await page.getByRole("dialog").getByLabel("Qué se calcula").selectOption("suma");
  await page.getByRole("dialog").getByRole("combobox", { name: /^Campo/ }).selectOption({ label: "Monto" });
  await page.getByRole("dialog").getByRole("button", { name: "Añadir", exact: true }).click();
  await aviso.getByText("Se añadió «Total gastado».").waitFor();

  // barras por el campo de texto
  await page.getByRole("button", { name: "Añadir bloque" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Barras/ }).click();
  await page.getByRole("dialog").getByLabel("Título (opcional)").fill("Por categoría");
  await page.getByRole("dialog").getByRole("combobox", { name: /^Campo de texto/ }).selectOption({ label: "Categoría" });
  await page.getByRole("dialog").getByRole("button", { name: "Añadir", exact: true }).click();
  await aviso.getByText("Se añadió «Por categoría».").waitFor();
  await esperarTitulos(page, ["Gastos", "Total gastado", "Por categoría"]);

  // un ancho y un movimiento
  const barraCifra = page.getByRole("group", { name: "Editar Total gastado" });
  await barraCifra.getByRole("combobox", { name: /^Ancho/ }).selectOption("6");
  await aviso.getByText("«Total gastado» ahora ocupa 6 columnas.").waitFor();
  await page.getByRole("button", { name: "Mover Por categoría antes" }).click();
  await aviso.getByText("«Por categoría» pasó al lugar 2.").waitFor();
  await page.getByRole("button", { name: "Listo" }).click();
  await page.getByRole("toolbar", { name: "Edición del tablero" }).waitFor({ state: "detached" });

  // lo que se ve, con los valores exactos y después de recargar
  for (const recargar of [false, true]) {
    if (recargar) await page.reload();
    await esperarTitulos(page, ["Gastos", "Por categoría", "Total gastado"]);
    const cifra = page.getByRole("region", { name: "Total gastado" });
    assert.match(await cifra.locator(".cifra-valor").innerText(), /\$500\.00/);
    assert.equal(await cifra.evaluate((e) => (e as HTMLElement).style.getPropertyValue("--ancho")), "6");
    const barras = page.getByRole("region", { name: "Por categoría" });
    await barras.locator("table tbody tr").nth(1).waitFor({ state: "attached" });
    assert.equal(await barras.locator(".col-barra").count(), 2);
    // lo mismo que dice la gráfica, como tabla para quien no la ve
    const filas = await barras.locator("table tbody tr").allInnerTexts();
    assert.deepEqual(filas.map((f) => f.replace(/\s+/g, " ").trim()), ["Comida 2", "Casa 1"]);
  }
  await contexto.close();
});

test("cada tipo de bloque se añade por el formulario y queda pintado con datos, sin error", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  const area = await cuentaConArea(page, "tip");
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", {
    area,
    clave: "gastos",
    nombre: "Gastos",
    campos: {
      concepto: { tipo: "texto", requerido: true, etiqueta: "Concepto" },
      categoria: { tipo: "texto", etiqueta: "Categoría", opciones: ["Comida", "Casa", "Ocio"] },
      monto: { tipo: "dinero", etiqueta: "Monto", moneda: "MXN" },
      cantidad: { tipo: "numero", etiqueta: "Cantidad" },
      fecha: { tipo: "fecha", etiqueta: "Fecha" },
      pagado: { tipo: "booleano", etiqueta: "Pagado" },
    },
    motivo: "prueba",
  });
  const categorias = ["Comida", "Casa", "Ocio"];
  for (let i = 0; i < 15; i++) {
    await accion(page, "nucleo.crear_registro", {
      coleccion,
      datos: { concepto: `Gasto ${i + 1}`, categoria: categorias[i % 3], monto: 100 * (i + 1), cantidad: i + 1, fecha: haceDias(i * 3 - 6), pagado: i % 2 === 0 },
      unidad: "pesos",
      motivo: "prueba",
    });
  }
  await accion(page, "nucleo.crear_tablero", { area, nombre: "Resumen", definicion: { bloques: [] }, motivo: "prueba" });
  await page.reload();

  const aviso = page.locator(".aviso.ver");
  const dlg = page.getByRole("dialog");
  const campo = (nombre: string) => dlg.getByRole("combobox", { name: new RegExp(`^${nombre}`) });
  const columna = (nombre: string) => dlg.getByRole("checkbox", { name: nombre });
  const anadir = async (tipo: RegExp, titulo: string, llenar: () => Promise<unknown>) => {
    await page.getByRole("button", { name: /^(Añadir bloque|Añadir el primer bloque)$/ }).first().click();
    await dlg.getByRole("button", { name: tipo }).click();
    await dlg.getByLabel("Título (opcional)").fill(titulo);
    await dlg.getByRole("combobox", { name: /^Colección/ }).waitFor();
    await llenar();
    await dlg.getByRole("button", { name: "Añadir", exact: true }).click();
    await aviso.getByText(`Se añadió «${titulo}».`).waitFor();
  };
  const configurar = async (titulo: string, llenar: () => Promise<unknown>) => {
    await page.getByRole("button", { name: `Configurar ${titulo}` }).click();
    await dlg.getByRole("button", { name: "Añadir una condición" }).waitFor();
    await llenar();
    await dlg.getByRole("button", { name: "Guardar", exact: true }).click();
    await aviso.getByText(/^Se guardó/).waitFor();
  };

  await delMenu(page, "Editar tablero");
  await anadir(/^Lista/, "Mayores gastos", async () => {
    for (const c of ["Concepto", "Categoría", "Monto"]) await columna(c).check();
    await campo("Ordenar por").selectOption({ label: "Monto" });
    await dlg.getByLabel("Sentido").selectOption("desc");
    await dlg.getByLabel("Cuántos registros").fill("5");
  });
  await anadir(/^Fichas/, "Fichas de gasto", async () => {
    await campo("Campo del título").selectOption({ label: "Concepto" });
    await columna("Monto").check();
    await dlg.getByLabel("Cuántas fichas").fill("4");
  });
  await anadir(/^Línea/, "Gasto por semana", async () => {
    await campo("Campo de fecha").selectOption({ label: "Fecha" });
    await campo("Campo que se grafica").selectOption({ label: "Monto" });
    await dlg.getByLabel("Un punto por").selectOption("semana");
    await dlg.getByLabel(/^Línea de referencia/).fill("500");
  });
  await anadir(/^Progreso/, "Presupuesto", async () => {
    await dlg.getByLabel("Qué se calcula").selectOption("suma");
    await campo("Campo").selectOption({ label: "Monto" });
    await dlg.getByLabel(/^Meta/).fill("20000");
  });
  await anadir(/^Calendario/, "Agenda", async () => {
    await campo("Campo de fecha").selectOption({ label: "Fecha" });
    await campo("Qué se escribe").selectOption({ label: "Concepto" });
  });
  await anadir(/^Barras/, "Barras por semana", async () => {
    await dlg.getByLabel("Una barra por").selectOption("fecha");
    await campo("Campo de fecha").selectOption({ label: "Fecha" });
    await dlg.getByLabel("Periodo").selectOption("semana");
    await dlg.getByLabel("Qué mide cada barra").selectOption("suma");
    await campo("Campo que se suma").selectOption({ label: "Monto" });
  });

  // reconfigurar: otra vista del calendario y otro periodo de la línea, sin meta
  await configurar("Agenda", async () => dlg.getByLabel("Vista").selectOption("semana"));
  await configurar("Gasto por semana", async () => {
    await dlg.getByLabel("Un punto por").selectOption("dia");
    await dlg.getByLabel(/^Línea de referencia/).fill("");
  });
  await page.getByRole("button", { name: "Listo" }).click();
  await page.getByRole("toolbar", { name: "Edición del tablero" }).waitFor({ state: "detached" });
  await page.reload();
  await bloques(page).nth(5).waitFor();

  assert.deepEqual(await titulos(page), ["Mayores gastos", "Fichas de gasto", "Gasto por semana", "Presupuesto", "Agenda", "Barras por semana"]);
  await page.getByRole("region", { name: "Mayores gastos" }).locator(".fila-lista").first().waitFor();
  assert.equal(await page.getByRole("region", { name: "Mayores gastos" }).locator(".fila-lista").count(), 5);
  assert.equal(await page.getByRole("region", { name: "Fichas de gasto" }).getByRole("button").count() >= 4, true);
  assert.match(await page.getByRole("region", { name: "Presupuesto" }).innerText(), /\$12,000\.00/);
  assert.match(await page.getByRole("region", { name: "Presupuesto" }).innerText(), /60\s%/);
  assert.equal(await page.getByRole("region", { name: "Agenda" }).locator(".cal-sem-dia").count(), 7);
  assert.equal(await page.getByRole("region", { name: "Gasto por semana" }).locator("svg").count() > 0, true);
  assert.equal(await page.getByRole("region", { name: "Barras por semana" }).locator(".col-barra").count(), 7);
  assert.equal(await page.locator("section.bloque [role=alert]").count(), 0);
  assert.equal(await page.getByText("No se pudo mostrar este bloque.").count(), 0);

  // filtros de la lista: igual, desde, hasta y «hoy»
  const filas = page.getByRole("region", { name: "Mayores gastos" }).locator(".fila-lista");
  const probar = async (campoFiltro: string, condicion: string | null, valor: (() => Promise<unknown>) | null, esperadas: number) => {
    await delMenu(page, "Editar tablero");
    await configurar("Mayores gastos", async () => {
      while (await dlg.getByRole("button", { name: "Quitar condición" }).count()) await dlg.getByRole("button", { name: "Quitar condición" }).first().click();
      await dlg.getByRole("button", { name: "Añadir una condición" }).click();
      await dlg.getByRole("combobox", { name: /^Campo/ }).last().selectOption({ label: campoFiltro });
      if (condicion) await dlg.getByRole("combobox", { name: /^Condición/ }).selectOption(condicion);
      await valor?.();
      await dlg.getByLabel("Cuántos registros").fill("20");
    });
    await page.getByRole("button", { name: "Listo" }).click();
    await page.getByRole("toolbar", { name: "Edición del tablero" }).waitFor({ state: "detached" });
    // el tablero se vuelve a leer después de guardar: se espera a que las filas lleguen a la cuenta
    const limite = Date.now() + 5000;
    while ((await filas.count()) !== esperadas && Date.now() < limite) await page.waitForTimeout(100);
    assert.equal(await filas.count(), esperadas, `${campoFiltro} ${condicion}`);
  };
  await probar("Categoría", null, () => campo("Valor").selectOption("Comida"), 5);
  await probar("Fecha", null, () => dlg.getByRole("checkbox", { name: "Hoy" }).check(), 1);
  await probar("Fecha", "hasta", () => dlg.getByRole("checkbox", { name: "Hoy" }).check(), 13);
  await probar("Fecha", "desde", () => dlg.getByRole("checkbox", { name: "Hoy" }).check(), 3);
  await probar("Fecha", "desde", () => dlg.getByLabel(/^Fecha/).last().fill(haceDias(15)), 8);
  await probar("Monto", "desde", () => dlg.getByLabel(/^Valor/).fill("1000"), 6);
  await probar("Pagado", null, () => dlg.getByRole("combobox", { name: /^Valor/ }).selectOption("false"), 7);
  await contexto.close();
});

test("quien tiene nivel «datos» añade registros pero no ve nada de definir; con «leer» no ve «Añadir»", async () => {
  const ctxAna = await entorno.contexto();
  const ana = await ctxAna.newPage();
  await registrarse(ana, usuarioNuevo("ana"));
  await ana.waitForURL("**/");
  const { espacio } = await accion(ana, "nucleo.crear_espacio", { nombre: "Casa compartida" });
  const areas: Record<string, string> = {};
  for (const nombre of ["Cocina", "Jardín", "Taller"]) {
    const { area } = await accion(ana, "nucleo.crear_area", { espacio, nombre, motivo: "prueba" });
    const { coleccion } = await accion(ana, "nucleo.crear_coleccion", { area, clave: "cosas", nombre: "Cosas", campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" } }, motivo: "prueba" });
    await accion(ana, "nucleo.crear_registro", { coleccion, datos: { cosa: "existente" }, motivo: "prueba" });
    await accion(ana, "nucleo.crear_tablero", { area, nombre: "Lista", definicion: { bloques: [{ id: "cosas", tipo: "lista", ancho: 12, opciones: { titulo: "Cosas", coleccion, campos: ["cosa"] } }] }, motivo: "prueba" });
    areas[nombre] = area;
  }
  await ana.goto(`/espacios/${espacio}`);
  const invitar = ana.locator("section.hoja").filter({ has: ana.getByRole("heading", { name: "Invitar", exact: true }) });
  await invitar.getByLabel("Cocina").selectOption("datos");
  await invitar.getByLabel("Jardín").selectOption("leer");
  await invitar.getByLabel("Taller").selectOption("definicion");
  await invitar.getByRole("button", { name: "Crear enlace de invitación" }).click();
  const enlace = await invitar.getByLabel("Enlace de invitación").inputValue();

  const ctxBeto = await entorno.contexto();
  const beto = await ctxBeto.newPage();
  await beto.goto(enlace);
  await beto.getByRole("link", { name: "Crear cuenta" }).click();
  const usuario = usuarioNuevo("beto");
  await beto.getByLabel("Nombre", { exact: true }).fill(usuario);
  await beto.getByLabel("Nombre de usuario").fill(usuario);
  await beto.getByLabel("Correo").fill(`${usuario}@ejemplo.test`);
  await beto.getByLabel("Contraseña").fill(CLAVE);
  await beto.getByRole("button", { name: "Crear cuenta" }).click();
  await beto.waitForURL(/\/a\//);

  // con «datos»: añade registros y no se le ofrece nada de definir
  await beto.goto(`/a/${areas.Cocina}`);
  const cosas = beto.getByRole("region", { name: "Cosas" });
  await cosas.getByRole("button", { name: "existente" }).waitFor();
  await cosas.getByRole("button", { name: "Añadir" }).click();
  await beto.getByRole("dialog").getByLabel("Cosa").fill("de Beto");
  await beto.getByRole("dialog").getByRole("button", { name: "Añadir", exact: true }).click();
  await beto.locator(".aviso.ver").getByText("Registro añadido").waitFor();
  await cosas.getByRole("button", { name: "de Beto" }).waitFor();

  // al cambiar de página, el aviso pendiente se cierra
  await beto.waitForTimeout(400);
  await beto.getByRole("navigation", { name: "Áreas" }).getByRole("link", { name: "Taller" }).click();
  await beto.waitForURL(`**/a/${areas.Taller}**`);
  await beto.locator(".aviso:not(.ver)").waitFor({ timeout: 2000 });
  await beto.goBack();
  await cosas.getByRole("button", { name: "de Beto" }).waitFor();
  await abrirMenuDelArea(beto);
  for (const nombre of ["Editar tablero", "Nuevo tablero", "Colecciones", "Archivar"]) {
    assert.equal(await beto.getByRole("button", { name: nombre, exact: true }).count() + (await beto.getByRole("link", { name: nombre, exact: true }).count()) + (await beto.locator("summary", { hasText: nombre }).count()), 0, nombre);
  }

  // por dirección directa, las colecciones se ven pero no se pueden cambiar
  await beto.goto(`/a/${areas.Cocina}/colecciones`);
  await beto.getByText("No tienes permiso para cambiar las colecciones de esta área.").waitFor();
  assert.equal(await beto.getByRole("button", { name: /Nueva colección|Abrir/ }).count(), 0);

  // con «leer»: ve los datos, pero no «Añadir» ni casillas que cambiar
  await beto.goto(`/a/${areas["Jardín"]}`);
  await beto.getByRole("region", { name: "Cosas" }).getByRole("button", { name: "existente" }).waitFor();
  await beto.getByRole("link", { name: "Lista" }).waitFor();
  assert.equal(await beto.getByRole("button", { name: "Añadir" }).count(), 0);
  await abrirMenuDelArea(beto);
  assert.equal(await beto.getByRole("button", { name: "Editar tablero" }).count(), 0);

  // con «definicion» sí se ofrece todo
  await beto.goto(`/a/${areas.Taller}`);
  await abrirMenuDelArea(beto);
  await beto.getByRole("button", { name: "Editar tablero" }).waitFor();
  await beto.getByRole("button", { name: "Nuevo tablero" }).waitFor();
  await beto.getByRole("link", { name: "Colecciones" }).waitFor();
  await Promise.all([ctxAna.close(), ctxBeto.close()]);
});

test("el orden de los campos de una colección se guarda, con teclado y con arrastre, y sobrevive a recargar", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 1800 } });
  const page = await contexto.newPage();
  const area = await cuentaConArea(page, "ord");
  const f = (etiqueta: string) => ({ tipo: "texto", etiqueta });
  // claves de distinta longitud: la base las ordenaría por largo si el orden no se guardara aparte
  await accion(page, "nucleo.crear_coleccion", { area, clave: "orden", nombre: "Orden", campos: { largo_largo: f("Primero"), z: f("Segundo"), medio: f("Tercero") }, motivo: "prueba" });
  await page.goto(`/a/${area}/colecciones`);
  await page.getByRole("button", { name: "Abrir la colección Orden" }).click();
  const etiquetas = () => page.locator(".campo-editor").evaluateAll((li) => li.map((e) => (e.querySelector("input") as HTMLInputElement).value));
  await page.locator(".campo-editor").nth(2).waitFor();
  assert.deepEqual(await etiquetas(), ["Primero", "Segundo", "Tercero"]);

  // arrastre: «Segundo» pasa al lugar de «Primero»
  await page.getByRole("button", { name: "Arrastrar Segundo" }).dragTo(page.locator(".campo-editor").nth(0));
  assert.deepEqual(await etiquetas(), ["Segundo", "Primero", "Tercero"]);

  // teclado: «Tercero» sube dos lugares con Enter y el foco se queda en su botón
  await page.getByRole("button", { name: "Subir Tercero" }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  assert.deepEqual(await etiquetas(), ["Tercero", "Segundo", "Primero"]);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Bajar Tercero");

  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await page.locator(".aviso.ver").getByText("Se guardó «Orden».").waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Abrir la colección Orden" }).click();
  await page.locator(".campo-editor").nth(2).waitFor();
  assert.deepEqual(await etiquetas(), ["Tercero", "Segundo", "Primero"]);
  await contexto.close();
});
