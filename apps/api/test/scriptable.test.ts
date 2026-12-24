import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cargadorScriptable } from "@nodo/blocks";
import { coloresDeTokens, guionScriptable } from "../src/scriptable.ts";
import { correr } from "./scriptable-falso.ts";

// El guion de Scriptable de los widgets, con un Scriptable falso (apps/api/test/scriptable-falso.ts).
const ORIGEN = "https://nodo.ejemplo.test";
const TOKEN = `nodo_w_${"A1b2".repeat(10)}`;
const ENLACE = `${ORIGEN}/w/${TOKEN}`;
const CODIGO = guionScriptable();
const TOKENS = readFileSync(join(import.meta.dirname, "..", "..", "..", "packages", "ui", "src", "tokens.css"), "utf8");

const base = { v: 1, nombre: "Gastado", area: "Finanzas", estado: "ok", actualizado: "2026-12-13T15:04:00.000Z", refrescar_seg: 900, abrir: "/a/area1/tab1" };
const VISTAS: Record<string, any> = {
  cifra: { ...base, tipo: "cifra", datos: { valor: 1234500, formato: "dinero", moneda: "MXN", meta: 2469000 }, principal: "$12,345.00 de $24,690.00", texto: "", lineas: ["Gastado", "$12,345.00 de $24,690.00"], porcentaje: 50 },
  progreso: { ...base, tipo: "progreso", datos: { valor: 3, meta: 10, formato: "numero" }, principal: "30 %", lineas: ["Gastado", "30 %", "3 de 10"], porcentaje: 30 },
  tira: { ...base, tipo: "tira", datos: { cifras: [{ titulo: "Ingresos", valor: 1, formato: "numero" }] }, principal: "Ingresos: 1", lineas: ["Gastado", "Ingresos: 100", "Gastos: 40", "Balance: 60"], porcentaje: null },
  lista: { ...base, nombre: "Súper", area: "Casa", tipo: "lista", datos: { filas: [] }, principal: "leche", lineas: ["Súper", "leche", "pan", "huevo", "queso", "café"], porcentaje: null },
  fichas: { ...base, nombre: "Libros", area: "Proyectos", tipo: "fichas", datos: {}, principal: "Uno · autor", lineas: ["Libros", "Uno · autor", "Dos · otra"], porcentaje: null },
  linea: { ...base, nombre: "Peso", area: "Salud", tipo: "linea", datos: { formato: "numero", puntos: [{ fecha: "2026-12-01", valor: 80 }, { fecha: "2026-12-08", valor: 79 }, { fecha: "2026-12-13", valor: 78.5 }] }, principal: "78.5 (2026-12-13)", lineas: ["Peso", "78.5 (2026-12-13)"], porcentaje: null },
  barras: { ...base, tipo: "barras", datos: { formato: "dinero", moneda: "MXN", barras: [{ etiqueta: "Comida", valor: 500000 }, { etiqueta: "Casa", valor: 250000 }, { etiqueta: "Ocio", valor: 0 }] }, principal: "Comida: $5,000.00", lineas: ["Gastado", "Comida: $5,000.00", "Casa: $2,500.00", "Ocio: $0.00"], porcentaje: null },
  calendario: { ...base, nombre: "Lo que vence", tipo: "calendario", datos: { desde: "2026-12-01", hasta: "2026-12-31", eventos: [{ fecha: "2026-12-05", titulo: "Ya pasó" }, { fecha: "2026-12-15", titulo: "Luz" }, { fecha: "2026-12-20", titulo: "Tarjeta, pago" }] }, principal: "2026-12-05 Ya pasó", lineas: ["Lo que vence", "2026-12-05 Ya pasó"], porcentaje: null },
  vacio: { ...base, tipo: "lista", datos: { filas: [] }, principal: "", lineas: ["Gastado"], porcentaje: null },
};
const FAMILIAS = ["small", "medium", "large", "accessoryCircular", "accessoryRectangular", "accessoryInline"];
const servidor = (v: unknown) => async () => ({ estado: 200, cuerpo: JSON.stringify(v) });
const widget = (v: unknown, familia: string, extra: Record<string, unknown> = {}) => correr(CODIGO, { familia, parametro: ENLACE, responder: servidor(v), ...extra });

