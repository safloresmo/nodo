import assert from "node:assert/strict";
import { test } from "node:test";
import { type Deseado, type PrecioVisto, type Presupuesto, ahorro, bajadas, comprasPorDia, descuento, falta, llegoAlObjetivo, masSeguido, monedaPrincipal, ordenPendientes, pendiente, precioSinConfirmar, presupuestoVigente, serieDePrecio } from "../src/calculos.ts";
import { pendientesDe } from "../src/avisos.ts";

// Cifras inventadas y hechas a mano, en centavos. Hoy es 2026-12-16.
const HOY = "2026-12-16";

const deseado = (id: string, extra: Partial<Deseado> = {}): Deseado => ({ id, cosa: id, precio: null, normal: null, moneda: "MXN", tienda: null, prioridad: null, revisado: null, enlace: null, estado: "Deseado", para: null, cuando: null, ahorrado: null, precio_pagado: null, comprado_el: null, ...extra });
const visto = (id: string, deseadoId: string, fecha: string, precio: number, tienda: string | null = "A"): PrecioVisto => ({ id, deseado: deseadoId, fecha, precio, moneda: "MXN", tienda });

const deseados: Deseado[] = [
  deseado("Audífonos", { precio: 289_900, normal: 349_900, prioridad: "Alta", revisado: "2026-12-13", ahorrado: 100_000 }),
  deseado("Mochila", { precio: 129_900, prioridad: "Media", revisado: "2026-11-01" }),
  deseado("Libro", { precio: 45_000, prioridad: "Media", estado: "Apartado", ahorrado: 45_000, revisado: "2026-12-10" }),
  deseado("Teclado", { prioridad: "Baja" }),
  deseado("Lámpara", { precio: 60_000, prioridad: "Baja", revisado: "2026-12-14" }),
  deseado("Cafetera", { precio: 80_000, prioridad: "Alta", estado: "Comprado", precio_pagado: 75_000, comprado_el: "2026-12-05" }),
  deseado("Reloj", { precio: 500_000, prioridad: "Alta", estado: "Descartado" }),
  deseado("Monitor", { precio: 30_000, moneda: "USD", prioridad: "Media" }),
];
const presupuestos: Presupuesto[] = [
  { id: "1", desde: "2026-06-01", monto: 100_000, moneda: "MXN" },
  { id: "2", desde: "2026-12-01", monto: 150_000, moneda: "MXN" },
  { id: "3", desde: "2027-01-01", monto: 999_999, moneda: "MXN" },
];

test("lo pendiente suma por prioridad: 289,900 + 129,900 + 45,000 + 60,000 = 524,800 y el teclado aún sin precio", () => {
  const p = pendiente(deseados, "MXN");
  assert.equal(p.n, 5);
  assert.equal(p.con_precio, 4);
  assert.equal(p.sin_precio, 1);
  assert.equal(p.total, 524_800);
  assert.deepEqual(p.por_prioridad, [
    { prioridad: "Alta", n: 1, total: 289_900, sin_precio: 0 },
    { prioridad: "Media", n: 2, total: 174_900, sin_precio: 0 },
    { prioridad: "Baja", n: 2, total: 60_000, sin_precio: 1 },
  ]);
  // lo comprado y lo descartado no cuentan; el dólar es otra cuenta
  assert.equal(pendiente(deseados, "USD").total, 30_000);
  assert.equal(monedaPrincipal(deseados), "MXN");
  assert.equal(monedaPrincipal([deseado("a", { moneda: "USD" })]), "USD");
});

test("sin prioridad aparece solo si hay algo sin prioridad", () => {
  const p = pendiente([deseado("a", { precio: 100 }), deseado("b", { precio: 200, prioridad: "Alta" })], "MXN");
  assert.deepEqual(p.por_prioridad.map((x) => [x.prioridad, x.total]), [["Alta", 200], ["Media", 0], ["Baja", 0], ["Sin prioridad", 100]]);
});

