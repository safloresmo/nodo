import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { coloresDeTokens, guionScriptable } from "../src/scriptable.ts";
import { correr } from "./scriptable-falso.ts";

// Los siete widgets de Nodo (v 2) con el Scriptable falso: cada clase en cada tamaño, con pocos datos, con muchos y con nombres larguísimos,
// sin red, sin llave, y con cada texto legible contra el fondo que de verdad tiene.
const ORIGEN = "https://nodo.ejemplo.test";
const TOKEN = `nodo_w_${"A1b2".repeat(10)}`;
const ENLACE = `${ORIGEN}/w/${TOKEN}`;
const CODIGO = guionScriptable();
const TOKENS = readFileSync(join(import.meta.dirname, "..", "..", "..", "packages", "ui", "src", "tokens.css"), "utf8");
const FAMILIAS = ["small", "medium", "large", "accessoryCircular", "accessoryRectangular", "accessoryInline"];
const LARGO = "Una cosa con un nombre larguísimo que de ninguna manera cabe en un widget del teléfono";

const base = { v: 2, nombre: "", estado: "ok", actualizado: "2026-12-13T15:04:00.000Z", refrescar_seg: 900, abrir: "/a/area1", oculto: { importes: false, medicinas: false }, mensaje: null, foto: false };
const tomas = (n: number, nombre = true) => Array.from({ length: n }, (_, i) => ({ hora: `${String(8 + i * 2).padStart(2, "0")}:00`, estado: i < 1 ? "tomada" : "pendiente", piezas: 1 + (i % 2), forma: "Cápsula", color: "#2F6FB0", ...(nombre ? { nombre: i === 0 ? LARGO : `Medicina ${i}` } : {}) }));
const pagos = (n: number, monto = true) => Array.from({ length: n }, (_, i) => ({ dia: 23 + i, mes: "dic", fecha: `2026-12-${23 + i}`, concepto: i === 1 ? LARGO : `Pago ${i}`, vencido: i === 0, ...(monto ? { monto: "$1,234,567" } : {}) }));
const forma = (n: number) => Array.from({ length: n }, (_, i) => Math.max(0.05, 1 - i / n));

