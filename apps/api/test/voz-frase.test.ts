import assert from "node:assert/strict";
import { test } from "node:test";
import { cifrasDeMonto, entender, leerNumero } from "../src/voz-frase.ts";

// Lo que se dicta al teléfono, tal como lo entrega Siri: mayúscula inicial, punto final, a veces sin acentos.
const ctx = {
  hoy: "2026-12-23",
  cuentas: [
    { cuenta: "c-nu", nombre: "Nu" },
    { cuenta: "c-bbva-a", nombre: "BBVA Azul" },
    { cuenta: "c-bbva-o", nombre: "BBVA Oro" },
  ],
};
const gasto = (frase: string) => {
  const e = entender(frase, ctx);
  assert.equal(e.tipo, "gasto", `${frase}: ${JSON.stringify(e)}`);
  return e as Extract<ReturnType<typeof entender>, { tipo: "gasto" }>;
};
const duda = (frase: string) => {
  const e = entender(frase, ctx);
  assert.equal(e.tipo, "duda", `${frase}: ${JSON.stringify(e)}`);
  return (e as { decir: string }).decir;
};
const cosas = (frase: string) => {
  const e = entender(frase, ctx);
  assert.equal(e.tipo, "super", `${frase}: ${JSON.stringify(e)}`);
  return (e as { cosas: { cosa: string; cantidad: string | null }[] }).cosas;
};

test("los números con palabras, de uno a novecientos mil y «y medio»", () => {
  const v = (t: string) => leerNumero(t.split(" "), 0);
  assert.equal(v("ochenta")?.valor, 80);
  assert.equal(v("treinta y cinco")?.valor, 35);
  assert.equal(v("veintiuno")?.valor, 21);
  assert.equal(v("ciento veinte")?.valor, 120);
  assert.equal(v("cien")?.valor, 100);
  assert.equal(v("mil")?.valor, 1000);
  assert.equal(v("mil doscientos")?.valor, 1200);
  assert.equal(v("dos mil quinientos cincuenta")?.valor, 2550);
  assert.equal(v("novecientos mil")?.valor, 900000);
  assert.equal(v("novecientos noventa y nueve mil novecientos noventa y nueve")?.valor, 999999);
  assert.equal(v("ciento cincuenta y medio")?.valor, 150.5);
  assert.equal(v("mil y medio")?.ambiguo, true);
  assert.equal(v("tacos"), null);
  assert.equal(v("y medio"), null);
});

test("cifras de monto: «dos tacos» no son 2 pesos, «dos pesos» sí", () => {
  assert.equal(cifrasDeMonto("dos tacos 80").texto, "dos tacos 80");
  assert.equal(cifrasDeMonto("dos pesos de chicle").texto, "2 pesos de chicle");
  assert.equal(cifrasDeMonto("mil doscientos de renta").texto, "1200 de renta");
});

test("gastos con cifras y con palabras", () => {
  assert.deepEqual(gasto("Gasté 80 en tacos."), { tipo: "gasto", monto: 8000, concepto: "tacos", cuenta: null, fecha: null });
  assert.equal(gasto("gasté ochenta pesos en tacos").monto, 8000);
  assert.equal(gasto("Ochenta pesos de gasolina con Nu.").concepto, "gasolina");
  assert.equal(gasto("Ochenta pesos de gasolina con Nu.").cuenta, "c-nu");
  assert.equal(gasto("pagué mil doscientos de renta").monto, 120000);
  assert.equal(gasto("pague mil doscientos pesos de la renta").concepto, "la renta");
  assert.equal(gasto("Gasté ciento cincuenta y medio en el cine").monto, 15050);
  assert.equal(gasto("compré café por 45 pesos").monto, 4500);
  assert.equal(gasto("Gasté $1,200 en la gasolina.").monto, 120000);
  assert.equal(gasto("gaste 350.50 en el super de la esquina").monto, 35050);
  assert.equal(gasto("gasté 80 pesos en tacos ayer").fecha, "2026-12-22");
  assert.equal(gasto("Gasté doscientos cincuenta en uber hoy.").fecha, "2026-12-23");
  assert.equal(gasto("gasté novecientos noventa y nueve en el coche").monto, 99900);
});

test("gastos con ruido de dictado", () => {
  assert.equal(gasto("  GASTÉ   80   EN   TACOS  ").monto, 8000);
  assert.equal(gasto("gasté 80 en tacos,").concepto, "tacos");
  assert.equal(gasto("¿Gasté 80 en tacos?").monto, 8000);
  assert.equal(gasto("gaste cuarenta y cinco en cafe").monto, 4500);
  assert.equal(gasto("Gasté 3 tacos 90").monto, 9000);
  assert.equal(gasto("anota 120 de oxxo con bbva azul").cuenta, "c-bbva-a");
});