test("descuento: 289,900 contra 349,900 es 17.1 %; 1,000.00 contra 1,250.00 es 20 %; sin precio normal mayor, nada", () => {
  assert.equal(descuento(deseados[0]!), 17.1);
  assert.equal(descuento({ precio: 100_000, normal: 125_000 }), 20);
  assert.equal(descuento({ precio: 100_000, normal: 100_000 }), null);
  assert.equal(descuento({ precio: 100_000, normal: 90_000 }), null);
  assert.equal(descuento({ precio: null, normal: 90_000 }), null);
});

test("precio sin confirmar: más de 30 días sin revisarlo, o nunca; sin precio no hay qué confirmar", () => {
  // revisado el 10 de noviembre y hoy 13 de diciembre: 33 días
  assert.equal(precioSinConfirmar({ precio: 100_000, revisado: "2026-11-10" }, "2026-12-13"), true);
  assert.equal(precioSinConfirmar({ precio: 100_000, revisado: "2026-11-13" }, "2026-12-13"), false);
  assert.equal(precioSinConfirmar({ precio: 100_000, revisado: "2026-11-12" }, "2026-12-13"), true);
  assert.equal(precioSinConfirmar({ precio: 100_000, revisado: null }, HOY), true);
  assert.equal(precioSinConfirmar({ precio: null, revisado: null }, HOY), false);
  // la mochila se revisó hace 45 días; los audífonos hace 3
  assert.equal(precioSinConfirmar(deseados[1]!, HOY), true);
  assert.equal(precioSinConfirmar(deseados[0]!, HOY), false);
  // una caducidad propia
  assert.equal(precioSinConfirmar(deseados[0]!, HOY, 2), true);
});

test("bajadas: el último precio contra el anterior de la misma tienda, y solo si es reciente", () => {
  const precios: PrecioVisto[] = [
    // audífonos: 330,000 → 310,000 → 289,900 en la tienda A
    visto("1", "Audífonos", "2026-11-20", 330_000),
    visto("2", "Audífonos", "2026-12-01", 310_000),
    visto("3", "Audífonos", "2026-12-13", 289_900),
    // la mochila subió
    visto("4", "Mochila", "2026-10-01", 120_000),
    visto("5", "Mochila", "2026-11-01", 129_900),
    // la lámpara bajó, pero hace 62 días
    visto("6", "Lámpara", "2026-10-01", 70_000),
    visto("7", "Lámpara", "2026-10-15", 60_000),
    // un solo precio visto no es una baja
    visto("8", "Libro", "2026-12-10", 45_000),
    // lo comprado ya no importa
    visto("9", "Cafetera", "2026-12-01", 90_000),
    visto("10", "Cafetera", "2026-12-10", 80_000),
  ];
  const b = bajadas(deseados, precios, HOY);
  assert.equal(b.length, 1);
  // 310,000 − 289,900 = 20,100; 20,100 / 310,000 = 6.48 %
  assert.deepEqual(b[0], { deseado: "Audífonos", tienda: "A", antes: 310_000, ahora: 289_900, baja: 20_100, pct: 6.5, fecha: "2026-12-13", minimo_historico: true });
  // con una ventana de 90 días entra también la lámpara: 10,000 de 70,000 es 14.3 %, y va primero
  const larga = bajadas(deseados, precios, HOY, 90);
  assert.deepEqual(larga.map((x) => [x.deseado, x.pct]), [["Lámpara", 14.3], ["Audífonos", 6.5]]);
});

