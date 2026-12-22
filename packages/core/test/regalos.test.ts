import assert from "node:assert/strict";
import { test } from "node:test";
import { anotarPrecioVisto, bajaDePrecio, cuentaDelAnio, diaDeAnioValido, fechaEnAnio, fechaPrincipal, historiaDeAnios, llegoAlObjetivo, parecidoA, proximaVez, textoDeFecha } from "../src/regalos.ts";

test("el 29 de febrero se celebra el 28 en los años sin bisiesto", () => {
  assert.equal(fechaEnAnio(2, 29, 2027), "2027-02-28");
  assert.equal(fechaEnAnio(2, 29, 2028), "2028-02-29");
  assert.equal(fechaEnAnio(2, 29, 2100), "2100-02-28");
  assert.ok(diaDeAnioValido(2, 29) && !diaDeAnioValido(2, 30) && !diaDeAnioValido(4, 31) && !diaDeAnioValido(13, 1) && !diaDeAnioValido(1, 0));
});

test("la siguiente vez: hoy cuenta, el año que viene si ya pasó, y la edad solo con año", () => {
  assert.deepEqual(proximaVez({ tipo: "cumple", mes: 1, dia: 6, anio: 1997 }, "2026-12-22"), { fecha: "2027-01-06", dias: 15, numero: 30 });
  assert.equal(proximaVez({ tipo: "cumple", mes: 12, dia: 22 }, "2026-12-22").dias, 0);
  assert.equal(proximaVez({ tipo: "cumple", mes: 12, dia: 21 }, "2026-12-22").fecha, "2027-12-21");
  assert.equal(proximaVez({ tipo: "cumple", mes: 2, dia: 29, anio: 2000 }, "2027-01-10").fecha, "2027-02-28");
  assert.equal(proximaVez({ tipo: "cumple", mes: 5, dia: 5 }, "2026-12-22").numero, null);
  assert.equal(proximaVez({ tipo: "cumple", mes: 5, dia: 5, anio: 2030 }, "2026-12-22").numero, null, "un año futuro no da edad");
});

test("los textos no inventan edades", () => {
  assert.equal(textoDeFecha({ tipo: "cumple", mes: 1, dia: 6 }, null), "cumpleaños");
  assert.equal(textoDeFecha({ tipo: "cumple", mes: 1, dia: 6, anio: 1997 }, 30), "cumple 30");
  assert.equal(textoDeFecha({ tipo: "aniversario", mes: 10, dia: 9, anio: 1990 }, 1), "1 año juntos");
  assert.equal(textoDeFecha({ tipo: "otro", etiqueta: " Su santo ", mes: 3, dia: 19 }, null), "Su santo");
  assert.equal(textoDeFecha({ tipo: "madres", mes: 5, dia: 10 }, null), "Día de las madres");
});

test("el presupuesto compara con lo comprado, el año nuevo empieza en cero y conserva la historia", () => {
  const presupuestos = [{ anio: 2026, centavos: 150_000 }];
  const compras = [{ fecha: "2026-05-01", centavos: 60_000 }, { fecha: "2026-12-10", centavos: 45_000 }];
  assert.deepEqual(cuentaDelAnio(2026, presupuestos, compras), { anio: 2026, presupuesto: 150_000, gastado: 105_000, libre: 45_000, pct: 70 });
  assert.deepEqual(cuentaDelAnio(2027, presupuestos, compras), { anio: 2027, presupuesto: 150_000, gastado: 0, libre: 150_000, pct: 0 });
  assert.equal(cuentaDelAnio(2025, presupuestos, compras).presupuesto, null);
  assert.equal(cuentaDelAnio(2027, [...presupuestos, { anio: 2027, centavos: 200_000 }], compras).presupuesto, 200_000);
  assert.equal(cuentaDelAnio(2026, presupuestos, [{ fecha: "2026-01-01", centavos: 200_000 }]).libre, -50_000);
  assert.equal(cuentaDelAnio(2026, presupuestos, [{ fecha: "2026-01-01", centavos: 200_000 }]).pct, 100);
  assert.deepEqual(historiaDeAnios(2027, presupuestos, compras).map((h) => [h.anio, h.gastado]), [[2026, 105_000]]);
});

test("precios vistos: corrige el mismo día y tienda, avisa la baja y el objetivo", () => {
  let h = anotarPrecioVisto([], { fecha: "2026-11-01", precio: 45_000, tienda: "Vivero" });
  h = anotarPrecioVisto(h, { fecha: "2026-12-01", precio: 40_000, tienda: "Vivero" });
  assert.deepEqual(bajaDePrecio(h), { de: 45_000, a: 40_000, pct: 11 });
  h = anotarPrecioVisto(h, { fecha: "2026-12-01", precio: 42_000, tienda: "Vivero" });
  assert.equal(h.length, 2);
  assert.equal(bajaDePrecio(h)?.a, 42_000);
  assert.equal(bajaDePrecio(anotarPrecioVisto(h, { fecha: "2026-12-05", precio: 90_000, tienda: "Otra" })), null, "otra tienda no compara");
  assert.ok(llegoAlObjetivo(40_000, 40_000) && !llegoAlObjetivo(40_001, 40_000) && !llegoAlObjetivo(null, 1) && !llegoAlObjetivo(1, null));
  let largo = h;
  for (let i = 0; i < 40; i++) largo = anotarPrecioVisto(largo, { fecha: `2027-01-${String((i % 28) + 1).padStart(2, "0")}`, precio: 1000 + i, tienda: `T${i}` });
  assert.equal(largo.length, 30);
});

test("parecido: comparten una palabra de cinco letras o más con lo ya regalado", () => {
  const antes = [{ nombre: "Libro de jardinería", anio: 2024 }, { nombre: "Bufanda azul", anio: 2026 }];
  assert.equal(parecidoA("Libro de plantas", antes)?.anio, 2024);
  assert.equal(parecidoA("Tetera de barro", antes), null);
  assert.equal(parecidoA("Una de azul", antes), null);
});

test("la fecha principal es una suya antes que Navidad o el Día de las madres", () => {
  const f = (tipo: any, dias: number) => ({ tipo, dias });
  assert.equal(fechaPrincipal([f("navidad", 3), f("cumple", 15), f("otro", 40)])?.tipo, "cumple");
  assert.equal(fechaPrincipal([f("navidad", 3), f("madres", 100)])?.tipo, "navidad");
  assert.equal(fechaPrincipal([]), null);
});
