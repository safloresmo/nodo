import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ContextoDeTurnos,
  type Quehacer,
  agenda,
  candidatos,
  clasificarVencimientos,
  cuadra,
  despuesDeHacer,
  diferenciaConElAnterior,
  domingoDe,
  estadoDeQuehacer,
  faltantes,
  frecuentes,
  lunesDe,
  piezasDeCantidad,
  porCaducar,
  quienToca,
  repartir,
  saldos,
  siguienteVencimiento,
  sumarMeses,
  totalEstimado,
  transferencias,
  ultimosPrecios,
  urgenciaDeQuehacer,
  vencimientoDeGarantia,
} from "../src/calculos.ts";

// Cifras calculadas a mano. Las personas son «a», «b», «c»; el dinero, en centavos.

const q = (extra: Partial<Quehacer> = {}): Quehacer => ({ id: "q1", tarea: "Sacar la basura", cada_dias: 1, proxima: "2026-12-14", hecho: false, pausada: false, responsable_id: null, rotacion: ["a", "b", "c"], ultima_vez: null, ...extra });
const gente = (...ids: string[]) => ids.map((id) => ({ id, nombre: id.toUpperCase(), nivel: "datos" as const }));
const ctx = (extra: Partial<ContextoDeTurnos> = {}): ContextoDeTurnos => ({ personas: gente("a", "b", "c"), ausencias: [], hechos: [], ...extra });

test("fechas: lunes y domingo de la semana, y meses que no se pasan del fin de mes", () => {
  // el 14 de diciembre de 2026 es lunes
  assert.equal(lunesDe("2026-12-17"), "2026-12-14");
  assert.equal(domingoDe("2026-12-17"), "2026-12-20");
  assert.equal(lunesDe("2026-12-20"), "2026-12-14");
  assert.equal(sumarMeses("2026-01-31", 1), "2026-02-28");
  assert.equal(sumarMeses("2028-01-31", 1), "2028-02-29");
  assert.equal(sumarMeses("2026-11-15", 3), "2027-02-15");
  assert.equal(sumarMeses("2026-12-31", 12), "2027-12-31");
});

test("repartir: 100.00 entre tres, el centavo que sobra lo absorbe quien pagó", () => {
  assert.deepEqual(repartir(10000, [1, 1, 1], 0), [3334, 3333, 3333]);
  assert.deepEqual(repartir(10000, [1, 1, 1], 2), [3333, 3333, 3334]);
  // sin que el pagador participe, la persona de más peso (la primera en empate) se lleva el resto: 10.01 entre tres
  assert.deepEqual(repartir(1001, [1, 1, 1]), [335, 333, 333]);
});

test("repartir: partes desiguales (2 a 1 a 1 y 3 a 2) suman siempre el total", () => {
  assert.deepEqual(repartir(10000, [2, 1, 1]), [5000, 2500, 2500]);
  // 101 por 3/5 = 60.6 y por 2/5 = 40.4: 60 + 40 = 100 y sobra 1, que absorbe quien pagó (el segundo)
  assert.deepEqual(repartir(101, [3, 2], 1), [60, 41]);
  for (const [total, pesos] of [[99999, [7, 3, 1]], [1, [1, 1, 1]], [123456789, [5, 5, 3, 2, 1]]] as const) {
    assert.equal(repartir(total, [...pesos]).reduce((a, b) => a + b, 0), total);
  }
  // un centavo entre tres: dos se quedan en cero porque el total no alcanza; la base exige partes mayores que cero, así que quien arma el reparto las quita
  assert.deepEqual(repartir(1, [1, 1, 1]), [1, 0, 0]);
  assert.throws(() => repartir(0, [1]), RangeError);
  assert.throws(() => repartir(100, []), RangeError);
  assert.throws(() => repartir(100, [1, 0]), RangeError);
});