test("bajadas con dos tiendas: no se compara una con otra y se queda la baja mayor", () => {
  const tablet = [deseado("Tablet", { precio: 90_000, prioridad: "Alta" })];
  const precios = [visto("1", "Tablet", "2026-12-01", 100_000, "A"), visto("2", "Tablet", "2026-12-05", 95_000, "B"), visto("3", "Tablet", "2026-12-10", 90_000, "A")];
  const b = bajadas(tablet, precios, HOY);
  // en A bajó 10,000 de 100,000 (10 %); B tiene un solo precio
  assert.deepEqual([b[0]!.tienda, b[0]!.antes, b[0]!.ahora, b[0]!.pct, b[0]!.minimo_historico], ["A", 100_000, 90_000, 10, true]);
  // si en otra tienda se vio más barato, no es el mínimo
  const mas = [...precios, visto("4", "Tablet", "2026-12-06", 80_000, "C")];
  assert.equal(bajadas(tablet, mas, HOY)[0]!.minimo_historico, false);
});

test("la serie de precio toma el más bajo de cada día y el deseo más seguido es el de la gráfica", () => {
  const precios = [visto("1", "Tablet", "2026-12-05", 95_000, "B"), visto("2", "Tablet", "2026-12-01", 100_000, "A"), visto("3", "Tablet", "2026-12-05", 92_000, "A"), visto("4", "Libro", "2026-12-10", 45_000)];
  assert.deepEqual(serieDePrecio(precios, "Tablet"), [{ fecha: "2026-12-01", valor: 100_000 }, { fecha: "2026-12-05", valor: 92_000 }]);
  const todos = [deseado("Libro"), deseado("Tablet")];
  assert.equal(masSeguido(todos, precios)?.id, "Tablet");
  assert.equal(masSeguido(todos, []), null);
});

test("lo que falta ahorrar: 189,900 + 129,900 + 0 + 60,000 = 379,800 de 524,800, con 145,000 apartados", () => {
  assert.equal(falta(deseados[0]!), 189_900);
  assert.equal(falta(deseados[1]!), 129_900);
  assert.equal(falta(deseados[2]!), 0);
  assert.equal(falta(deseados[3]!), null);
  // apartar de más no da una falta negativa
  assert.equal(falta({ precio: 1_000, ahorrado: 5_000 }), 0);
  const a = ahorro(deseados, presupuestos, "MXN", HOY);
  assert.equal(a.total, 524_800);
  assert.equal(a.ahorrado, 145_000);
  assert.equal(a.falta, 379_800);
  assert.equal(a.total, a.ahorrado + a.falta);
  assert.deepEqual(a.listos, ["Libro"]);
});

test("presupuesto: rige el de la fecha más reciente que ya llegó; lo gastado en el mes, lo que queda y lo que cabe", () => {
  assert.equal(presupuestoVigente(presupuestos, "MXN", HOY)?.monto, 150_000);
  assert.equal(presupuestoVigente(presupuestos, "MXN", "2026-11-30")?.monto, 100_000);
  assert.equal(presupuestoVigente(presupuestos, "MXN", "2026-05-31"), null);
  assert.equal(presupuestoVigente(presupuestos, "USD", HOY), null);
  const p = ahorro(deseados, presupuestos, "MXN", HOY).presupuesto!;
  assert.equal(p.mensual, 150_000);
  // la cafetera se compró este mes en 750.00 (no en los 800.00 de su precio)
  assert.equal(p.gastado_mes, 75_000);
  assert.equal(p.restante_mes, 75_000);
  // 379,800 / 150,000 = 2.53: tres meses
  assert.equal(p.meses_para_cubrir, 3);
  // de lo que falta, solo la lámpara (60,000) cabe en los 75,000 que quedan; el libro ya está completo
  assert.deepEqual(p.cabe_este_mes, ["Lámpara"]);
  // otro mes: lo comprado en diciembre no gasta enero
  assert.equal(ahorro(deseados, presupuestos, "MXN", "2027-01-05").presupuesto!.gastado_mes, 0);
  // sin presupuesto, nada que calcular
  assert.equal(ahorro(deseados, [], "MXN", HOY).presupuesto, null);
  // sin nada que ahorrar, cero meses
  assert.equal(ahorro([deseado("a", { precio: 1_000, ahorrado: 1_000 })], presupuestos, "MXN", HOY).presupuesto!.meses_para_cubrir, 0);
});

