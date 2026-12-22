import assert from "node:assert/strict";
import { test } from "node:test";
import { dividirIngredientes, dividirPasos, entenderIngrediente as e, entenderReceta, minutosDePaso, minutosDeTexto } from "../src/index.ts";

const i = (cantidad: number | null, unidad: string | null, nombre: string) => ({ cantidad, unidad, nombre });

test("un ingrediente: cantidades, unidades y nombre", () => {
  assert.deepEqual(e("2 tazas de arroz"), i(2, "taza", "arroz"));
  assert.deepEqual(e("2 taza arroz"), i(2, "taza", "arroz"));
  assert.deepEqual(e("1.5 kg de papa"), i(1.5, "kg", "papa"));
  assert.deepEqual(e("1,5 l de leche"), i(1.5, "l", "leche"));
  assert.deepEqual(e("1/2 taza de leche"), i(0.5, "taza", "leche"));
  assert.deepEqual(e("1 1/2 tazas de harina"), i(1.5, "taza", "harina"));
  assert.deepEqual(e("½ cucharadita de sal"), i(0.5, "cucharadita", "sal"));
  assert.deepEqual(e("¼ de taza de azúcar"), i(0.25, null, "de taza de azúcar"), "sin entender, nombre completo después de la cantidad");
  assert.deepEqual(e("1½ tazas de agua"), i(1.5, "taza", "agua"));
  assert.deepEqual(e("¾ taza de crema"), i(0.75, "taza", "crema"));
  assert.deepEqual(e("media taza de leche"), i(0.5, "taza", "leche"));
  assert.deepEqual(e("una cucharada de aceite"), i(1, "cucharada", "aceite"));
  assert.deepEqual(e("dos tazas de agua"), i(2, "taza", "agua"));
  assert.deepEqual(e("Tres dientes de ajo"), i(3, "diente", "ajo"));
  assert.deepEqual(e("3 dientes de ajo"), i(3, "diente", "ajo"));
  assert.deepEqual(e("400g de papa"), i(400, "g", "papa"));
  assert.deepEqual(e("400 gr papa"), i(400, "g", "papa"));
  assert.deepEqual(e("4 huevos"), i(4, null, "huevos"));
  assert.deepEqual(e("un limón"), i(1, null, "limón"));
  assert.deepEqual(e("- 2 piezas de pollo"), i(2, "pieza", "pollo"));
});

test("sin cantidad, al gusto y lo que no se entiende queda como texto", () => {
  assert.deepEqual(e("sal al gusto"), i(null, "al gusto", "sal"));
  assert.deepEqual(e("Pimienta, al gusto"), i(null, "al gusto", "Pimienta"));
  assert.deepEqual(e("aceite"), i(null, null, "aceite"));
  assert.deepEqual(e("2-3 tazas de arroz"), i(null, null, "2-3 tazas de arroz"));
  assert.deepEqual(e("2 tazas"), i(null, null, "2 tazas"));
  assert.deepEqual(e("3kg2 de papa"), i(null, null, "3kg2 de papa"));
  assert.deepEqual(e("0 tazas de arroz"), i(null, null, "0 tazas de arroz"));
  assert.deepEqual(e("1/0 taza de arroz"), i(null, null, "1/0 taza de arroz"));
  assert.deepEqual(e("999999999 tazas de arroz"), i(null, null, "999999999 tazas de arroz"));
  assert.deepEqual(e("   "), i(null, null, ""));
  assert.equal(e("<b>2 tazas</b> <script>x</script>").nombre, "<b>2 tazas</b> <script>x</script>", "texto, nunca HTML");
});

test("pegar una lista: un ingrediente por línea, y en pasos sin viñetas ni numeración", () => {
  assert.deepEqual(dividirIngredientes("• 2 tazas de arroz\n\n- 400 g de papa\r\n☐ sal al gusto\n"), [i(2, "taza", "arroz"), i(400, "g", "papa"), i(null, "al gusto", "sal")]);
  assert.deepEqual(dividirPasos("1. Lava el arroz.\n2) Cuécelo.\nPaso 3: Sirve.\n- Disfruta\n• Repite\n2 huevos se baten aparte.\n10. Fin"), ["Lava el arroz.", "Cuécelo.", "Sirve.", "Disfruta", "Repite", "2 huevos se baten aparte.", "Fin"]);
  assert.deepEqual(dividirPasos("2. Bate los huevos"), ["Bate los huevos"]);
  assert.deepEqual(dividirPasos("2 huevos"), ["2 huevos"]);
  assert.deepEqual(dividirPasos("1.5 tazas de agua"), ["1.5 tazas de agua"], "un decimal no es numeración");
});

test("minutos", () => {
  assert.equal(minutosDeTexto("45 min"), 45);
  assert.equal(minutosDeTexto("1 h 30 min"), 90);
  assert.equal(minutosDeTexto("1 hora"), 60);
  assert.equal(minutosDeTexto("2 horas y 10 minutos"), 130);
  assert.equal(minutosDeTexto("rápido"), null);
});