test("saldos de tres personas con un reparto desigual: a 200.00, b -300.00, c 100.00, y suman cero", () => {
  // a pagó 900.00 de súper entre los tres; b pagó 300.00 de gas entre los tres; c pagó 600.00 de luz: a 300, b 200, c 100
  const s = saldos(
    [
      { pago: "a", monto: 90000, moneda: "MXN", partes: [{ persona: "a", monto: 30000 }, { persona: "b", monto: 30000 }, { persona: "c", monto: 30000 }] },
      { pago: "b", monto: 30000, moneda: "MXN", partes: [{ persona: "a", monto: 10000 }, { persona: "b", monto: 10000 }, { persona: "c", monto: 10000 }] },
      { pago: "c", monto: 60000, moneda: "MXN", partes: [{ persona: "a", monto: 30000 }, { persona: "b", monto: 20000 }, { persona: "c", monto: 10000 }] },
    ],
    [],
  );
  assert.deepEqual(s, { MXN: { a: 20000, b: -30000, c: 10000 } });
  assert.ok(cuadra(s));
  // b le paga 200.00 a a y 100.00 a c: dos pagos, no más
  assert.deepEqual(transferencias(s.MXN!), [
    { de: "b", a: "a", monto: 20000 },
    { de: "b", a: "c", monto: 10000 },
  ]);
});

test("una liquidación registrada baja la deuda de quien paga y el saldo de quien recibe, y todo sigue cuadrando", () => {
  const gastos = [{ pago: "a", monto: 90000, moneda: "MXN", partes: [{ persona: "a", monto: 30000 }, { persona: "b", monto: 30000 }, { persona: "c", monto: 30000 }] }];
  assert.deepEqual(saldos(gastos, []), { MXN: { a: 60000, b: -30000, c: -30000 } });
  // b le paga 300.00 a a: b queda a mano
  const s = saldos(gastos, [{ de: "b", a: "a", monto: 30000, moneda: "MXN" }]);
  assert.deepEqual(s, { MXN: { a: 30000, b: 0, c: -30000 } });
  assert.ok(cuadra(s));
  assert.deepEqual(transferencias(s.MXN!), [{ de: "c", a: "a", monto: 30000 }]);
  // y si c también paga, nadie debe nada
  const a_mano = saldos(gastos, [{ de: "b", a: "a", monto: 30000, moneda: "MXN" }, { de: "c", a: "a", monto: 30000, moneda: "MXN" }]);
  assert.deepEqual(transferencias(a_mano.MXN!), []);
});

test("las monedas no se mezclan y cada una cuadra por separado", () => {
  const s = saldos(
    [
      { pago: "a", monto: 1000, moneda: "MXN", partes: [{ persona: "a", monto: 500 }, { persona: "b", monto: 500 }] },
      { pago: "b", monto: 2000, moneda: "USD", partes: [{ persona: "a", monto: 1200 }, { persona: "b", monto: 800 }] },
    ],
    [],
  );
  assert.deepEqual(s, { MXN: { a: 500, b: -500 }, USD: { a: -1200, b: 1200 } });
  assert.ok(cuadra(s));
  assert.equal(cuadra({ MXN: { a: 1, b: 0 } }), false);
});

test("pagos mínimos: cinco saldos en dos grupos que suman cero se saldan con tres pagos, no cuatro", () => {
  // a +10.00, b +9.00, c -4.00, d -6.00, e -9.00: {b, e} se compensan solos y {a, c, d} también
  const pagos = transferencias({ a: 1000, b: 900, c: -400, d: -600, e: -900 });
  assert.equal(pagos.length, 3);
  assert.deepEqual(pagos, [
    { de: "e", a: "b", monto: 900 },
    { de: "d", a: "a", monto: 600 },
    { de: "c", a: "a", monto: 400 },
  ]);
  // cada pago deja a todos en cero
  const neto: Record<string, number> = { a: 1000, b: 900, c: -400, d: -600, e: -900 };
  for (const p of pagos) {
    neto[p.a]! -= p.monto;
    neto[p.de]! += p.monto;
  }
  assert.deepEqual(Object.values(neto), [0, 0, 0, 0, 0]);
});

test("pagos mínimos: cuatro personas con saldos iguales de dos en dos son dos pagos", () => {
  assert.deepEqual(transferencias({ a: 500, b: 500, c: -500, d: -500 }).map((p) => p.monto), [500, 500]);
  assert.deepEqual(transferencias({}), []);
  assert.deepEqual(transferencias({ a: 0, b: 0 }), []);
});

