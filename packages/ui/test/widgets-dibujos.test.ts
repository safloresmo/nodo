import assert from "node:assert/strict";
import { test } from "node:test";
import { dibAuto, dibCanasta, dibPastilla, dibPastillas, dibPlatillo, dibTira, diasPara, encajar, estadoPuedes, limpiarEvento, lineasDeBloqueo, tipoDePlatillo } from "../src/widgets-dibujos.js";

// Los dibujos de los widgets del iPhone se comparten entre el guion de Scriptable y la vista previa de la web.

const firma = (d: { ops: { p: number[][] }[] }) => JSON.stringify(d.ops.map((o) => o.p.length));
const colores = (d: { ops: { f: string | null; s: string | null }[] }) => new Set(d.ops.flatMap((o) => [o.f, o.s]).filter(Boolean));

test("el platillo se reconoce por las palabras del nombre", () => {
  const casos: [string, string][] = [
    ["Sopa de verduras", "sopa"], ["Caldo de pollo", "sopa"], ["Tacos de frijol", "tacos"], ["Quesadillas", "tacos"], ["Enmoladas", "tacos"],
    ["Ensalada César", "ensalada"], ["Pasta con verduras", "pasta"], ["Espagueti boloñesa", "pasta"], ["Pollo con arroz", "carne"], ["Milanesa con papas", "carne"],
    ["Huevos con jamón", "desayuno"], ["Avena con fruta", "desayuno"], ["Algo raro", "generico"], ["", "generico"],
  ];
  for (const [nombre, tipo] of casos) assert.equal(tipoDePlatillo(nombre), tipo, nombre);
  assert.equal(tipoDePlatillo("Cosa rara", "Hoy desayunas"), "desayuno");
  const formas = new Set(casos.map(([n]) => firma(dibPlatillo(n))));
  assert.ok(formas.size >= 7, "cada tipo tiene su propio dibujo");
});

test("cada medicina se dibuja según la forma que la persona eligió, con su color y su sombra", () => {
  const formas = ["Redonda", "Ovalada", "Cápsula", "Perla", "Jarabe", "Otra"];
  assert.equal(new Set(formas.map((f) => firma(dibPastilla(f, "#2F6FB0")))).size, 6, "seis dibujos distintos");
  for (const f of formas) {
    const d = dibPastilla(f, "#2F6FB0");
    assert.ok(d.ops.some((o) => o.f === "negro" && o.a < 0.3), `${f}: lleva sombra`);
    assert.ok(d.ops.some((o) => o.f === "#2F6FB0"), `${f}: lleva su color`);
  }
  assert.ok(colores(dibPastilla("Cápsula", "#2F6FB0")).has("blanco"), "la cápsula es de dos colores");
  const fila = dibPastillas([{ forma: "Cápsula", color: "#2F6FB0" }, { forma: "Redonda", color: "#E5A32E" }, { forma: "Perla", color: "#E7A9B6" }, { forma: "Jarabe", color: "#5E9A6B" }], 96, 40);
  const xs = fila.ops.flatMap((o) => o.p.map(([x]) => x!));
  assert.ok(Math.min(...xs!) >= 0 && Math.max(...xs!) <= 96, "tres piezas separadas dentro de su caja");
});

test("el auto lleva su tipo de carrocería y su color, y la canasta se llena según lo que falta", () => {
  const tipos = ["sedan", "hatchback", "suv", "van", "pickup", "moto"];
  assert.equal(new Set(tipos.map((t) => firma(dibAuto(t, "#B8423A")))).size, 6);
  assert.ok(dibAuto("suv", "#B8423A").ops.some((o) => o.f === "#B8423A"));
  assert.ok(dibAuto("raro", "#B8423A").ops.length > 5, "un tipo desconocido se dibuja como sedán");
  const cosas = ["Pan", "Leche", "Arroz", "Manzanas", "Café", "Aguacate", "Papel", "Jitomate", "Huevo"].map((cosa) => ({ cosa }));
  const n = (k: number) => dibCanasta(k, cosas).ops.length;
  assert.ok(n(1) < n(4) && n(4) < n(8) && n(8) === n(9), "más cosas, más canasta llena, hasta ocho");
});

test("la tira tiene una barra por día y marca el primero y el último", () => {
  const d = dibTira([1, 0.5, 0.2, 0.1], 100, 40);
  assert.equal(d.ops.length, 4);
  assert.deepEqual(d.ops.map((o) => o.f), ["acento", "suave", "suave", "acento"]);
});

test("el texto nunca se parte a media palabra: baja de tamaño o recorta con puntos", () => {
  const e = encajar("Suscripción de música", 74, 14, 3, true);
  assert.ok(e.tam < 14 && !e.t.includes("…"), "baja el tamaño y cabe entero");
  assert.deepEqual(e.t.split(" "), ["Suscripción", "de", "música"]);
  const largo = encajar("Una cosa con un nombre larguísimo que de ninguna manera cabe en un widget del teléfono", 134, 15, 2, true);
  assert.ok(largo.t.endsWith("…") && largo.n === 2);
  const original = new Set("Una cosa con un nombre larguísimo que de ninguna manera cabe en un widget del teléfono".split(" "));
  for (const palabra of largo.t.replace(/…$/, "").split(" ")) assert.ok(original.has(palabra), `«${palabra}» no es una palabra entera`);
  const palabraLarguisima = encajar("Electroencefalografista", 60, 14, 1);
  assert.ok(palabraLarguisima.t.endsWith("…"), "una palabra que no cabe ni al mínimo se recorta con puntos");
});

test("la hora de un evento no se dice dos veces y «Puedes gastar» dice si vas bien o justo sin cifras", () => {
  assert.equal(limpiarEvento("Restaurante Casa Alba, 14:00–21:30", "14:00"), "Restaurante Casa Alba");
  assert.equal(limpiarEvento("Dentista", "18:30"), "Dentista");
  assert.equal(limpiarEvento("14:00 Cita", "14:00"), "Cita");
  const v = { clase: "dia", nombre: "Tu día", datos: { dia: 23, eventos: [{ hora: "14:00", texto: "Restaurante Casa Alba, 14:00–21:30" }, { hora: "18:00", texto: "Cena" }], por_hacer: 2 } };
  const [, dato, extra] = lineasDeBloqueo(v);
  assert.equal(dato, "14:00 Restaurante Casa Alba");
  assert.equal(`${dato} ${extra}`.match(/14:00/g)?.length, 1);
  assert.equal(estadoPuedes({ forma: [1, 0.8, 0.5] }), "Vas bien");
  assert.equal(estadoPuedes({ forma: [1, 0.5, 0.1] }), "Vas justo");
  assert.equal(estadoPuedes({ negativo: true, forma: [1] }), "No alcanza");
  assert.equal(diasPara("2026-12-25", "2026-12-23"), 2);
});