const VISTAS: Record<string, Record<string, any>> = {
  puedes: {
    mucho: { ...base, clase: "puedes", nombre: "Puedes gastar", datos: { negativo: false, sin_margen: false, dias_al_pago: 9, hasta_texto: "jueves 31", forma: forma(14), por_dia: "$450", total: "$4,050" } },
    pocos: { ...base, clase: "puedes", nombre: "Puedes gastar", oculto: { importes: true, medicinas: true }, datos: { negativo: false, sin_margen: false, dias_al_pago: 1, hasta_texto: "mañana", forma: [1, 0.5] } },
    fuera: { ...base, clase: "puedes", nombre: "Puedes gastar", datos: { negativo: true, sin_margen: true, dias_al_pago: 30, hasta_texto: "miércoles 30", forma: [0.05, 0.05, 0.05], por_dia: null, total: "-$12,000" } },
    vacio: { ...base, clase: "puedes", nombre: "Puedes gastar", estado: "vacio", datos: null, mensaje: { titulo: "Falta saber cuándo cobras", detalle: "Tócalo para anotar tu próximo ingreso." } },
  },
  dia: {
    mucho: { ...base, clase: "dia", nombre: "Tu día", datos: { semana: "Martes", dia: 22, mes: "diciembre", eventos: ["09:00", "10:00", "12:30", "18:30", "20:00", "23:00"].map((hora) => ({ hora, texto: LARGO, detalle: LARGO })), pendientes: [1, 2, 3, 4, 5, 6].map((n) => ({ texto: `${LARGO} ${n}` })), por_hacer: 6, mas: 0 } },
    pocos: { ...base, clase: "dia", nombre: "Tu día", datos: { semana: "Domingo", dia: 1, mes: "enero", eventos: [{ hora: "09:00", texto: "Turno" }], pendientes: [], por_hacer: 0, mas: 0 } },
    vacio: { ...base, clase: "dia", nombre: "Tu día", estado: "vacio", mensaje: { titulo: "Día libre", detalle: "No tienes nada pendiente hoy." }, datos: { semana: "Lunes", dia: 7, mes: "mayo", eventos: [], pendientes: [], por_hacer: 0, mas: 0 } },
  },
  toma: {
    mucho: { ...base, clase: "toma", nombre: "Sigue tu toma", datos: { tomas: tomas(12), siguiente: { hora: "10:00", tarde: false }, horas: 12, hechas: 1, listo: false } },
    pocos: { ...base, clase: "toma", nombre: "Sigue tu toma", oculto: { importes: false, medicinas: true }, datos: { tomas: tomas(1, false).map((t) => ({ ...t, estado: "pendiente" })), siguiente: { hora: "08:00", tarde: true }, horas: 1, hechas: 0, listo: false } },
    listo: { ...base, clase: "toma", nombre: "Sigue tu toma", datos: { tomas: tomas(2).map((t) => ({ ...t, estado: "tomada" })), siguiente: null, horas: 2, hechas: 2, listo: true } },
    vacio: { ...base, clase: "toma", nombre: "Sigue tu toma", estado: "vacio", datos: null, mensaje: { titulo: "Sin tomas para hoy", detalle: "Las medicinas que anotes en Salud salen aquí." } },
  },
  pagos: {
    mucho: { ...base, clase: "pagos", nombre: "Próximos pagos", datos: { n_semana: 3, n: 8, pagos: pagos(8), total_semana: "$12,345,678" } },
    pocos: { ...base, clase: "pagos", nombre: "Próximos pagos", oculto: { importes: true, medicinas: true }, datos: { n_semana: 1, n: 1, pagos: pagos(1, false) } },
    vacio: { ...base, clase: "pagos", nombre: "Próximos pagos", estado: "vacio", datos: null, mensaje: { titulo: "Nada por pagar en 30 días", detalle: "Lo que anotes en Finanzas sale aquí." } },
  },
  super: {
    mucho: { ...base, clase: "super", nombre: "Súper", datos: { n: 40, cosas: Array.from({ length: 9 }, (_, i) => ({ cosa: i === 0 ? LARGO : `Cosa ${i}`, cantidad: i % 2 ? "2 kg" : null })) } },
    pocos: { ...base, clase: "super", nombre: "Súper", datos: { n: 1, cosas: [{ cosa: "Pan", cantidad: null }] } },
    vacio: { ...base, clase: "super", nombre: "Súper", estado: "vacio", datos: null, mensaje: { titulo: "Todo comprado", detalle: "La lista está vacía." } },
  },
  comida: {
    mucho: { ...base, clase: "comida", nombre: "Hoy comes", foto: true, datos: { hoy: { titulo: "Hoy comes", nombre: LARGO }, despues: [1, 2, 3].map((n) => ({ dia: "mié", nombre: `${LARGO} ${n}` })) } },
    pocos: { ...base, clase: "comida", nombre: "Hoy comes", datos: { hoy: { titulo: "Hoy cenas", nombre: "Sopa" }, despues: [] } },
    vacio: { ...base, clase: "comida", nombre: "Hoy comes", estado: "vacio", datos: null, mensaje: { titulo: "Sin menú todavía", detalle: "Lo que planees en Casa sale aquí." } },
  },
  auto: {
    mucho: { ...base, clase: "auto", nombre: "Tu auto", foto: true, datos: { nombre: LARGO, tipo: "sedan", color: "#2F6FB0", siguiente: { texto: LARGO, dias: -3, vencido: true, faltan_km: null } } },
    pocos: { ...base, clase: "auto", nombre: "Tu auto", datos: { nombre: "Norvia", tipo: "suv", color: "#4A5058", siguiente: null } },
    km: { ...base, clase: "auto", nombre: "Tu auto", datos: { nombre: "Norvia", tipo: "sedan", color: "#B8423A", siguiente: { texto: "Servicio", dias: null, vencido: false, faltan_km: 1000 } } },
    vacio: { ...base, clase: "auto", nombre: "Tu auto", estado: "vacio", datos: null, mensaje: { titulo: "Aún no hay un auto", detalle: "Anota el tuyo en Auto." } },
  },
};
const TODAS = Object.entries(VISTAS).flatMap(([clase, casos]) => Object.entries(casos).map(([caso, v]) => ({ clase, caso, v })));
const con = (v: unknown, familia: string, extra: Record<string, unknown> = {}) => correr(CODIGO, { familia, parametro: ENLACE, responder: async (p: { url: string }) => (/\/foto$/.test(p.url) ? { estado: 200, cuerpo: "" } : { estado: 200, cuerpo: JSON.stringify(v) }), ...extra });