test("alguien que entra a mitad: sus saldos nacen cuando entra, y quien sale conserva lo que debe", () => {
  // primero viven a y b: a paga 100.00 entre los dos. Después entra c y a paga 300.00 entre los tres. Después sale b, que no aparece en los gastos nuevos.
  const s = saldos(
    [
      { pago: "a", monto: 10000, moneda: "MXN", partes: [{ persona: "a", monto: 5000 }, { persona: "b", monto: 5000 }] },
      { pago: "a", monto: 30000, moneda: "MXN", partes: [{ persona: "a", monto: 10000 }, { persona: "b", monto: 10000 }, { persona: "c", monto: 10000 }] },
      { pago: "c", monto: 20000, moneda: "MXN", partes: [{ persona: "a", monto: 10000 }, { persona: "c", monto: 10000 }] },
    ],
    [],
  );
  // a: +10000 −5000 +30000 −10000 −10000 = 15000; b: −5000 −10000 = −15000; c: −10000 +20000 −10000 = 0
  assert.deepEqual(s.MXN, { a: 15000, b: -15000, c: 0 });
  assert.ok(cuadra(s));
  // c no debe nada y no aparece en los pagos; b, que ya no está, sigue debiéndole a a
  assert.deepEqual(transferencias(s.MXN!), [{ de: "b", a: "a", monto: 15000 }]);
});

test("redondeo: tres gastos de 100.00 entre tres con el centavo del pagador, y nada se pierde ni se crea", () => {
  const gastos = [0, 1, 2].map((pagador) => {
    const partes = repartir(10000, [1, 1, 1], pagador);
    return { pago: ["a", "b", "c"][pagador]!, monto: 10000, moneda: "MXN", partes: partes.map((monto, i) => ({ persona: ["a", "b", "c"][i]!, monto })) };
  });
  const s = saldos(gastos, []);
  // cada uno pagó 100.00 y le tocó 33.33 + 33.33 + 33.34: queda en cero
  assert.deepEqual(s.MXN, { a: 0, b: 0, c: 0 });
  assert.ok(cuadra(s));
});