test("cada tipo de bloque se pinta en cada tamaño sin valores sueltos", async () => {
  for (const [tipo, v] of Object.entries(VISTAS)) for (const familia of FAMILIAS) {
    const { textos, widget: w } = await widget(v, familia);
    assert.ok(w, `${tipo} ${familia}`);
    assert.ok(!textos.some((t) => /undefined|NaN|null|\[object/.test(t)), `${tipo} ${familia}: ${textos.join(" | ")}`);
  }
});

test("el contenido de cada tipo aparece en los tamaños de la pantalla de inicio", async () => {
  const t = async (tipo: string, familia = "large") => (await widget(VISTAS[tipo], familia)).textos;
  assert.ok((await t("cifra")).includes("$12,345.00 de $24,690.00"));
  assert.ok((await t("progreso")).includes("3 de 10"));
  assert.deepEqual((await t("tira")).filter((x) => /^\d+$/.test(x)), ["100", "40", "60"]);
  assert.ok((await t("lista")).includes("pan") && !(await t("lista", "small")).includes("café"));
  assert.ok((await t("barras")).includes("$2,500.00"));
  const cal = await t("calendario");
  assert.ok(cal.includes("20 dic") && cal.includes("Tarjeta, pago") && !cal.includes("Ya pasó"), "solo los próximos, con la fecha de hoy del teléfono");
  assert.ok((await t("vacio")).includes("Sin datos"));
  const linea = await widget(VISTAS.linea, "medium");
  assert.ok(linea.imagenes.some((i) => i.dibujo.some((d: any) => d.que === "trazo")), "la línea se dibuja");
  assert.ok((await t("lista", "small")).length < (await t("lista")).length, "el chico muestra menos renglones");
});

test("el toque abre el tablero y el widget se refresca solo", async () => {
  const { widget: w, peticiones } = await widget(VISTAS.cifra, "small");
  assert.equal(w.url, `${ORIGEN}/a/area1/tab1`);
  assert.deepEqual(peticiones, [`${ENLACE}.json`]);
  assert.equal(w.refreshAfterDate.getTime(), Date.parse("2026-12-13T16:30:00") + 900_000);
  const sin = await widget({ ...VISTAS.cifra, abrir: null }, "small");
  assert.equal(sin.widget.url, `${ORIGEN}/`);
});

test("el enlace se acepta con o sin extensión y sin él no se pide nada", async () => {
  for (const p of [ENLACE, `${ENLACE}.json`, `${ENLACE}.txt`]) assert.equal((await correr(CODIGO, { parametro: p, responder: servidor(VISTAS.cifra) })).peticiones.length, 1);
  for (const p of ["", "https://otro.test/w/algo", `${ENLACE}.ics`]) {
    const r = await correr(CODIGO, { parametro: p, responder: servidor(VISTAS.cifra) });
    assert.deepEqual([r.peticiones.length, r.textos[0]], [0, "Falta el enlace"], p);
  }
});

test("el token no viaja sin cifrar: http solo hacia la propia máquina", async () => {
  const http = ENLACE.replace("https://", "http://");
  const r = await correr(CODIGO, { parametro: http, responder: servidor(VISTAS.cifra) });
  assert.deepEqual([r.peticiones.length, r.textos[0]], [0, "Falta el enlace"]);
  for (const local of ["http://localhost:3000", "http://127.0.0.1:8080", "http://localhost"]) assert.equal((await correr(CODIGO, { parametro: `${local}/w/${TOKEN}`, responder: servidor(VISTAS.cifra) })).peticiones.length, 1, local);
  assert.equal((await correr(CODIGO, { parametro: `http://localhost.otro.test/w/${TOKEN}`, responder: servidor(VISTAS.cifra) })).peticiones.length, 0);
});

test("sin conexión muestra el último dato guardado y lo dice; sin copia, avisa", async () => {
  const archivos = new Map<string, string>();
  const bien = await widget(VISTAS.cifra, "medium", { archivos });
  assert.equal(archivos.size, 1);
  assert.ok(![...archivos.keys()].some((k) => k.includes(TOKEN)), "el enlace no sale en el nombre del archivo");
  assert.ok(bien.textos.some((t) => t.startsWith("Actualizado ")));
  for (const caida of [async () => { throw new Error("sin red"); }, async () => ({ estado: 503, cuerpo: "no" }), async () => ({ estado: 429, cuerpo: "{}" })]) {
    const r = await correr(CODIGO, { familia: "medium", parametro: ENLACE, responder: caida, archivos });
    assert.ok(r.textos.some((t) => t.startsWith("Sin conexión · dato de ")), r.textos.join("|"));
    assert.ok(r.textos.includes("$12,345.00 de $24,690.00"));
  }
  const sinCopia = await correr(CODIGO, { familia: "small", parametro: ENLACE, responder: async () => { throw new Error("sin red"); } });
  assert.deepEqual(sinCopia.textos, ["Sin conexión", "Aún no hay datos guardados."]);
});

test("un enlace revocado no enseña lo guardado", async () => {
  const archivos = new Map<string, string>();
  await widget(VISTAS.cifra, "small", { archivos });
  const r = await correr(CODIGO, { familia: "small", parametro: ENLACE, archivos, responder: async () => ({ estado: 404, cuerpo: '{"error":"no_existe"}' }) });
  assert.deepEqual(r.textos, ["Enlace revocado", "Crea otro widget en Nodo y cambia el enlace."]);
  // y la copia se borró: sin red después, ya no vuelve a enseñar los datos
  assert.equal(archivos.size, 0);
  const sinRed = await correr(CODIGO, { familia: "small", parametro: ENLACE, archivos, responder: async () => { throw new Error("sin red"); } });
  assert.deepEqual(sinRed.textos, ["Sin conexión", "Aún no hay datos guardados."]);
});

test("sin enlace, tocar el aviso no abre ninguna dirección inventada", async () => {
  const { widget: w } = await correr(CODIGO, { familia: "small", parametro: "" });
  assert.ok(!w.url, String(w.url));
  assert.ok(!/nodo\.invalid/.test(CODIGO));
});

test("un evento de varios días en curso sigue en el widget hasta su último día", async () => {
  const v = { ...VISTAS.calendario, datos: { desde: "2026-12-01", hasta: "2026-12-31", eventos: [{ fecha: "2026-12-10", hasta: "2026-12-14", titulo: "Viaje" }, { fecha: "2026-12-10", hasta: "2026-12-12", titulo: "Ya terminó" }] } };
  const textos = (await widget(v, "medium")).textos;
  assert.ok(textos.includes("Viaje") && !textos.includes("Ya terminó"), textos.join("|"));
  assert.ok(textos.includes("13 dic"), "el día que se muestra es hoy, no el que empezó");
});

test("en la pantalla de bloqueo lo que el servidor marca como sensible sale oculto salvo que el enlace lo pida", async () => {
  const salud = { ...VISTAS.lista, nombre: "Medicina", area: "Salud", principal: "Presionil", lineas: ["Medicina", "Presionil"], sensible: true };
  for (const familia of ["accessoryCircular", "accessoryRectangular", "accessoryInline"]) {
    const oculto = (await widget(salud, familia)).textos.join(" ");
    assert.ok(!/Presionil/.test(oculto), `${familia}: ${oculto}`);
    const visible = (await correr(CODIGO, { familia, parametro: `${ENLACE} bloqueo`, responder: servidor(salud) })).textos.join(" ");
    assert.ok(/Presionil/.test(visible) || familia === "accessoryCircular", `${familia}: ${visible}`);
  }
  assert.ok((await widget(salud, "accessoryRectangular")).textos.includes("Datos ocultos"));
  // un servidor que no marca nada sigue como antes: lo que no es dinero sale
  assert.ok((await widget({ ...salud, sensible: undefined }, "accessoryRectangular")).textos.includes("Presionil"));
});

test("sin acceso y con error solo dicen eso", async () => {
  for (const aviso of ["Sin acceso", "No disponible", "Bloque borrado"]) {
    const v = { ...base, area: null, tipo: null, estado: aviso === "Sin acceso" ? "sin_acceso" : "error", datos: null, principal: aviso, lineas: ["Gastado", aviso], porcentaje: null, abrir: null };
    for (const familia of FAMILIAS) assert.ok((await widget(v, familia)).textos.some((t) => t.includes(aviso)), `${aviso} ${familia}`);
  }
});

test("en la pantalla de bloqueo el dinero sale oculto salvo que el enlace lo pida", async () => {
  for (const familia of ["accessoryCircular", "accessoryRectangular", "accessoryInline"]) {
    const oculto = (await widget(VISTAS.cifra, familia)).textos.join(" ");
    assert.ok(!/12,345/.test(oculto), `${familia}: ${oculto}`);
    const visible = (await correr(CODIGO, { familia, parametro: `${ENLACE} bloqueo`, responder: servidor(VISTAS.cifra) })).textos.join(" ");
    assert.ok(/12,345/.test(visible) || familia === "accessoryCircular", `${familia}: ${visible}`);
  }
  assert.ok((await widget(VISTAS.lista, "accessoryRectangular")).textos.includes("leche"), "lo que no es dinero sale siempre");
  assert.ok((await widget(VISTAS.barras, "accessoryInline")).textos.join(" ").includes("Cifras ocultas"));
});

test("dentro de Scriptable pide el enlace y el tamaño, y muestra la muestra", async () => {
  const r = await correr(CODIGO, { enWidget: false, familia: null, parametro: null, alertas: { texto: ENLACE, tamano: 1 }, responder: servidor(VISTAS.cifra) });
  assert.ok(r.textos.includes("$12,345.00 de $24,690.00"));
  const cancelado = await correr(CODIGO, { enWidget: false, familia: null, parametro: null, responder: servidor(VISTAS.cifra) });
  assert.equal(cancelado.widget, null);
});

// ---- colores: salen de los tokens ----

test("los colores del guion son los de packages/ui y el archivo no lleva ninguno a mano", () => {
  const c = coloresDeTokens(TOKENS);
  assert.equal(c.claro.hoja, "#FFFFFF");
  assert.equal(c.oscuro.hoja, "#1E2228");
  assert.equal(c.oscuro.rojo, "#FE927D");
  assert.deepEqual(c.areas.finanzas, { claro: { ...pick(c.claro), acento: "#0E6E7C", suave: "#D8EBEE" }, oscuro: { ...pick(c.oscuro), acento: "#67C7D4", suave: "#123D43" } });
  assert.deepEqual(Object.keys(c.areas).sort(), ["auto", "casa", "deseados", "documentos", "estudio", "finanzas", "mascotas", "personas", "proyectos", "recetario", "recuerdos", "salud", "trabajo", "ver", "viajes"]);
  const plantilla = readFileSync(join(import.meta.dirname, "..", "src", "scriptable", "widget.js"), "utf8");
  assert.doesNotMatch(plantilla, /#[0-9a-f]{3,8}\b/i);
  assert.doesNotMatch(plantilla, /nodo_w_[A-Za-z0-9]{40}/);
  assert.ok(CODIGO.includes('"hoja":"#FFFFFF"') && !CODIGO.includes("__COLORES__"));
});
const pick = (t: Record<string, string>) => Object.fromEntries(["hoja", "tinta", "gris", "raya", "rojo"].map((k) => [k, t[k]]));

const luz = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const razon = (a: string, b: string) => { const [x, y] = [luz(a), luz(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
for (const modo of ["claro", "oscuro"] as const) {
  test(`cada texto del widget se lee en modo ${modo}: contraste de 4.5 a 1 contra el fondo`, async () => {
    const malos: string[] = [];
    for (const area of ["Finanzas", "Salud", "Trabajo", "Casa", "Proyectos", "Otra"]) for (const tipo of Object.keys(VISTAS)) for (const familia of ["small", "medium", "large"]) {
      const { widget: w } = await widget({ ...VISTAS[tipo], area }, familia);
      const fondo = w.backgroundColor[modo].hex;
      (function ir(n: any) {
        if (n.tipo === "texto" && n.textColor) {
          const r = razon(n.textColor[modo].hex, fondo);
          if (r < 4.5) malos.push(`${area} ${tipo} ${familia} «${n.t}» ${r.toFixed(2)}`);
        }
        (n.hijos ?? []).forEach(ir);
      })(w);
    }
    assert.deepEqual([...new Set(malos)].slice(0, 5), []);
  });
}

// ---- cargador ----

test("el cargador no lleva enlace, baja el guion, lo guarda y lo corre; sin red usa la copia", async () => {
  const cargador = cargadorScriptable(ORIGEN);
  assert.doesNotMatch(cargador, /nodo_w_/);
  assert.match(cargador, /nodo\.ejemplo\.test/);
  const archivos = new Map<string, string>();
  const guion = 'Script.setWidget(new ListWidget()); config.pasos = (config.pasos ?? 0) + 1; globalThis.corrio = "bajado";';
  const r = await correr(cargador, { archivos, responder: async (p) => (p.url === `${ORIGEN}/w/scriptable.js` ? { estado: 200, cuerpo: guion } : { estado: 404, cuerpo: "" }) });
  assert.deepEqual([r.peticiones, [...archivos.values()]], [[`${ORIGEN}/w/scriptable.js`], [guion]]);
  assert.equal((globalThis as any).corrio, "bajado");
  (globalThis as any).corrio = undefined;
  await correr(cargador, { archivos, responder: async () => { throw new Error("sin red"); } });
  assert.equal((globalThis as any).corrio, "bajado", "con la copia guardada");
  // una página de error no se guarda como guion
  const malo = new Map<string, string>();
  const sin = await correr(cargador, { archivos: malo, familia: "small", responder: async () => ({ estado: 200, cuerpo: "<html>" }) });
  assert.equal(malo.size, 0);
  assert.ok(sin.textos[0]!.startsWith("No se pudo bajar"));
});

test("el cargador sirve para el guion de verdad de punta a punta", async () => {
  const r = await correr(cargadorScriptable(ORIGEN), { parametro: ENLACE, familia: "small", responder: async (p) => (p.url.endsWith("scriptable.js") ? { estado: 200, cuerpo: CODIGO } : { estado: 200, cuerpo: JSON.stringify(VISTAS.cifra) }) });
  assert.ok(r.textos.includes("$12,345.00 de $24,690.00"));
});