test("lo dudoso no se anota y se pregunta", () => {
  assert.match(duda("gasté en tacos"), /monto/);
  assert.match(duda("gasté mil y medio en tacos"), /monto/);
  assert.match(duda("gasté dos en tacos"), /monto/);
  assert.match(duda("gasté 80 y 90 en tacos"), /solo monto/);
  assert.match(duda("gasté 80"), /En qué fue/);
  assert.match(duda("gasté 80 en gasolina con bbva"), /cuentas/);
  assert.match(duda("gasté un millón en una casa"), /monto/);
  assert.match(duda("gasté un millón de pesos"), /monto/);
  assert.match(duda("hola qué tal"), /No entendí/);
  assert.match(duda("."), /No entendí/);
  assert.match(duda("gasté 12000000 en un coche"), /muy alto/);
  assert.match(duda("gasté novecientos mil en el coche"), /muy alto/);
  assert.match(duda("me falta jabón 20 pesos y gasté 30"), /gasto o algo/);
});

test("los ingresos se reconocen pero no se anotan por voz", () => {
  assert.equal(entender("me pagaron 5000 de nómina", ctx).tipo, "ingreso");
  assert.equal(entender("Cobré mil quinientos.", ctx).tipo, "ingreso");
  assert.equal(entender("ingreso de 300 por una venta", ctx).tipo, "ingreso");
});

test("el súper: una o varias cosas, con cantidades", () => {
  assert.deepEqual(cosas("Agrega leche y dos kilos de tortilla al súper."), [{ cosa: "Leche", cantidad: null }, { cosa: "Tortilla", cantidad: "2 kilos" }]);
  assert.deepEqual(cosas("me falta jabón"), [{ cosa: "Jabón", cantidad: null }]);
  assert.deepEqual(cosas("Me faltan huevos, pan y atún"), [{ cosa: "Huevos", cantidad: null }, { cosa: "Pan", cantidad: null }, { cosa: "Atún", cantidad: null }]);
  assert.deepEqual(cosas("agrega medio kilo de queso al super"), [{ cosa: "Queso", cantidad: "medio kilo" }]);
  assert.deepEqual(cosas("agrega kilo y medio de limones al súper"), [{ cosa: "Limones", cantidad: "kilo y medio" }]);
  assert.deepEqual(cosas("pon 3 litros de leche en la lista del súper"), [{ cosa: "Leche", cantidad: "3 litros" }]);
  assert.deepEqual(cosas("necesito un jabón para el super"), [{ cosa: "Jabón", cantidad: null }]);
  assert.deepEqual(cosas("agrega al súper una caja de galletas"), [{ cosa: "Galletas", cantidad: "1 caja" }]);
  assert.deepEqual(cosas("se acabó el café"), [{ cosa: "Café", cantidad: null }]);
  assert.deepEqual(cosas("Agrega papel higiénico y shampoo en el súper."), [{ cosa: "Papel higiénico", cantidad: null }, { cosa: "Shampoo", cantidad: null }]);
  assert.deepEqual(cosas("Agrega 2 docenas de huevo al super"), [{ cosa: "Huevo", cantidad: "2 docenas" }]);
  assert.match(duda("agrega al súper"), /Qué hace falta/);
});

test("tareas, con su fecha cuando la dicen", () => {
  assert.deepEqual(entender("Recuérdame pagar el agua mañana.", ctx), { tipo: "tarea", texto: "Pagar el agua", vence: "2026-12-24" });
  assert.deepEqual(entender("tarea comprar foco", ctx), { tipo: "tarea", texto: "Comprar foco", vence: null });
  assert.deepEqual(entender("recuérdame llamar al dentista hoy", ctx), { tipo: "tarea", texto: "Llamar al dentista", vence: "2026-12-23" });
  assert.deepEqual(entender("recuerdame que renueve la licencia pasado mañana", ctx), { tipo: "tarea", texto: "Renueve la licencia", vence: "2026-12-25" });
  assert.deepEqual(entender("Recuérdame sacar la basura el lunes", ctx), { tipo: "tarea", texto: "Sacar la basura", vence: "2026-12-28" });
  assert.deepEqual(entender("tengo que pagar 500 al plomero", ctx), { tipo: "tarea", texto: "Pagar 500 al plomero", vence: null });
  assert.match(duda("recuérdame"), /Qué quieres/);
});