test("turnos: tres personas se turnan un quehacer diario en orden, a, b, c, a, b, c", () => {
  const quehacer = q({ proxima: "2026-12-14" });
  const turnos = agenda([quehacer], ctx(), "2026-12-14", "2026-12-19");
  assert.deepEqual(turnos.map((t) => t.persona), ["a", "b", "c", "a", "b", "c"]);
  assert.deepEqual(turnos.map((t) => t.fecha), ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"]);
});

test("turnos: quien está ausente se salta ese día y vuelve cuando regresa", () => {
  const c = ctx({ ausencias: [{ persona: "b", desde: "2026-12-15", hasta: "2026-12-15" }] });
  // a el 14; el 15 b no está y toca c; el 16 regresa b, que no ha hecho ninguno
  assert.deepEqual(agenda([q()], c, "2026-12-14", "2026-12-16").map((t) => t.persona), ["a", "c", "b"]);
  assert.deepEqual(candidatos({ rotacion: ["a", "b", "c"], responsable_id: null }, c.personas, c.ausencias, "2026-12-15"), ["a", "c"]);
});

test("turnos: si la persona asignada no está, se pasa a la siguiente y se dice que fue un salto", () => {
  const fijo = q({ responsable_id: "b" });
  assert.deepEqual(quienToca(fijo, "2026-12-14", ctx()), { persona: "b", por: "asignado" });
  const fuera = ctx({ ausencias: [{ persona: "b", desde: "2026-12-10", hasta: "2026-12-20" }] });
  assert.deepEqual(quienToca(fijo, "2026-12-14", fuera), { persona: "a", por: "salto" });
  // y si todos están ausentes, no le toca a nadie
  const todos = ctx({ ausencias: ["a", "b", "c"].map((persona) => ({ persona, desde: "2026-12-01", hasta: "2026-12-31" })) });
  assert.deepEqual(quienToca(q(), "2026-12-14", todos), { persona: null, por: "nadie" });
});

test("turnos: quien ya no está en el área no entra a la rotación", () => {
  const sinC = ctx({ personas: gente("a", "b") });
  assert.deepEqual(agenda([q()], sinC, "2026-12-14", "2026-12-17").map((t) => t.persona), ["a", "b", "a", "b"]);
  // una asignación a quien ya no está se ignora
  assert.equal(quienToca(q({ responsable_id: "c", rotacion: [] }), "2026-12-14", sinC).persona, null);
});

test("turnos: quien más lleva hecho espera. a hizo 3 de los últimos 4 y b 1: le toca a b, luego c, que no ha hecho ninguno", () => {
  const hechos = [
    { quehacer: "q1", persona: "a", fecha: "2026-12-10" },
    { quehacer: "q1", persona: "a", fecha: "2026-12-11" },
    { quehacer: "q1", persona: "b", fecha: "2026-12-12" },
    { quehacer: "q1", persona: "a", fecha: "2026-12-13" },
  ];
  const c = ctx({ hechos });
  // c no ha hecho nada y va primero; el 15, b y c llevan uno, pero b lo hizo antes que c; el 16, c (b ya lleva 2) y a sigue esperando con 3
  assert.deepEqual(agenda([q()], c, "2026-12-14", "2026-12-16").map((t) => t.persona), ["c", "b", "c"]);
});

test("turnos: quien cubre el turno de otro suma uno y el siguiente es de quien menos hizo", () => {
  // b cubrió dos veces a c (a hizo uno, b dos): ahora el que menos hizo es c
  const hechos = [
    { quehacer: "q1", persona: "a", fecha: "2026-12-11" },
    { quehacer: "q1", persona: "b", fecha: "2026-12-12" },
    { quehacer: "q1", persona: "b", fecha: "2026-12-13" },
  ];
  const c = ctx({ hechos });
  assert.equal(quienToca(q({ proxima: "2026-12-14" }), "2026-12-14", c).persona, "c");
  // y los hechos de otro quehacer no cuentan
  assert.equal(quienToca(q({ id: "otro" }), "2026-12-14", c).persona, "a");
});

test("turnos: quien llega a mitad no arrastra lo anterior; entra primero y después se alternan", () => {
  // a y b hicieron cuatro turnos cada uno antes de que c entrara el 10 de diciembre
  const antes = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"].map((fecha, i) => ({ quehacer: "q1", persona: i % 2 ? "b" : "a", fecha }));
  const c = ctx({ personas: [{ id: "a", nombre: "A", nivel: "datos" }, { id: "b", nombre: "B", nivel: "datos" }, { id: "c", nombre: "C", nivel: "datos", desde: "2026-12-10" }], hechos: antes });
  const turnos = agenda([q()], c, "2026-12-14", "2026-12-18").map((t) => t.persona);
  // c abre; después se turnan por quien hizo antes: a hizo por última vez el 12-07 y b el 12-08, así que sigue a y luego b
  assert.deepEqual(turnos, ["c", "a", "b", "c", "a"]);
});

test("el estado de un quehacer: vencido, hoy, pronto, después, hecho, pausado y sin fecha", () => {
  const e = (extra: Partial<Quehacer>) => estadoDeQuehacer(q(extra), "2026-12-14");
  assert.deepEqual(e({ proxima: "2026-12-10" }), { estado: "vencido", dias: -4 });
  assert.deepEqual(e({ proxima: "2026-12-14" }), { estado: "hoy", dias: 0 });
  assert.deepEqual(e({ proxima: "2026-12-18" }), { estado: "pronto", dias: 4 });
  assert.deepEqual(e({ proxima: "2027-01-14" }), { estado: "despues", dias: 31 });
  assert.deepEqual(e({ cada_dias: null, hecho: true }), { estado: "hecho", dias: null });
  assert.deepEqual(e({ pausada: true }), { estado: "pausado", dias: null });
  assert.deepEqual(e({ proxima: null }), { estado: "sin_fecha", dias: null });
});

test("la agenda de la semana: un quehacer vencido sale hoy y uno que no se repite sale una sola vez", () => {
  const vencido = q({ id: "v", tarea: "Regar", cada_dias: 7, proxima: "2026-12-10" });
  const suelto = q({ id: "s", tarea: "Llamar al plomero", cada_dias: null, proxima: "2026-12-16", rotacion: ["b"] });
  const pausado = q({ id: "p", tarea: "Pausado", pausada: true });
  const hecho = q({ id: "h", tarea: "Hecho", cada_dias: null, hecho: true });
  const t = agenda([vencido, suelto, pausado, hecho], ctx(), "2026-12-14", "2026-12-20");
  assert.deepEqual(t.map((x) => [x.fecha, x.tarea, x.persona]), [["2026-12-14", "Regar", "a"], ["2026-12-16", "Llamar al plomero", "b"]]);
});

test("al hacer un quehacer: la próxima fecha es hecha + cada, y sigue quien menos hizo (el que lo hizo ya cuenta)", () => {
  const r = despuesDeHacer(q(), "2026-12-14", "a", ctx());
  assert.deepEqual(r, { proxima: "2026-12-15", hecho: false, siguiente: "b" });
  // una tarea sin cadencia queda hecha
  assert.deepEqual(despuesDeHacer(q({ cada_dias: null }), "2026-12-14", "a", ctx()), { proxima: null, hecho: true, siguiente: null });
  // un quehacer sin rotación conserva a su responsable
  assert.deepEqual(despuesDeHacer(q({ rotacion: [], responsable_id: "c" }), "2026-12-14", "a", ctx()), { proxima: "2026-12-15", hecho: false, siguiente: "c" });
});

test("vencimientos: lo vencido primero y en rojo, lo que vence pronto dentro de su aviso, lo hecho no cuenta", () => {
  const v = (id: string, fecha: string, extra: object = {}) => ({ id, concepto: id, fecha, tipo: null, costo: null, hecho: false, cada_meses: null, aviso_dias: null, ...extra });
  const r = clasificarVencimientos(
    [v("seguro", "2027-02-01", { aviso_dias: 90 }), v("boiler", "2026-12-19"), v("licuadora", "2026-12-14"), v("agua", "2026-12-01"), v("hecho", "2026-12-02", { hecho: true }), v("lejos", "2028-01-01")],
    "2026-12-14",
  );
  assert.deepEqual(r.map((x) => [x.id, x.dias, x.nivel]), [["agua", -13, "vencido"], ["licuadora", 0, "hoy"], ["boiler", 5, "pronto"], ["seguro", 49, "pronto"]]);
});

test("vencimientos que se repiten: la siguiente fecha de su cadencia que aún no pasó", () => {
  assert.equal(siguienteVencimiento("2026-01-31", 1, "2026-01-31"), "2026-02-28");
  // hecho a tiempo, cada 3 meses
  assert.equal(siguienteVencimiento("2026-12-20", 3, "2026-12-14"), "2027-03-20");
  // hecho con retraso: se sigue la cadencia, no la fecha de hoy
  assert.equal(siguienteVencimiento("2026-10-15", 3, "2026-12-14"), "2027-01-15");
  assert.equal(siguienteVencimiento("2026-10-15", 3, "2027-02-01"), "2027-04-15");
});

test("despensa: lo que está en su mínimo o por debajo falta; lo que caduca pronto o ya caducó se avisa", () => {
  const x = (id: string, cantidad: number | null, minimo: number | null, caduca: string | null = null) => ({ id, producto: id, cantidad, minimo, lugar: null, caduca });
  const items = [x("arroz", 2, 1), x("frijol", 1, 1), x("leche", 0, 2, "2026-12-16"), x("sal", 5, null), x("atun", null, 1), x("yogur", 3, 0, "2026-12-10")];
  assert.deepEqual(faltantes(items).map((i) => i.producto), ["atun", "leche", "frijol"]);
  assert.deepEqual(porCaducar(items, "2026-12-14").map((i) => [i.producto, i.dias, i.nivel]), [["yogur", -4, "caducado"]]);
  // lo agotado ya no caduca: se cuenta lo que hay
  assert.deepEqual(porCaducar([x("pan", 2, null, "2026-12-20"), x("queso", 1, null, "2027-03-01")], "2026-12-14").map((i) => i.producto), ["pan"]);
});

test("lo que se compra seguido: dos veces o más, sin lo que ya está pendiente", () => {
  const c = (cosa: string, comprado: boolean) => ({ cosa, comprado });
  assert.deepEqual(frecuentes([c("Leche", true), c("leche ", true), c("Pan", true), c("Huevo", true), c("huevo", true), c("Huevo", true), c("Café", true), c("Café", true), c("Café", false)]), ["Huevo", "Leche"]);
  assert.deepEqual(frecuentes([]), []);
});

test("lo que se compra seguido cuenta también lo ya vaciado de la lista", () => {
  const c = (cosa: string, comprado: boolean) => ({ cosa, comprado });
  // una compra viva y una archivada hacen dos; lo archivado sin comprar no cuenta
  assert.deepEqual(frecuentes([c("Pan", true), c("pan", true), c("Sal", true), c("Sal", false)]), ["Pan"]);
});

test("total estimado: suma lo que tiene precio y dice cuántos no", () => {
  assert.deepEqual(totalEstimado([{ precio: 4550 }, { precio: null }, { precio: 1000 }, { precio: null }]), { total: 5550, sin_precio: 2 });
  assert.deepEqual(totalEstimado([]), { total: 0, sin_precio: 0 });
});

test("el último precio es el de la compra más reciente", () => {
  const r = ultimosPrecios([
    { cosa: "Leche", precio: 2400, comprado_el: "2026-12-01" },
    { cosa: "leche ", precio: 2600, comprado_el: "2026-12-10" },
    { cosa: "Pan", precio: null, comprado_el: "2026-12-10" },
  ]);
  assert.deepEqual(r, [{ cosa: "leche", precio: 2600 }]);
});

test("a la despensa solo se suma una cantidad en piezas", () => {
  assert.deepEqual(["2", " 3 piezas", "1 pza", "4 unidades"].map(piezasDeCantidad), [2, 3, 1, 4]);
  assert.deepEqual(["2 litros", "1 kg", null, "0", "algo"].map(piezasDeCantidad), [null, null, null, null, null]);
});

test("un recibo se compara con el anterior: más, menos o igual; sin anterior no hay con qué", () => {
  assert.equal(diferenciaConElAnterior(48000, 36000), 12000);
  assert.equal(diferenciaConElAnterior(30000, 36000), -6000);
  assert.equal(diferenciaConElAnterior(36000, 36000), 0);
  assert.equal(diferenciaConElAnterior(36000, null), null);
});

test("el siguiente pago mensual: la próxima fecha de su cadencia que aún no pasó, sin saltarse el día del mes", () => {
  assert.equal(siguienteVencimiento("2026-12-15", 1, "2026-12-15"), "2027-01-15");
  assert.equal(siguienteVencimiento("2026-10-31", 1, "2026-10-31"), "2026-11-30");
  // se pagó tarde: salta a la fecha que sigue después de hoy
  assert.equal(siguienteVencimiento("2026-09-10", 2, "2026-12-20"), "2027-01-10");
});

test("una garantía vence a los meses de la compra, sin salirse del mes", () => {
  assert.equal(vencimientoDeGarantia("2026-12-20", 12), "2027-12-20");
  assert.equal(vencimientoDeGarantia("2026-08-31", 6), "2027-02-28");
  assert.equal(vencimientoDeGarantia("2024-02-29", 12), "2025-02-28");
});

test("urgencia de un quehacer: días desde la última vez entre su periodo", () => {
  const q = { cada_dias: 7, ultima_vez: "2026-12-13", proxima: "2026-12-20", pausada: false };
  assert.deepEqual(urgenciaDeQuehacer(q, "2026-12-22"), { dias_desde: 9, urgencia: 1.29 });
  assert.deepEqual(urgenciaDeQuehacer({ ...q, ultima_vez: "2026-12-22" }, "2026-12-22"), { dias_desde: 0, urgencia: 0 });
  // semanal con 3 días de atraso antes que mensual con 3 días de atraso
  const semanal = urgenciaDeQuehacer({ ...q, ultima_vez: "2026-12-12" }, "2026-12-22")!;
  const mensual = urgenciaDeQuehacer({ cada_dias: 30, ultima_vez: "2026-11-25", proxima: "2026-12-25", pausada: false }, "2026-12-22")!;
  assert.ok(semanal.urgencia > mensual.urgencia);
});

test("urgencia sin última vez usa la fecha en que toca y no inventa días", () => {
  const q = { cada_dias: 10, ultima_vez: null, pausada: false };
  assert.deepEqual(urgenciaDeQuehacer({ ...q, proxima: "2026-12-22" }, "2026-12-22"), { dias_desde: null, urgencia: 1 });
  assert.deepEqual(urgenciaDeQuehacer({ ...q, proxima: "2026-12-27" }, "2026-12-22"), { dias_desde: null, urgencia: 0.5 });
  assert.equal(urgenciaDeQuehacer({ ...q, proxima: null }, "2026-12-22"), null);
});

test("urgencia no aplica a lo pausado ni a lo que se hace cuando haga falta", () => {
  assert.equal(urgenciaDeQuehacer({ cada_dias: 7, ultima_vez: "2026-12-13", proxima: "2026-12-20", pausada: true }, "2026-12-22"), null);
  assert.equal(urgenciaDeQuehacer({ cada_dias: null, ultima_vez: "2026-12-13", proxima: null, pausada: false }, "2026-12-22"), null);
});
