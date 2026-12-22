import assert from "node:assert/strict";
import { test } from "node:test";
import { type GastoDeGrupo, dividir, liquidacion, movibleDePago, pagosGastoPorGasto, repartir, saldosDelGrupo } from "../src/amigos.ts";

const suma = (x: number[]) => x.reduce((a, b) => a + b, 0);

test("repartir no pierde ni inventa centavos y el sobrante siempre va igual", () => {
  assert.deepEqual(repartir(1000, [1, 1, 1]), [334, 333, 333]);
  assert.deepEqual(repartir(1000, [1, 1, 1]), [334, 333, 333]);
  assert.deepEqual(repartir(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(repartir(2, [1, 1, 1]), [1, 1, 0]);
  assert.deepEqual(repartir(5, [3, 2]), [3, 2]);
  // el mayor resto gana el centavo, aunque vaya después
  assert.deepEqual(repartir(10, [1, 2]), [3, 7]);
  for (let t = 1; t < 400; t += 7) for (const p of [[1, 1, 1], [1, 2, 3], [7, 1], [5, 5, 5, 5, 5, 5, 5], [100, 1, 1]]) assert.equal(suma(repartir(t, p)), t);
});

test("por igual, por partes (admite tercios) y por consumo suman siempre el total", () => {
  const tres = ["a", "b", "c"].map((persona) => ({ persona }));
  assert.deepEqual(dividir("igual", 100000, tres).map((x) => x.monto), [33334, 33333, 33333]);
  const partes = dividir("partes", 200000, [{ persona: "a", unidades: 2 }, { persona: "b", unidades: 1 }, { persona: "c", unidades: 2 }]);
  assert.deepEqual(partes.map((x) => x.monto), [80000, 40000, 80000]);
  assert.equal(suma(dividir("partes", 100000, ["a", "b", "c"].map((persona) => ({ persona, unidades: 1 }))).map((x) => x.monto)), 100000);
  // la cena de la maqueta: $1,400 con $1,200 pedidos; los $200 de propina y compartido van en proporción a lo pedido
  const cena = dividir("consumo", 140000, [{ persona: "a", pedido: 25000 }, { persona: "b", pedido: 35000 }, { persona: "c", pedido: 25000 }, { persona: "d", pedido: 35000 }]);
  assert.equal(suma(cena.map((x) => x.monto)), 140000);
  assert.deepEqual(cena.map((x) => x.monto), [29167, 40833, 29167, 40833]);
  // nadie pidió nada: por igual
  assert.deepEqual(dividir("consumo", 101, [{ persona: "a", pedido: 0 }, { persona: "b", pedido: 0 }]).map((x) => x.monto), [51, 50]);
  assert.throws(() => dividir("consumo", 1000, [{ persona: "a", pedido: 1001 }]));
  assert.throws(() => dividir("partes", 1000, [{ persona: "a", unidades: 0 }]));
  assert.throws(() => dividir("igual", 1000, [{ persona: "a" }, { persona: "a" }]));
});

const gastos: GastoDeGrupo[] = [
  { id: "1", pago: "m", monto: 400000, partes: [{ persona: "m", monto: 100000 }, { persona: "b", monto: 100000 }, { persona: "c", monto: 100000 }, { persona: "d", monto: 100000 }] },
  { id: "2", pago: "c", monto: 200000, partes: [{ persona: "m", monto: 40000 }, { persona: "b", monto: 40000 }, { persona: "c", monto: 40000 }, { persona: "d", monto: 80000 }] },
  { id: "3", pago: "c", monto: 140000, partes: [{ persona: "m", monto: 30000 }, { persona: "b", monto: 40000 }, { persona: "c", monto: 30000 }, { persona: "d", monto: 40000 }] },
  { id: "4", pago: "b", monto: 80000, partes: ["m", "b", "c", "d"].map((persona) => ({ persona, monto: 20000 })) },
];
const orden = new Map([["m", 1], ["b", 2], ["c", 3], ["d", 4]]);

test("la liquidación de la maqueta: tres pagos, suman las deudas y nadie paga de más", () => {
  const s = saldosDelGrupo(["m", "b", "c", "d"], gastos, []);
  assert.equal(suma([...s.values()]), 0);
  assert.deepEqual([...s], [["m", 210000], ["b", -120000], ["c", 150000], ["d", -240000]]);
  const l = liquidacion(s, orden);
  assert.equal(l.length, 3);
  assert.equal(pagosGastoPorGasto(gastos), 12);
  for (const p of ["b", "d"]) assert.equal(suma(l.filter((x) => x.de === p).map((x) => x.monto)), -s.get(p)!);
  for (const p of ["m", "c"]) assert.equal(suma(l.filter((x) => x.a === p).map((x) => x.monto)), s.get(p)!);
});

test("los pagos hechos bajan lo que falta, y dos parejas aparte se saldan por separado", () => {
  const s = saldosDelGrupo(["m", "b", "c", "d"], gastos, [{ de: "d", a: "m", monto: 210000 }]);
  assert.deepEqual([...s], [["m", 0], ["b", -120000], ["c", 150000], ["d", -30000]]);
  assert.deepEqual(liquidacion(s, orden), [{ de: "b", a: "c", monto: 120000 }, { de: "d", a: "c", monto: 30000 }]);
  const dos = new Map([["a", 500], ["b", -500], ["c", 700], ["d", -700]]);
  assert.equal(liquidacion(dos, new Map([["a", 1], ["b", 2], ["c", 3], ["d", 4]])).length, 2);
  assert.deepEqual(liquidacion(new Map([["a", 0]]), new Map()), []);
});

test("muchas personas: el voraz también suma las deudas", () => {
  const s = new Map<string, number>();
  const o = new Map<string, number>();
  for (let i = 0; i < 18; i++) {
    s.set(`p${i}`, i < 9 ? 100 * (i + 1) : -100 * (i - 8) - (i === 17 ? 0 : 0));
    o.set(`p${i}`, i);
  }
  const l = liquidacion(s, o);
  assert.equal(suma(l.map((x) => x.monto)), suma([...s.values()].filter((x) => x > 0)));
  assert.ok(l.length <= 17);
});

test("lo que se mueve de un pago nunca pasa de lo que la cuenta del grupo lleva", () => {
  assert.equal(movibleDePago(-75000, true, 75000), 75000);
  assert.equal(movibleDePago(-75000, true, 100000), 75000);
  assert.equal(movibleDePago(75000, true, 100000), 0);
  assert.equal(movibleDePago(75000, false, 30000), 30000);
  assert.equal(movibleDePago(0, false, 30000), 0);
});
