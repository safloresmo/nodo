import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { fotoDePrueba } from "./fotos-de-prueba.ts";

// Las tarjetas del Inicio: una por área, cada una con lo suyo. Con CAPTURAS=<carpeta> también deja las imágenes para revisarlas.
let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const COMPUTADORA = { viewport: { width: 1280, height: 900 } } as const;
const dia = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date(Date.now() + n * 86_400_000));
const carta = (page: Page, nombre: string) => page.getByRole("region", { name: `${nombre}, de un vistazo` });

/** Repite una operación de dinero con el código de confirmación que pide el servidor. */
async function confirmando(page: Page, id: string, entrada: object) {
  const res = await page.request.post(`/api/v1/acciones/${id}`, { data: entrada });
  const cuerpo = await res.json();
  if (res.ok()) return cuerpo;
  assert.ok(cuerpo.detalle?.confirmacion, `${id}: ${JSON.stringify(cuerpo)}`);
  return accion(page, id, { ...entrada, confirmacion: cuerpo.detalle.confirmacion });
}

interface Areas { [modulo: string]: string }

/** Una persona con un área de cada módulo y una libre; con `datos`, lo mínimo en cada una para que la tarjeta tenga qué decir. */
async function sembrar(page: Page, datos: boolean, usuario: string): Promise<Areas> {
  const espacio = await espacioPersonal(page);
  const crear = async (modulo: string, accionId: string, nombre = modulo[0]!.toUpperCase() + modulo.slice(1)) => (await accion(page, accionId, { espacio, nombre, motivo: "prueba" })) as { area: string; colecciones: Record<string, string> };
  const recetario = await accion<{ area: string }>(page, "recetario.agregar_recetario", { espacio });
  const [finanzas, trabajo, salud, proyectos, deseados, impuestos, casa] = [
    await crear("finanzas", "finanzas.crear_finanzas"),
    await crear("trabajo", "trabajo.crear_trabajo"),
    await crear("salud", "salud.crear_salud"),
    await crear("proyectos", "proyectos.crear_proyectos"),
    await crear("deseados", "deseados.crear_deseados", "Por comprar"),
    await crear("impuestos", "impuestos.crear_impuestos"),
    await crear("casa", "casa.crear_casa"),
  ];
  const libre = await accion<{ area: string; colecciones?: Record<string, string> }>(page, "nucleo.crear_area", { espacio, nombre: "Libre", motivo: "prueba" });
  const areas = { recetario: recetario.area, finanzas: finanzas.area, trabajo: trabajo.area, salud: salud.area, proyectos: proyectos.area, deseados: deseados.area, impuestos: impuestos.area, casa: casa.area, libre: libre.area };
  if (!datos) return areas;

  const cuenta = await accion<{ registro: string }>(page, "nucleo.crear_registro", { coleccion: finanzas.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area: finanzas.area, cuenta: "Nómina", saldo: "12000.00", motivo: "saldo" });
  await accion(page, "nucleo.crear_registro", { coleccion: finanzas.colecciones.recurrentes, datos: { nombre: "Luz", monto: "540.00", moneda: "MXN", frecuencia: "mensual", siguiente_fecha: dia(5), cuenta: cuenta.registro, estado: "activo" }, unidad: "pesos", motivo: "cargo" });

  await accion(page, "trabajo.definir_empleo", { area: trabajo.area, nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", motivo: "empleo" });
  await confirmando(page, "trabajo.definir_tarifa", { area: trabajo.area, por_hora: "125.00", motivo: "tarifa" });
  await accion(page, "trabajo.definir_horario", { area: trabajo.area, nombre: "Tarde", dias: ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"], entrada: "14:00", salida: "21:30", motivo: "horario" });
  await accion(page, "trabajo.registrar_turno", { area: trabajo.area, fecha: dia(-8), entrada: "14:00", salida: "21:30", motivo: "turno" });

  await accion(page, "salud.registrar_peso", { area: salud.area, kilos: 81.2, fecha: dia(-6), motivo: "peso" });
  await accion(page, "salud.registrar_peso", { area: salud.area, kilos: 80.4, fecha: dia(-3), motivo: "peso" });
  await accion(page, "salud.registrar_peso", { area: salud.area, kilos: 79.8, fecha: dia(-1), motivo: "peso" });
  await accion(page, "nucleo.crear_registro", { coleccion: salud.colecciones.metas, datos: { tipo: "peso", valor: 75, inicio: 82 }, motivo: "meta" });
  await accion(page, "nucleo.crear_registro", { coleccion: salud.colecciones.agenda, datos: { fecha: dia(4), que: "Revisión con el doctor", tipo: "Cita médica", hora: "09:30" }, motivo: "cita" });

  await accion(page, "proyectos.nuevo_proyecto", { area: proyectos.area, nombre: "Huerto en casa", etapa: "Construcción", motivo: "proyecto" });
  await accion(page, "proyectos.nuevo_proyecto", { area: proyectos.area, nombre: "Libro de recetas", etapa: "Diseño", motivo: "proyecto" });
  await accion(page, "proyectos.anadir_tarea_proyecto", { area: proyectos.area, proyecto: "Huerto en casa", tarea: "Comprar macetas", vence: dia(-2), motivo: "tarea" });
  await accion(page, "proyectos.anadir_tarea_proyecto", { area: proyectos.area, proyecto: "Libro de recetas", tarea: "Elegir las fotos", vence: dia(6), motivo: "tarea" });

  await accion(page, "deseados.desear", { area: deseados.area, cosa: "Audífonos", precio: "2899.00", motivo: "deseo" });
  await accion(page, "deseados.desear", { area: deseados.area, cosa: "Lámpara de mesa", precio: "620.00", motivo: "deseo" });

  await accion(page, "impuestos.registrar_deduccion", { area: impuestos.area, concepto: "Consulta", monto: "1250.00", fecha: dia(-60), entra_al_tope: true, motivo: "deducción" });

  await accion(page, "casa.anadir_al_super", { area: casa.area, cosa: "Leche", cantidad: "2", motivo: "súper" });
  await accion(page, "casa.anadir_al_super", { area: casa.area, cosa: "Pan", motivo: "súper" });
  await accion(page, "casa.definir_quehacer", { area: casa.area, tarea: "Sacar la basura", cada_dias: 2, rotacion: [usuario], responsable: usuario, proxima: dia(-1), motivo: "quehacer" });
  await accion(page, "casa.registrar_vencimiento", { area: casa.area, concepto: "Servicio del boiler", fecha: dia(9), tipo: "Mantenimiento", motivo: "vencimiento" });

  // el área libre, con una nota suya
  const notas = (await accion<{ areas: { coleccion: string }[] }>(page, "nucleo.leer_notas", { area: libre.area })).areas[0]!.coleccion;
  await accion(page, "nucleo.crear_registro", { coleccion: notas, datos: { clase: "observacion", texto: "Aquí guardo lo que voy descubriendo del patio." }, motivo: "nota" });

  // el Recetario: cinco recetas, la primera con foto
  const ids: string[] = [];
  for (const nombre of ["Arroz con pollo", "Sopa de lentejas", "Tacos de papa", "Pan de elote", "Ensalada de nopales"]) {
    const r = await accion<{ id: string }>(page, "recetario.subir_receta", { nombre, tipo_comida: "comida", ingredientes: [{ cantidad: 2, unidad: "taza", nombre: "arroz" }], pasos: ["Cocer todo."] });
    ids.push(r.id);
  }
  const subida = await page.request.post(`/api/receta/${ids[4]}/foto`, { data: fotoDePrueba([196, 61, 52], [244, 150, 90]), headers: { "content-type": "image/png" } });
  assert.equal(subida.status(), 204);
  return areas;
}

/** Nada se sale de la pantalla ni de su tarjeta. */
async function sinDesborde(page: Page) {
  const m = await page.evaluate(() => ({
    ancho: document.documentElement.scrollWidth - innerWidth,
    fuera: [...document.querySelectorAll<HTMLElement>(".vistazo *")].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().right > e.closest(".vistazo")!.getBoundingClientRect().right + 1).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${e.className}`),
  }));
  assert.ok(m.ancho <= 0, `la página se sale ${m.ancho} px`);
  assert.deepEqual(m.fuera, []);
}

/** Las capturas del inicio, tarjeta por tarjeta, cuando se pide. */
async function capturar(page: Page, nombre: string) {
  const carpeta = process.env.CAPTURAS;
  if (!carpeta) return;
  mkdirSync(carpeta, { recursive: true });
  await page.waitForTimeout(700);
  await page.locator(".vistazos").screenshot({ path: `${carpeta}/${nombre}.png` });
}

const esperarTarjetas = async (page: Page) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.locator(".vistazo").nth(7).waitFor();
  await page.waitForFunction(() => ![...document.querySelectorAll(".vistazo .vz-cuerpo")].some((e) => /Cargando…/.test(e.textContent ?? "")), undefined, { timeout: 15_000 });
};

const temas = [["claro", "light"], ["oscuro", "dark"]] as const;

test("sin nada cargado, cada tarjeta dice cómo empezar y lleva a su área", async () => {
  for (const [dispositivo, ajustes] of [["390", TELEFONO], ["1280", COMPUTADORA]] as const) {
    for (const [tema, esquema] of temas) {
      const contexto = await entorno.contexto({ ...ajustes, colorScheme: esquema });
      const page = await contexto.newPage();
      const u1 = usuarioNuevo("vacio");
  await registrarse(page, u1);
      await page.getByRole("heading", { name: "Inicio" }).waitFor();
      const areas = await sembrar(page, false, u1);
      await esperarTarjetas(page);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.tema), tema === "claro" ? "claro" : "oscuro");

      await carta(page, "Recetario").getByText("Aún no hay recetas. Sube la primera.").waitFor();
      await carta(page, "Trabajo").getByText("Agrega un empleo y define tu horario.").waitFor();
      await carta(page, "Finanzas").getByText("Agrega una cuenta y registra tu primer movimiento.").waitFor();
      await carta(page, "Salud").getByText("Conecta una fuente de salud o registra tu primer peso.").waitFor();
      await carta(page, "Proyectos").getByText("Crea un proyecto y anota el siguiente paso.").waitFor();
      await carta(page, "Por comprar").getByText("Agrega algo que quieras y cuándo te gustaría tenerlo.").waitFor();
      // Impuestos vive dentro de Finanzas: no es tarjeta aparte y su renglón lleva a su página
      assert.equal(await carta(page, "Impuestos").count(), 0);
      assert.equal(await carta(page, "Finanzas").getByRole("link", { name: "Todavía sin estimado" }).getAttribute("href"), `/a/${areas.impuestos}`);
      await carta(page, "Casa").getByText(/Esta casa todavía es de una persona/).waitFor();
      await carta(page, "Libre").getByText("Agrega el primer dato que quieras consultar aquí.").waitFor();
      // nada se queda en «Cargando…» ni en un cero de protagonista
      assert.equal(await page.locator(".vistazo").getByText("Cargando…").count(), 0);
      assert.equal(await page.locator(".vistazo .vz-principal", { hasText: /^\$?0(\.00)?$/ }).count(), 0);
      // cada primer paso lleva al área
      for (const [nombre, id] of [["Recetario", areas.recetario], ["Trabajo", areas.trabajo], ["Libre", areas.libre]] as const) {
        assert.equal(await carta(page, nombre).locator("a.vz-paso").getAttribute("href"), `/a/${id}`);
      }
      await sinDesborde(page);
      await capturar(page, `vacio-${dispositivo}-${tema}`);
      await contexto.close();
    }
  }
});

test("con datos, cada tarjeta dice cómo va y qué sigue, en teléfono y en computadora, claro y oscuro", async () => {
  const contexto = await entorno.contexto({ ...COMPUTADORA, colorScheme: "light" });
  const page = await contexto.newPage();
  const u2 = usuarioNuevo("datos");
  await registrarse(page, u2);
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const areas = await sembrar(page, true, u2);
  const pedidos: string[] = [];
  page.on("request", (r) => /\/acciones\//.test(r.url()) && pedidos.push(r.url().split("/acciones/")[1]!));
  await esperarTarjetas(page);

  const recetario = carta(page, "Recetario");
  await recetario.getByText("5 recetas").waitFor();
  assert.equal(await recetario.locator(".vz-fotos li").count(), 4);
  // las más nuevas primero; la que tiene foto la muestra del propio servidor
  await recetario.getByText("Ensalada de nopales").waitFor();
  const foto = recetario.locator("img").first();
  await foto.waitFor();
  assert.match((await foto.getAttribute("src")) ?? "", /^\/api\/receta\/[0-9a-f-]{36}\/foto\?v=\d+/);
  await page.waitForFunction((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0, await foto.elementHandle());
  assert.equal(await recetario.locator("img").count(), 1, "las recetas sin foto no llevan un icono roto");

  const trabajo = carta(page, "Trabajo");
  await trabajo.getByText("Próximo turno").waitFor();
  assert.match(await trabajo.innerText(), /(Hoy|Mañana), 14:00 a 21:30/);
  await trabajo.getByText("Te deben").waitFor();
  assert.match(await trabajo.innerText(), /\$937\.50/);

  const finanzas = carta(page, "Finanzas");
  await finanzas.locator(".vz-principal", { hasText: "$12,000.00" }).waitFor();
  await finanzas.getByText("Disponible").waitFor();
  assert.equal(await finanzas.getByRole("link", { name: /Luz/ }).getAttribute("href"), `/a/${areas.finanzas}/vence`);

  const salud = carta(page, "Salud");
  await salud.getByText("79.8").waitFor();
  assert.ok(await salud.getByRole("img", { name: "Tus últimos pesajes" }).isVisible());
  await salud.getByText("Revisión con el doctor", { exact: false }).waitFor();
  await salud.getByRole("img", { name: /por ciento de tu meta/ }).waitFor();
  assert.equal(await salud.getByText(/Tomé agua|Dormí bien|racha/i).count(), 0, "los hábitos sin registrar no se muestran");

  const proyectos = carta(page, "Proyectos");
  await proyectos.getByText("2 proyectos activos").waitFor();
  await proyectos.getByText("1 pendiente").waitFor();
  await proyectos.getByText(/Elegir las fotos|Comprar macetas/).first().waitFor();

  const deseados = carta(page, "Por comprar");
  await deseados.getByText("2 cosas por comprar").waitFor();
  assert.match(await deseados.innerText(), /\$3,519\.00/);
  assert.equal(await deseados.locator(".vz-fotos li").count(), 2);

  assert.equal(await carta(page, "Impuestos").count(), 0);
  await carta(page, "Finanzas").getByRole("link", { name: "Todavía sin estimado" }).waitFor();

  const casa = carta(page, "Casa");
  await casa.getByText("Sacar la basura").waitFor();
  await casa.getByText("Súper pendiente").waitFor();
  assert.match(await casa.innerText(), /2/);
  await casa.getByText(/Servicio del boiler, en 9 días/).waitFor();

  const libre = carta(page, "Libre");
  await libre.getByText("Aquí guardo lo que voy descubriendo del patio.").waitFor();

  // no más de dos lecturas por tarjeta (las de Finanzas y las del área libre, con su tablero, son tres a lo más)
  const porAccion = pedidos.reduce<Record<string, number>>((m, p) => ((m[p] = (m[p] ?? 0) + 1), m), {});
  for (const accionId of ["trabajo.resumen_trabajo", "salud.resumen_salud", "proyectos.resumen_proyectos", "deseados.resumen_deseados", "impuestos.resumen_impuestos", "casa.resumen_casa", "recetario.buscar_recetas", "finanzas.resumen"]) {
    assert.ok((porAccion[accionId] ?? 0) <= 1, `${accionId} se pidió ${porAccion[accionId]} veces`);
  }

  // toda la tarjeta lleva al área; ninguna anida un enlace o un botón dentro de otro enlace
  assert.equal(await page.locator(".vistazo a a, .vistazo a button, .vistazo button a").count(), 0);
  assert.equal(await page.locator(".vistazo h2 a").count(), 8);
  for (const [nombre, id] of Object.entries({ Trabajo: areas.trabajo, Casa: areas.casa, Libre: areas.libre })) {
    assert.equal(await carta(page, nombre).getByRole("heading", { level: 2 }).getByRole("link").getAttribute("href"), `/a/${id}`);
  }
  await sinDesborde(page);
  await capturar(page, "datos-1280-claro");
  await contexto.close();

});

test("con datos de verdad ninguna tarjeta deja un hueco: ni abajo ni en medio", async () => {
  for (const [tema, esquema] of temas) {
    const contexto = await entorno.contexto({ ...COMPUTADORA, colorScheme: esquema });
    const page = await contexto.newPage();
    const u = usuarioNuevo("huecos");
    await registrarse(page, u);
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const areas = await sembrar(page, true, u);
    // varias cuentas, una deuda y gasto en dos meses: junto al resumen de Finanzas sale su gráfica alta
    const { colecciones } = (await accion<{ areas: { area: string; colecciones: { coleccion: string; clave: string }[] }[] }>(page, "nucleo.listar_areas", {})).areas.find((x) => x.area === areas.finanzas)! as { colecciones: { coleccion: string; clave: string }[] };
    const cuentas = colecciones.find((c) => c.clave === "cuentas")!.coleccion;
    for (const [nombre, clase, saldo] of [["Ahorro", "ahorro", "20000.00"], ["Efectivo", "efectivo", "10000.00"], ["Tarjeta", "credito", "-5000.00"]] as const) {
      await accion(page, "nucleo.crear_registro", { coleccion: cuentas, datos: { nombre, clase, moneda: "MXN" }, motivo: "cuenta" });
      await accion(page, "finanzas.saldo_inicial", { area: areas.finanzas, cuenta: nombre, saldo, motivo: "saldo" });
    }
    for (const [dias, monto] of [[0, "350.00"], [-32, "900.00"], [-33, "120.00"]] as const) await accion(page, "finanzas.registrar_movimiento", { area: areas.finanzas, cuenta: "Nómina", clase: "gasto", monto, concepto: `Gasto ${dias}`, fecha: dia(dias), motivo: "gasto" });
    // un estimado de impuestos ya calculado: armarlo completo es cosa de sus propias pruebas
    await page.route("**/acciones/impuestos.resumen_impuestos", async (r) => {
      const real = await r.fetch();
      const datos = await real.json();
      await r.fulfill({ response: real, json: { ...datos, ingresos: { ...datos.ingresos, gravado: "3500.00" }, estimado: { ...datos.estimado, saldo: { impuesto: "70.00", retenido: "370.00", pagos: "0.00", neto: "-300.00", sentido: "a_favor" } } } });
    });
    await esperarTarjetas(page);
    const finanzas = carta(page, "Finanzas");
    await finanzas.locator(".hoja").nth(1).waitFor();
    assert.match((await finanzas.locator(".vz-cuerpo").innerText()).replace(/\s+/g, " "), /^Libre después de deudas \$35,630\.00 En cuentas y ahorro \$40,630\.00 Debes \$5,000\.00 Ahorro \$20,000\.00 Nómina \$[\d,.]+ Efectivo \$10,000\.00 Cierre de mes Ver el mes Sigue Luz/);
    await finanzas.getByRole("link", { name: "Saldo a favor (estimado) $300.00" }).waitFor();
    await carta(page, "Proyectos").getByText("Construcción 1").waitFor();
    const huecos = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".vistazo .vz-cuerpo")].flatMap((hoja) => {
        const caja = hoja.getBoundingClientRect();
        const tramos = [...hoja.querySelectorAll<HTMLElement>("p, dt, dd, li, svg, img, .vz-barra, .rec-foto, .boton")].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0).sort((a, b) => a.top - b.top);
        let fin = caja.top + parseFloat(getComputedStyle(hoja).paddingTop);
        let mayor = 0;
        for (const r of tramos) {
          mayor = Math.max(mayor, r.top - fin);
          fin = Math.max(fin, r.bottom);
        }
        mayor = Math.max(mayor, caja.bottom - parseFloat(getComputedStyle(hoja).paddingBottom) - fin);
        return mayor > 72 ? [`${hoja.closest("section")!.getAttribute("aria-label")}: ${Math.round(mayor)} px vacíos de ${Math.round(caja.height)}`] : [];
      }),
    );
    await sinDesborde(page);
    await capturar(page, `llenas-1280-${tema}`);
    assert.deepEqual(huecos, []);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300); // las gráficas se miden otra vez al cambiar de ancho
    await sinDesborde(page);
    await finanzas.getByText("Gastado este mes").first().waitFor();
    await capturar(page, `llenas-390-${tema}`);
    await contexto.close();
  }
});

test("la tarjeta entera abre su área, y lo que tiene destino propio va a su sitio", async () => {
  const contexto = await entorno.contexto(COMPUTADORA);
  const page = await contexto.newPage();
  const u3 = usuarioNuevo("enlaces");
  await registrarse(page, u3);
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const areas = await sembrar(page, true, u3);
  await esperarTarjetas(page);

  // un clic en medio de la tarjeta de Trabajo, sobre su texto, abre el área (el enlace del título cubre la tarjeta: se hace clic en el punto, no en el texto)
  await carta(page, "Trabajo").getByText("Próximo turno").click({ force: true });
  await page.waitForURL(`**/a/${areas.trabajo}`);
  await page.goto("/");
  await esperarTarjetas(page);
  // el enlace de lo que vence va a «Lo que vence», no al área
  await carta(page, "Finanzas").getByRole("link", { name: /Luz/ }).click();
  await page.waitForURL(`**/a/${areas.finanzas}/vence`);
  // con el teclado: el título es el único tope de la tarjeta
  await page.goto("/");
  await esperarTarjetas(page);
  await carta(page, "Trabajo").getByRole("link", { name: /^Trabajo/ }).focus();
  await page.keyboard.press("Enter");
  await page.waitForURL(`**/a/${areas.trabajo}`);
  await contexto.close();
});

test("el Recetario muestra su fila de recetas en el teléfono y una receta sin foto lleva su nombre", async () => {
  const contexto = await entorno.contexto(TELEFONO);
  const page = await contexto.newPage();
  const u4 = usuarioNuevo("recetas");
  await registrarse(page, u4);
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const areas = await sembrar(page, true, u4);
  await esperarTarjetas(page);
  const recetario = carta(page, "Recetario");
  const visibles = await recetario.locator(".vz-fotos li").evaluateAll((l) => l.filter((e) => e.getClientRects().length > 0).length);
  assert.equal(visibles, 3, "en 390 px caben tres");
  assert.ok((await recetario.locator("a.vz-paso").count()) === 0, "con recetas no hay primer paso");
  await capturar(page, "datos-390-claro-recetario");
  const nombre = recetario.getByText("Ensalada de nopales").first();
  await nombre.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await nombre.click({ force: true });
  await page.waitForURL(`**/a/${areas.recetario}`);
  await contexto.close();

  // en teléfono, claro y oscuro, con datos
  for (const [tema, esquema] of temas) {
    const c = await entorno.contexto({ ...TELEFONO, colorScheme: esquema });
    const p = await c.newPage();
    const u5 = usuarioNuevo("telefono");
  await registrarse(p, u5);
    await p.getByRole("heading", { name: "Inicio" }).waitFor();
    await sembrar(p, true, u5);
    await esperarTarjetas(p);
    await sinDesborde(p);
    // los enlaces que se tocan miden 44 px
    const chicos = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>(".vistazo a, .vistazo button")].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 43.5).map((e) => `${e.textContent?.trim().slice(0, 25)}: ${Math.round(e.getBoundingClientRect().height)}`));
    assert.deepEqual(chicos, []);
    await capturar(p, `datos-390-${tema}`);
    await c.close();
  }
  const c = await entorno.contexto({ ...COMPUTADORA, colorScheme: "dark" });
  const p = await c.newPage();
  const u6 = usuarioNuevo("oscuro");
  await registrarse(p, u6);
  await p.getByRole("heading", { name: "Inicio" }).waitFor();
  await sembrar(p, true, u6);
  await esperarTarjetas(p);
  await sinDesborde(p);
  await capturar(p, "datos-1280-oscuro");
  await c.close();
});

test("con «ocultar importes» ninguna tarjeta enseña dinero ni peso", async () => {
  const contexto = await entorno.contexto(COMPUTADORA);
  const page = await contexto.newPage();
  const u7 = usuarioNuevo("oculta");
  await registrarse(page, u7);
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await sembrar(page, true, u7);
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await esperarTarjetas(page);
  await carta(page, "Finanzas").getByText("Disponible").waitFor();
  const texto = await page.locator(".vistazos").innerText();
  for (const prohibido of ["12,000", "937.50", "3,519", "2,899", "540", "79.8", "−0.", "1,250"]) assert.ok(!texto.includes(prohibido), `se ve «${prohibido}»`);
  assert.ok(texto.includes("•••••"), "los importes se cambian por puntos");
  // el nombre accesible dice «oculto», no el número
  assert.ok((await carta(page, "Finanzas").getByLabel("oculto").count()) > 0);
  await contexto.close();
});

test("si una lectura falla, la tarjeta dice que no se pudo leer y «Reintentar» la trae", async () => {
  const contexto = await entorno.contexto(COMPUTADORA);
  const page = await contexto.newPage();
  const u8 = usuarioNuevo("falla");
  await registrarse(page, u8);
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await sembrar(page, true, u8);
  let fallando = true;
  await page.route("**/acciones/trabajo.resumen_trabajo", (ruta) => (fallando ? ruta.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "interno", mensaje: "falló" }) }) : ruta.continue()));
  await esperarTarjetas(page);
  const trabajo = carta(page, "Trabajo");
  await trabajo.getByText("No se pudo leer esta área ahora.").waitFor();
  assert.equal(await carta(page, "Casa").getByText("No se pudo leer esta área ahora.").count(), 0, "una tarjeta no arrastra a las demás");
  fallando = false;
  await trabajo.getByRole("button", { name: "Reintentar" }).click();
  await trabajo.getByText("Próximo turno").waitFor();
  await contexto.close();
});

test("en las pantallas de cada área ninguna hoja deja un hueco grande por dentro", async () => {
  for (const [ancho, ajustes] of [[1280, COMPUTADORA], [390, TELEFONO]] as const) {
    for (const [tema, esquema] of temas) {
      const contexto = await entorno.contexto({ ...ajustes, colorScheme: esquema });
      const page = await contexto.newPage();
      const u = usuarioNuevo("huecosareas");
      await registrarse(page, u);
      await page.getByRole("heading", { name: "Inicio" }).waitFor();
      const areas = await sembrar(page, true, u);
      const rutas = [`/a/${areas.finanzas}`, `/a/${areas.finanzas}/finanzas/semanas`, `/a/${areas.salud}`, `/a/${areas.salud}/salud/agenda`, `/a/${areas.salud}/salud/animo`, `/a/${areas.casa}`, `/a/${areas.trabajo}`, `/a/${areas.deseados}`];
      const vistos: string[] = [];
      for (const ruta of rutas) {
        await page.goto(ruta);
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(500);
        const huecos = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>("main .hoja")].filter((h) => h.getClientRects().length > 0 && !h.parentElement?.closest(".hoja") && !h.matches(".foco, .fin-puedes") && !h.querySelector(".cal-dia, .mapa, .comparacion, table")).flatMap((hoja) => {
            const caja = hoja.getBoundingClientRect();
            const tramos = [...hoja.querySelectorAll<HTMLElement>("p, dt, dd, li, h2, svg, img, canvas, .boton, button, input")].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0).sort((a, b) => a.top - b.top);
            let fin = caja.top + parseFloat(getComputedStyle(hoja).paddingTop);
            let mayor = 0;
            for (const r of tramos) {
              mayor = Math.max(mayor, r.top - fin);
              fin = Math.max(fin, r.bottom);
            }
            mayor = Math.max(mayor, caja.bottom - parseFloat(getComputedStyle(hoja).paddingBottom) - fin);
            return mayor > 120 ? [`${hoja.querySelector("h2, header")?.textContent?.slice(0, 30) ?? hoja.className} [${hoja.parentElement?.className}]: ${Math.round(mayor)} px vacíos de ${Math.round(caja.height)}`] : [];
          }),
        );
        vistos.push(...huecos.map((h) => `${ruta.split("/").slice(3).join("/") || "portada"} · ${h}`));
      }
      assert.deepEqual(vistos, [], `${ancho} ${tema}`);
      await contexto.close();
    }
  }
});