test("lo comprado se suma por día a lo pagado, o al precio si no se anotó", () => {
  const lista = [deseado("a", { estado: "Comprado", precio: 100, precio_pagado: 90, comprado_el: "2026-12-05" }), deseado("b", { estado: "Comprado", precio: 50, comprado_el: "2026-12-05" }), deseado("c", { estado: "Comprado", precio: 10, comprado_el: "2026-11-01" }), deseado("d", { estado: "Deseado", precio: 999 })];
  assert.deepEqual(comprasPorDia(lista, "MXN"), [{ fecha: "2026-11-01", valor: 10 }, { fecha: "2026-12-05", valor: 140 }]);
});

test("el orden de lo pendiente: lo más querido primero y, a igual prioridad, lo más barato; sin precio al final de su grupo", () => {
  const o = ordenPendientes([deseado("c", { prioridad: "Baja", precio: 1 }), deseado("b", { prioridad: "Alta", precio: 500 }), deseado("a", { prioridad: "Alta", precio: 100 }), deseado("z", { prioridad: "Alta" }), deseado("y")]);
  assert.deepEqual(o.map((d) => d.id), ["a", "b", "z", "c", "y"]);
});

test("objetivo: llega si el precio es menor o igual; no si es mayor, si falta el objetivo o si ya se compró", () => {
  assert.equal(llegoAlObjetivo(deseado("a", { precio: 100_000, objetivo: 100_000 })), true);
  assert.equal(llegoAlObjetivo(deseado("b", { precio: 90_000, objetivo: 100_000, estado: "Apartado" })), true);
  assert.equal(llegoAlObjetivo(deseado("c", { precio: 100_100, objetivo: 100_000 })), false);
  assert.equal(llegoAlObjetivo(deseado("d", { precio: 50_000 })), false);
  assert.equal(llegoAlObjetivo(deseado("e", { precio: 50_000, objetivo: 100_000, estado: "Comprado" })), false);
  assert.equal(llegoAlObjetivo(deseado("f", { objetivo: 100_000 })), false);
});

test("aviso del objetivo: uno por precio alcanzado, con el precio en la clave, y sin repetir la bajada del mismo deseo", () => {
  const des = [deseado("x", { precio: 90_000, objetivo: 100_000, moneda: "MXN", revisado: "2026-12-15" }), deseado("y", { precio: 150_000, objetivo: 100_000 }), deseado("z", { precio: 80_000 })];
  const vistos = [visto("1", "x", "2026-12-10", 120_000), visto("2", "x", "2026-12-15", 90_000), visto("3", "z", "2026-12-10", 90_000), visto("4", "z", "2026-12-15", 80_000)];
  const datos = { area: "a", colecciones: {}, precios: vistos.map((d) => ({ id: d.id, version: 1, d: { ...d, nota: null } })), presupuestos: [], deseados: des.map((d) => ({ id: d.id, version: 1, d: { ...d, nota: null } })) };
  const p = pendientesDe(datos, HOY);
  assert.deepEqual(p.filter((x) => x.tipo === "deseado_objetivo").map((x) => [x.clave, x.detalle]), [["deseados:objetivo:x:90000", "Llegó a tu precio"]]);
  // «x» también bajó, pero solo sale el del objetivo; «z» bajó y no tiene objetivo
  assert.deepEqual(p.filter((x) => x.tipo === "deseado_baja").map((x) => x.texto), ["z"]);
  // sale durante la semana siguiente a anotar el precio, y después ya no
  const sale = (hoy: string) => pendientesDe(datos, hoy).some((x) => x.tipo === "deseado_objetivo");
  assert.deepEqual([sale("2026-12-22"), sale("2026-12-23")], [true, false]);
});