test("los siete se pintan en los seis tamaños, con pocos datos, con muchos y vacíos, sin valores sueltos", async () => {
  for (const { clase, caso, v } of TODAS) for (const familia of FAMILIAS) {
    const { textos, widget: w } = await con(v, familia);
    assert.ok(w, `${clase} ${caso} ${familia}`);
    assert.ok(textos.length > 0, `${clase} ${caso} ${familia}: sin texto`);
    assert.ok(!textos.some((t) => /undefined|NaN|null|\[object/.test(t)), `${clase} ${caso} ${familia}: ${textos.join(" | ")}`);
  }
});

test("todo texto lleva tope de líneas y se encoge, para que un nombre larguísimo no se salga", async () => {
  const sin: string[] = [];
  for (const { clase, caso, v } of TODAS) for (const familia of ["small", "medium", "large"]) {
    const { widget: w } = await con(v, familia);
    (function ir(n: any) {
      if (n.tipo === "texto" && !(n.lineLimit >= 1 && n.minimumScaleFactor < 1) && !/^\d+$/.test(n.t) && n.t.length > 6) sin.push(`${clase} ${caso} ${familia} «${n.t.slice(0, 30)}»`);
      (n.hijos ?? []).forEach(ir);
    })(w);
  }
  assert.deepEqual([...new Set(sin)].slice(0, 5), []);
});

test("cada dibujo se hace con los datos: la tira, las pastillas, el arco, la canasta y el auto", async () => {
  const dib = async (clase: string, caso: string, familia: string) => (await con(VISTAS[clase]![caso], familia)).imagenes.flatMap((i: any) => i.dibujo ?? []).map((d: any) => d.que);
  assert.ok((await dib("puedes", "mucho", "medium")).includes("relleno"), "la tira de días");
  assert.equal((await dib("puedes", "mucho", "medium")).filter((q: string) => q === "relleno").length, 14, "una barra por día");
  assert.equal((await dib("puedes", "pocos", "medium")).filter((q: string) => q === "relleno").length, 2);
  assert.ok((await dib("toma", "mucho", "small")).includes("elipse"), "la pastilla");
  assert.ok((await dib("dia", "mucho", "large")).includes("trazo"), "el arco del día");
  assert.ok((await dib("super", "mucho", "small")).includes("trazo"), "la canasta");
  assert.ok((await dib("auto", "pocos", "small")).includes("relleno"), "el auto");
  const platillo = async (nombre: string) => JSON.stringify((await con({ ...VISTAS.comida!.pocos, datos: { hoy: { titulo: "Hoy comes", nombre }, despues: [] } }, "medium")).imagenes.flatMap((i: any) => i.dibujo ?? []));
  assert.ok((await dib("comida", "pocos", "small")).filter((q: string) => q === "relleno").length > 8, "sin foto, el platillo dibujado");
  assert.notEqual(await platillo("Sopa de verduras"), await platillo("Tacos de frijol"), "cada platillo se dibuja según su nombre");
  const auto = async (tipo: string) => JSON.stringify((await con({ ...VISTAS.auto!.pocos, datos: { ...VISTAS.auto!.pocos.datos, tipo } }, "small")).imagenes.flatMap((i: any) => i.dibujo ?? []));
  assert.notEqual(await auto("sedan"), await auto("pickup"), "el auto cambia con su carrocería");
});

test("importes y medicinas ocultos no dejan ninguna cifra de dinero en lo pintado", async () => {
  for (const familia of FAMILIAS) {
    const { textos } = await con(VISTAS.puedes!.pocos, familia);
    assert.ok(!textos.some((t) => /\$\d/.test(t)), `puedes ${familia}: ${textos.join(" | ")}`);
    const p = await con(VISTAS.pagos!.pocos, familia);
    assert.ok(!p.textos.some((t) => /\$\d/.test(t)), `pagos ${familia}: ${p.textos.join(" | ")}`);
  }
  // sin la casilla no hay «$•••»: el protagonista es si vas bien o justo y cuántos días faltan
  const small = (await con(VISTAS.puedes!.pocos, "small")).textos;
  assert.ok(small.includes("Vas bien") && small.includes("1 día para tu pago"), small.join(" | "));
  assert.ok(!small.some((t: string) => /•|\$/.test(t)));
  // y los próximos pagos dicen qué se paga y cuándo
  const p = (await con(VISTAS.pagos!.pocos, "medium")).textos;
  assert.ok(p.includes("Vencido"), p.join(" | "));
  const q = (await con({ ...VISTAS.pagos!.pocos, datos: { ...VISTAS.pagos!.pocos.datos, pagos: pagos(3, false).slice(1) } }, "medium")).textos;
  assert.ok(q.some((t: string) => /^en \d+ días$/.test(t)), q.join(" | "));
});

test("«Tu día» no dice la hora dos veces y ningún texto largo termina a media palabra", async () => {
  const v = { ...VISTAS.dia!.pocos, datos: { ...VISTAS.dia!.pocos.datos, eventos: [{ hora: "14:00", texto: "Restaurante Casa Alba, 14:00–21:30" }] } };
  for (const familia of FAMILIAS) {
    const { textos } = await con(v, familia);
    assert.ok(!textos.some((t: string) => (t.match(/14:00/g) ?? []).length > 1), `${familia}: ${textos.join(" | ")}`);
  }
  assert.ok((await con(v, "accessoryRectangular")).textos.includes("14:00 Restaurante Casa Alba"));
  // el nombre larguísimo se recorta por palabras: lo que queda antes de los puntos son palabras enteras del original
  const palabras = new Set(LARGO.split(" "));
  for (const { clase, caso, v: vista } of TODAS) for (const familia of ["small", "medium"]) {
    const { textos } = await con(vista, familia);
    for (const t of textos.filter((x: string) => x.endsWith("…") && LARGO.startsWith(x.split(" ")[0]!))) {
      for (const w of t.replace(/…$/, "").split(" ")) assert.ok(palabras.has(w), `${clase} ${caso} ${familia}: «${t}» parte «${w}»`);
    }
  }
});

test("la pantalla de bloqueo pide ?p=bloqueo y el inicio no", async () => {
  assert.deepEqual((await con(VISTAS.super!.pocos, "accessoryRectangular")).peticiones, [`${ENLACE}.json?p=bloqueo`]);
  assert.deepEqual((await con(VISTAS.super!.pocos, "small")).peticiones, [`${ENLACE}.json`]);
});

test("la foto sale por la ruta del mismo enlace y sin ella se dibuja; en bloqueo no se pide", async () => {
  const con_ = await con(VISTAS.comida!.mucho, "medium");
  assert.deepEqual(con_.peticiones, [`${ENLACE}.json`, `${ENLACE}/foto`]);
  assert.ok(con_.imagenes.some((i: any) => i.foto), "la foto va en el widget");
  const sin = await con(VISTAS.comida!.mucho, "medium", { responder: async (p: { url: string }) => (/\/foto$/.test(p.url) ? { estado: 404, cuerpo: "" } : { estado: 200, cuerpo: JSON.stringify(VISTAS.comida!.mucho) }) });
  assert.ok(!sin.imagenes.some((i: any) => i.foto) && sin.imagenes.some((i: any) => i.dibujo));
  assert.deepEqual((await con(VISTAS.comida!.mucho, "accessoryRectangular")).peticiones, [`${ENLACE}.json?p=bloqueo`]);
});

test("toque, refresco a la hora que dice el servidor y sin conexión con su hora", async () => {
  const v = { ...VISTAS.toma!.mucho, refrescar_seg: 1800 };
  const { widget: w } = await con(v, "small");
  assert.equal(w.url, `${ORIGEN}/a/area1`);
  assert.equal(w.refreshAfterDate.getTime(), Date.parse("2026-12-13T16:30:00") + 1_800_000);
  const archivos = new Map<string, string>();
  await con(v, "medium", { archivos });
  const fuera = await con(v, "medium", { archivos, responder: async () => { throw new Error("sin red"); } });
  assert.ok(fuera.textos.some((t: string) => /^Sin conexión · hace/.test(t)), fuera.textos.join(" | "));
});

test("sin acceso, error y enlace apagado dicen qué pasa y qué hacer, y borran lo guardado cuando se apagó", async () => {
  const sin = await con({ ...VISTAS.super!.pocos, estado: "sin_acceso", datos: null, abrir: null }, "medium");
  assert.ok(sin.textos.includes("Ya no tienes acceso a esta área") && sin.textos.includes("Pídelo a quien la administra."));
  assert.equal(sin.widget.url, `${ORIGEN}/`);
  const err = await con({ ...VISTAS.super!.pocos, estado: "error", datos: null }, "small");
  assert.ok(err.textos.includes("Aún no llegan tus datos"));
  const archivos = new Map<string, string>();
  await con(VISTAS.super!.pocos, "small", { archivos });
  assert.equal(archivos.size, 1);
  const apagado = await con(null, "small", { archivos, responder: async () => ({ estado: 404, cuerpo: "{}" }) });
  assert.ok(apagado.textos.includes("Enlace revocado"));
  assert.equal(archivos.size, 0);
  assert.ok((await con({ ...VISTAS.super!.pocos, estado: "sin_acceso", datos: null }, "accessoryInline")).textos.some((t: string) => /Sin acceso/.test(t)));
});

const luz = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((t, x, i) => t + x * [0.2126, 0.7152, 0.0722][i]!, 0);
const razon = (a: string, b: string) => { const [x, y] = [luz(a), luz(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
for (const modo of ["claro", "oscuro"] as const) {
  test(`ningún texto de los siete queda del color de su fondo, en modo ${modo}: contraste de 4.5 a 1`, async () => {
    const malos: string[] = [];
    for (const { clase, caso, v } of TODAS) for (const familia of ["small", "medium", "large"]) {
      const { widget: w } = await con(v, familia);
      (function ir(n: any, fondo: any) {
        const aqui = n.backgroundColor ?? fondo;
        if (n.tipo === "texto" && n.textColor && aqui) {
          const r = razon(n.textColor[modo].hex, aqui[modo].hex);
          if (r < 4.5) malos.push(`${clase} ${caso} ${familia} «${n.t}» ${r.toFixed(2)}`);
        }
        (n.hijos ?? []).forEach((h: any) => ir(h, aqui));
      })(w, w.backgroundColor);
    }
    assert.deepEqual([...new Set(malos)].slice(0, 8), []);
  });
}

test("el guion no lleva colores escritos a mano ni enlaces y los acentos salen de los tokens", () => {
  const plantilla = readFileSync(join(import.meta.dirname, "..", "src", "scriptable", "widget.js"), "utf8");
  assert.doesNotMatch(plantilla, /#[0-9a-f]{3,8}\b/i);
  assert.doesNotMatch(plantilla, /nodo_w_[A-Za-z0-9]{40}/);
  const c = coloresDeTokens(TOKENS);
  for (const area of ["finanzas", "salud", "trabajo", "casa", "recetario", "auto"]) assert.ok(c.areas[area]!.claro.acento && c.areas[area]!.oscuro.suave, area);
});