const COMPLETA = `Arroz con pollo

Rinde: 4 porciones
Tiempo de preparación: 15 min
Tiempo de cocción: 40 min

Ingredientes
- 2 tazas de arroz
- 500 g de pollo
- 3 dientes de ajo
- sal al gusto

Modo de preparación
1. Dora el pollo con el ajo.
2. Agrega el arroz y 4 tazas de agua.
3. Tapa y cocina 20 minutos.`;

test("una receta completa en español, con encabezados", () => {
  const r = entenderReceta(COMPLETA);
  assert.equal(r.nombre, "Arroz con pollo");
  assert.equal(r.porciones, 4);
  assert.equal(r.minutos_preparacion, 15);
  assert.equal(r.minutos_coccion, 40);
  assert.deepEqual(r.ingredientes, [i(2, "taza", "arroz"), i(500, "g", "pollo"), i(3, "diente", "ajo"), i(null, "al gusto", "sal")]);
  assert.deepEqual(r.pasos, ["Dora el pollo con el ajo.", "Agrega el arroz y 4 tazas de agua.", "Tapa y cocina 20 minutos."]);
  assert.deepEqual([r.faltan, r.sobrantes, r.avisos], [[], [], []]);
});

test("otros encabezados, con dos puntos y mayúsculas", () => {
  const r = entenderReceta("# Sopa de fideo\n**INGREDIENTES:**\n1 paquete de fideo\n2 jitomates\n**PROCEDIMIENTO:**\nLicúa los jitomates.\nFríe el fideo.\nRinde 6 porciones\nTiempo: 30 minutos");
  assert.equal(r.nombre, "Sopa de fideo");
  assert.equal(r.porciones, 6);
  assert.equal(r.minutos_coccion, 30);
  assert.equal(r.ingredientes.length, 2);
  assert.deepEqual(r.pasos, ["Licúa los jitomates.", "Fríe el fideo."]);
  assert.equal(entenderReceta("Hotcakes\nElaboración:\nMezcla todo.").pasos[0], "Mezcla todo.");
  assert.equal(entenderReceta("Hotcakes\nInstrucciones: Mezcla todo.").pasos[0], "Mezcla todo.");
});

test("una receta sin encabezados se reparte por cómo se ve cada línea", () => {
  const r = entenderReceta("Guacamole\n3 aguacates\n1/2 cebolla\njugo de 1 limón\nsal al gusto\nMachaca los aguacates con un tenedor y mezcla con la cebolla picada.\nSirve de inmediato con totopos.");
  assert.equal(r.nombre, "Guacamole");
  assert.equal(r.ingredientes.length, 4);
  assert.equal(r.pasos.length, 2);
});

test("si falta una parte, lo dice, y nada se pierde en silencio", () => {
  const r = entenderReceta("Ingredientes\n2 huevos\nNota de la abuela: hazlo con cariño");
  assert.deepEqual(r.faltan, ["el nombre", "los pasos"]);
  assert.deepEqual(r.ingredientes.map((x) => x.nombre), ["huevos", "Nota de la abuela: hazlo con cariño"]);
  assert.deepEqual(entenderReceta("").faltan, ["el nombre", "los ingredientes", "los pasos"]);
  const s = entenderReceta("Receta\nUna historia larga antes.\nIngredientes\n2 huevos\nPasos\nBate.");
  assert.deepEqual(s.sobrantes, ["Una historia larga antes."]);
});

test("los topes avisan, no cortan", () => {
  const muchos = `Receta\nIngredientes\n${Array.from({ length: 70 }, (_, n) => `${n + 1} g de x${n}`).join("\n")}\nPasos\n${Array.from({ length: 45 }, (_, n) => `Paso número ${n}`).join("\n")}`;
  const r = entenderReceta(muchos);
  assert.equal(r.ingredientes.length, 70);
  assert.equal(r.pasos.length, 45);
  assert.equal(r.avisos.length, 2);
});

test("texto enorme o raro no se cuelga", () => {
  const t0 = performance.now();
  assert.ok(entenderReceta("x".repeat(60_000)).avisos[0]!.includes("demasiado largo"));
  entenderReceta(("1 " + "1/".repeat(5000) + "\n").repeat(5));
  entenderReceta("a".repeat(40_000));
  entenderReceta("\u0000\u202e\ud800 ¿?\n".repeat(2000));
  entenderReceta("Ingredientes\n".repeat(3000));
  e("1 ".repeat(20000));
  dividirPasos("\n".repeat(40000));
  assert.ok(performance.now() - t0 < 2000);
  assert.equal(entenderReceta("😀😀\n🍳").nombre, "😀😀");
});

test("el tiempo de un paso: el primero que aparece, y el menor de un rango", () => {
  assert.equal(minutosDePaso("Cuece 20 minutos a fuego bajo."), 20);
  assert.equal(minutosDePaso("Hornea 1 h 30 min."), 90);
  assert.equal(minutosDePaso("Deja reposar de 10 a 15 minutos."), 10);
  assert.equal(minutosDePaso("Cocina entre 1 y 2 horas."), 60);
  assert.equal(minutosDePaso("Hornea 20 min y deja reposar 5 min."), 20);
  assert.equal(minutosDePaso("Mezcla 2 tazas de harina."), null);
  assert.equal(minutosDePaso("Sirve caliente."), null);
});
