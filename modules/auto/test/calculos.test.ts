import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Auto,
  type Carga,
  type Gasto,
  type Servicio,
  type Tramite,
  alcanceDeCarga,
  costoDeCarga,
  costoDelPeriodo,
  diasParaVencer,
  intervalosDeCombustible,
  intervalosElectricos,
  kmDelPeriodo,
  kwhDeCarga,
  lecturasDeKm,
  lecturasQueBajan,
  loQueSigue,
  mesDeAuto,
  pagadoAnterior,
  rinde,
  rindeDeCarga,
  ritmoDeKm,
  siguienteServicio,
  sumarMeses,
} from "../src/calculos.ts";

// Cifras redondas e inventadas, en centavos. Los tres ejemplos del diseño: una carga de gasolina (25 L por $600, 400 km, 16 km/L y
// $1.50 el km), una carga en casa (10 kWh a $3.00, alcanza para 50 km a $0.60) y el mes de un enchufable (1,000 km, $1,200 en total,
// 400 km con gasolina y 600 con batería, $1.08 de energía por km).

const auto = (extra: Partial<Auto> = {}): Auto => ({ id: "a1", nombre: "Norvia", motor: "Gasolina", tanque_l: 50, bateria_kwh: null, consumo_ref: null, tarifa_luz: null, moneda: "MXN", ...extra });
let n = 0;
const carga = (extra: Partial<Carga>): Carga => ({ id: `c${++n}`, auto: "a1", fecha: "2026-12-01", energia: "Gasolina", cantidad: null, costo: null, km: null, lleno: false, bateria_ini: null, bateria_fin: null, falto: false, km_bateria: null, moneda: "MXN", ...extra });
const gasto = (extra: Partial<Gasto>): Gasto => ({ id: `g${++n}`, auto: "a1", fecha: "2026-12-01", que: "Lavado", costo: 12000, km: null, moneda: "MXN", ...extra });

test("fechas: sumarMeses cae en el último día si el día no existe", () => {
  assert.equal(sumarMeses("2026-01-31", 1), "2026-02-28");
  assert.equal(sumarMeses("2028-01-31", 1), "2028-02-29");
  assert.equal(sumarMeses("2026-11-15", 3), "2027-02-15");
  assert.equal(sumarMeses("2026-12-31", 12), "2027-12-31");
});

test("combustible: el ejemplo del diseño, 25 L por $600 en 400 km rinden 16 km/L a $1.50 el km", () => {
  const cargas = [
    carga({ fecha: "2026-12-13", cantidad: 30, costo: 72000, km: 31250, lleno: true }),
    carga({ fecha: "2026-12-15", cantidad: 25, costo: 60000, km: 31650, lleno: true }),
  ];
  const r = intervalosDeCombustible(cargas, auto());
  assert.deepEqual(r.intervalos.map((i) => [i.km, i.litros, i.costo, i.km_por_l, i.centavos_por_km]), [[400, 25, 60000, 16, 150]]);
  assert.deepEqual(r.ignorados, []);
  const d = rindeDeCarga(auto(), cargas, cargas[1]!.id);
  assert.equal(d.combustible?.km_por_l, 16);
});

test("combustible: cuentan las cargas parciales de en medio y no importa el orden en que se anotaron", () => {
  const cargas = [
    carga({ fecha: "2026-12-10", cantidad: 10, costo: 24000, lleno: false }),
    carga({ fecha: "2026-12-20", cantidad: 15, costo: 36000, km: 31650, lleno: true }),
    carga({ fecha: "2026-12-01", cantidad: 40, costo: 96000, km: 31250, lleno: true }),
  ];
  const [i] = intervalosDeCombustible(cargas, auto()).intervalos;
  assert.deepEqual([i!.km, i!.litros, i!.costo, i!.km_por_l, i!.centavos_por_km], [400, 25, 60000, 16, 150]);
});

test("combustible: «me faltó anotar» rompe el intervalo, pero la carga que lo dice sirve de nuevo punto de partida", () => {
  const cargas = [
    carga({ fecha: "2026-12-01", cantidad: 40, costo: 96000, km: 1000, lleno: true }),
    carga({ fecha: "2026-12-10", cantidad: 20, costo: 48000, km: 1300, lleno: true, falto: true }),
    carga({ fecha: "2026-12-20", cantidad: 20, costo: 48000, km: 1600, lleno: true }),
  ];
  const r = intervalosDeCombustible(cargas, auto());
  assert.equal(r.intervalos.length, 1);
  assert.equal(r.intervalos[0]!.km, 300);
  assert.deepEqual(r.ignorados.map((i) => i.porque), ["falta una carga que no se anotó"]);
  // una parcial con «me faltó» en medio también lo rompe
  const medio = [cargas[0]!, carga({ fecha: "2026-12-05", cantidad: 5, costo: 12000, falto: true }), cargas[2]!];
  assert.equal(intervalosDeCombustible(medio, auto()).intervalos.length, 0);
});

test("combustible: un tanque lleno sin kilómetros corta la cuenta", () => {
  const cargas = [
    carga({ fecha: "2026-12-01", cantidad: 40, km: 1000, lleno: true }),
    carga({ fecha: "2026-12-10", cantidad: 20, lleno: true }),
    carga({ fecha: "2026-12-20", cantidad: 20, km: 1600, lleno: true }),
  ];
  assert.deepEqual(intervalosDeCombustible(cargas, auto()).intervalos, []);
});

test("combustible: un kilometraje que baja o se repite se ignora, se avisa y no se inventa nada", () => {
  const baja = [
    carga({ fecha: "2026-12-01", cantidad: 40, km: 1000, lleno: true }),
    carga({ fecha: "2026-12-10", cantidad: 20, km: 900, lleno: true }),
    carga({ fecha: "2026-12-20", cantidad: 20, km: 1300, lleno: true }),
  ];
  const r = intervalosDeCombustible(baja, auto());
  assert.deepEqual(r.intervalos, []);
  assert.deepEqual(r.anomalias.map((a) => [a.tipo, a.km, a.antes]), [["baja", 900, 1000]]);
  const repite = [baja[0]!, carga({ fecha: "2026-12-10", cantidad: 20, km: 1000, lleno: true })];
  const r2 = intervalosDeCombustible(repite, auto());
  assert.deepEqual([r2.intervalos.length, r2.anomalias[0]!.tipo], [0, "repite"]);
  // una parcial con kilometraje raro en medio invalida ese intervalo
  const parcial = [baja[0]!, carga({ fecha: "2026-12-05", cantidad: 5, km: 800 }), carga({ fecha: "2026-12-20", cantidad: 20, km: 1300, lleno: true })];
  const r3 = intervalosDeCombustible(parcial, auto());
  assert.deepEqual([r3.intervalos.length, r3.ignorados[0]!.porque], [0, "el kilometraje baja o se repite"]);
});

test("combustible: sin litros o sin costo no se inventa; sin costo hay rendimiento pero no costo por km", () => {
  const sinLitros = [carga({ fecha: "2026-12-01", cantidad: 40, km: 1000, lleno: true }), carga({ fecha: "2026-12-10", km: 1400, lleno: true })];
  const a = intervalosDeCombustible(sinLitros, auto());
  assert.deepEqual([a.intervalos.length, a.ignorados.length], [0, 1]);
  const sinCosto = [carga({ fecha: "2026-12-01", cantidad: 40, km: 1000, lleno: true }), carga({ fecha: "2026-12-10", cantidad: 20, km: 1400, lleno: true })];
  const [i] = intervalosDeCombustible(sinCosto, auto()).intervalos;
  assert.deepEqual([i!.km_por_l, i!.costo, i!.centavos_por_km], [20, null, null]);
});

test("eléctrico: kWh cada 100 km entre dos cargas con kilómetros que terminan llenas", () => {
  const e = auto({ motor: "Eléctrico", bateria_kwh: 60 });
  const cargas = [
    carga({ fecha: "2026-12-01", energia: "Carga pública", cantidad: 30, costo: 27000, km: 1000, bateria_fin: 95 }),
    carga({ fecha: "2026-12-10", energia: "Carga pública", cantidad: 30, costo: 27000, km: 1150, bateria_fin: 95 }),
  ];
  const [i] = intervalosElectricos(cargas, e).intervalos;
  assert.deepEqual([i!.km, i!.kwh_gastados, i!.kwh_100km, i!.corregido, i!.centavos_por_km], [150, 30, 20, true, 180]);
});

test("eléctrico: con % y capacidad corrige por el cambio de nivel de la batería", () => {
  const e = auto({ motor: "Eléctrico", bateria_kwh: 60 });
  // la segunda carga termina en 70 %, 25 puntos menos que la primera: esos 15 kWh no se gastaron
  const cargas = [
    carga({ fecha: "2026-12-01", energia: "Carga pública", cantidad: 30, km: 1000, bateria_fin: 95 }),
    carga({ fecha: "2026-12-10", energia: "Carga pública", cantidad: 30, km: 1200, bateria_fin: 70 }),
  ];
  const [i] = intervalosElectricos(cargas, e).intervalos;
  assert.deepEqual([i!.kwh_cargados, i!.kwh_gastados, i!.kwh_100km], [30, 45, 22.5]);
  // y a la inversa, si termina más arriba
  cargas[1]!.bateria_fin = 100;
  cargas[0]!.bateria_fin = 50;
  const nada = intervalosElectricos(cargas, e);
  assert.deepEqual([nada.intervalos.length, nada.ignorados[0]!.porque], [0, "las cuentas no salen: revisa los niveles de batería"]);
});

test("eléctrico: sin % solo vale entre cargas que terminan en 95 % o más; si no, null con su porqué", () => {
  const e = auto({ motor: "Eléctrico" });
  const lleno = (f: string, km: number, fin: number | null) => carga({ fecha: f, energia: "Carga en casa", cantidad: 20, km, bateria_fin: fin });
  assert.equal(intervalosElectricos([lleno("2026-12-01", 1000, 95), lleno("2026-12-10", 1100, 100)], e).intervalos[0]!.kwh_100km, 20);
  const r = intervalosElectricos([lleno("2026-12-01", 1000, 95), lleno("2026-12-10", 1100, 80)], e);
  assert.deepEqual([r.intervalos.length, r.ignorados[0]!.porque], [0, "sin el nivel de la batería, solo se calcula entre cargas que terminan en 95 % o más"]);
  assert.equal(intervalosElectricos([lleno("2026-12-01", 1000, null), lleno("2026-12-10", 1100, null)], e).intervalos.length, 0);
});

test("eléctrico: sin kWh en casa pero con % y capacidad, los kWh salen de la diferencia y se marcan estimados; el costo, de la tarifa", () => {
  const e = auto({ motor: "Eléctrico", bateria_kwh: 60, tarifa_luz: 300 });
  const c = carga({ energia: "Carga en casa", bateria_ini: 15, bateria_fin: 95 });
  assert.deepEqual(kwhDeCarga(c, e), { valor: 48, estimado: true });
  assert.deepEqual(costoDeCarga(c, e), { centavos: 14400, estimado: true });
  assert.deepEqual(costoDeCarga({ ...c, costo: 15000 }, e), { centavos: 15000, estimado: false });
  // en una carga pública no se estima nada
  assert.deepEqual(kwhDeCarga({ ...c, energia: "Carga pública" }, e), { valor: null, estimado: false });
  const cargas = [
    carga({ fecha: "2026-12-01", energia: "Carga en casa", cantidad: 10, km: 1000, bateria_fin: 95 }),
    carga({ fecha: "2026-12-10", energia: "Carga en casa", bateria_ini: 35, bateria_fin: 95, km: 1180 }),
  ];
  const [i] = intervalosElectricos(cargas, e).intervalos;
  assert.deepEqual([i!.kwh_gastados, i!.estimado, i!.costo_estimado, i!.kwh_100km], [36, true, true, 20]);
});

test("eléctrico: las cargas de en medio suman y un kilometraje raro o un «faltó» lo invalidan", () => {
  const e = auto({ motor: "Eléctrico", bateria_kwh: 60 });
  const c = (f: string, kwh: number, extra: Partial<Carga> = {}) => carga({ fecha: f, energia: "Carga en casa", cantidad: kwh, bateria_fin: 95, ...extra });
  const base = [c("2026-12-01", 30, { km: 1000 }), c("2026-12-05", 10), c("2026-12-10", 20, { km: 1150 })];
  assert.equal(intervalosElectricos(base, e).intervalos[0]!.kwh_gastados, 30);
  assert.equal(intervalosElectricos([base[0]!, c("2026-12-05", 10, { falto: true }), base[2]!], e).intervalos.length, 0);
  assert.equal(intervalosElectricos([base[0]!, c("2026-12-10", 20, { km: 1000 })], e).anomalias.length, 1);
});

test("el ejemplo de la carga en casa: 10 kWh a $3.00 cuestan $30 y alcanzan para 50 km a $0.60 el km", () => {
  const e = auto({ motor: "Híbrido enchufable", bateria_kwh: 20, consumo_ref: 20, tarifa_luz: 300 });
  const c = carga({ energia: "Carga en casa", cantidad: 10, bateria_ini: 15, bateria_fin: 95 });
  assert.equal(costoDeCarga(c, e).centavos, 3000);
  assert.deepEqual(alcanceDeCarga(c, e), { km: 50, centavos_por_km: 60 });
  assert.equal(alcanceDeCarga(c, { ...e, consumo_ref: null }), null);
  assert.equal(alcanceDeCarga(carga({ energia: "Gasolina", cantidad: 10 }), e), null);
});

// El mes del diseño: 31,000 km el 30 de noviembre y 32,000 el 31 de diciembre.
const enchufable = auto({ id: "a1", nombre: "Monteal", motor: "Híbrido enchufable", bateria_kwh: 20, consumo_ref: 20, tarifa_luz: 300 });
const delMes = (): { cargas: Carga[]; gastos: Gasto[] } => ({
  cargas: [
    carga({ fecha: "2026-11-28", cantidad: 30, costo: 72000, km: 31000, lleno: true }),
    carga({ fecha: "2026-12-05", energia: "Carga en casa", cantidad: 50, km: 31250, km_bateria: 250 }),
    carga({ fecha: "2026-12-12", energia: "Carga en casa", cantidad: 50, km: 31600, km_bateria: 250 }),
    carga({ fecha: "2026-12-18", energia: "Carga pública", cantidad: 20, costo: 18000, km: 31800, km_bateria: 100 }),
    carga({ fecha: "2026-12-31", cantidad: 25, costo: 60000, km: 32000, lleno: true }),
  ],
  gastos: [gasto({ fecha: "2026-11-30", km: 31000, costo: 5000 }), gasto({ fecha: "2026-12-15", km: 31700 })],
});

test("el mes de un enchufable: 1,000 km, $1,200, 400 con gasolina a 16 km/L y 600 con batería a 20 kWh/100 km", () => {
  const { cargas, gastos } = delMes();
  const m = mesDeAuto(enchufable, cargas, gastos, [], "2026-12");
  assert.deepEqual([m.km.km, m.km.parcial, m.km.desde, m.km.hasta], [1000, false, "2026-12-01", "2026-12-31"]);
  // gasolina $600, casa $300 (estimado con la tarifa), pública $180 y lavado $120 (el de noviembre no cuenta)
  assert.deepEqual(m.costo.por_concepto, [{ concepto: "Gasolina", total: 60000 }, { concepto: "Carga en casa", total: 30000 }, { concepto: "Carga pública", total: 18000 }, { concepto: "Lavado", total: 12000 }]);
  assert.deepEqual([m.costo.total, m.costo.energia, m.costo.estimado], [120000, 108000, true]);
  assert.deepEqual([m.por_km, m.energia_por_km], [120, 108]);
  assert.deepEqual(m.rinde.gasolina, { km: 400, litros: 25, km_por_l: 16, centavos_por_km: 150, intervalos: 1 });
  assert.deepEqual(m.rinde.bateria, { km: 600, kwh: 120, kwh_100km: 20, centavos_por_km: 80, estimado: false, intervalos: 3 });
  assert.deepEqual(m.rinde.reparto, { km_gasolina: 400, km_bateria: 600, estimado: false });
  assert.equal(m.rinde.porque, null);
});

test("enchufable: sin los km con batería anotados se estiman con el gasto de referencia, sin pasar de los km del intervalo", () => {
  const e = { ...enchufable };
  const cargas = [
    carga({ fecha: "2026-12-01", energia: "Carga en casa", cantidad: 5, km: 1000 }),
    carga({ fecha: "2026-12-05", energia: "Carga en casa", cantidad: 10, km: 1030 }),
    carga({ fecha: "2026-12-10", energia: "Carga en casa", cantidad: 10, km: 1200 }),
  ];
  const r = rinde(e, cargas, "2026-12-02", "2026-12-31");
  // 10 kWh a 20 por 100 son 50 km, pero entre las dos primeras solo se hicieron 30; la segunda sí son 50
  assert.deepEqual(r.bateria && [r.bateria.km, r.bateria.kwh, r.bateria.kwh_100km, r.bateria.estimado], [80, 20, 25, true]);
  // sin gasto de referencia ni dato, no hay nada que decir de la batería
  assert.equal(rinde({ ...e, consumo_ref: null }, cargas).bateria, null);
});

test("enchufable: una carga eléctrica sin km de batería deja sin rendimiento al tanque que la contiene", () => {
  const cargas = [
    carga({ fecha: "2026-12-01", cantidad: 30, km: 1000, lleno: true }),
    carga({ fecha: "2026-12-05", energia: "Carga en casa", cantidad: 10, km: 1100 }),
    carga({ fecha: "2026-12-20", cantidad: 20, costo: 48000, km: 1500, lleno: true }),
  ];
  const r = rinde({ ...enchufable, consumo_ref: null }, cargas);
  assert.equal(r.gasolina, null);
  assert.equal(r.ignorados.length, 1);
  assert.equal(r.reparto, null);
  assert.ok(r.porque);
});

test("híbrido normal: rinde como gasolina", () => {
  const h = auto({ motor: "Híbrido" });
  const r = rinde(h, [carga({ cantidad: 30, km: 1000, lleno: true, fecha: "2026-12-01" }), carga({ cantidad: 20, costo: 48000, km: 1800, lleno: true, fecha: "2026-12-20" })]);
  assert.deepEqual([r.gasolina?.km_por_l, r.gasolina?.centavos_por_km, r.bateria, r.reparto], [40, 60, null, null]);
});

test("el rendimiento de un mes solo cuenta los intervalos que terminan en él", () => {
  const cargas = [
    carga({ fecha: "2026-10-20", cantidad: 40, km: 1000, lleno: true }),
    carga({ fecha: "2026-11-10", cantidad: 20, km: 1300, lleno: true }),
    carga({ fecha: "2026-12-10", cantidad: 25, km: 1700, lleno: true }),
  ];
  assert.equal(rinde(auto(), cargas, "2026-12-01", "2026-12-31").gasolina?.km_por_l, 16);
  assert.equal(rinde(auto(), cargas, "2026-11-01", "2026-11-30").gasolina?.km_por_l, 15);
  const nada = rinde(auto(), cargas, "2026-09-01", "2026-09-30");
  assert.deepEqual([nada.gasolina, nada.porque], [null, "hacen falta dos tanques llenos con kilómetros"]);
});

test("km del mes: interpolación lineal entre lecturas de cualquier colección, y nunca más allá de la última", () => {
  const lecturas = lecturasDeKm("a1", [carga({ fecha: "2026-11-20", km: 1000 })], [gasto({ fecha: "2026-12-10", km: 1300 })], [{ id: "s", auto: "a1", que: "Aceite", cada_km: 5000, cada_meses: null, ultimo_fecha: "2026-12-20", ultimo_km: 1600, activo: true }]);
  assert.equal(lecturas.length, 3);
  // el fin de noviembre cae a 10 de 20 días: 1,150; el de diciembre llega hasta la última lectura (el día 20)
  const dic = kmDelPeriodo(lecturas, "2026-12-01", "2026-12-31");
  assert.deepEqual(dic, { km: 450, desde: "2026-12-01", hasta: "2026-12-20", parcial: true, porque: null });
  // noviembre empieza antes de la primera lectura: cuenta desde ahí
  const nov = kmDelPeriodo(lecturas, "2026-11-01", "2026-11-30");
  assert.deepEqual([nov.km, nov.desde, nov.hasta, nov.parcial], [150, "2026-11-21", "2026-11-30", true]);
  // completo
  assert.equal(kmDelPeriodo(lecturas, "2026-11-21", "2026-12-20").parcial, false);
  assert.equal(kmDelPeriodo(lecturas, "2026-11-21", "2026-12-20").km, 600);
  // con una sola lectura, o fuera de las lecturas: null y su porqué
  assert.deepEqual(kmDelPeriodo(lecturas.slice(0, 1), "2026-12-01", "2026-12-31").km, null);
  assert.match(kmDelPeriodo(lecturas, "2027-01-01", "2027-01-31").porque!, /última lectura es del 2026-12-20/);
  assert.match(kmDelPeriodo(lecturas, "2026-01-01", "2026-01-31").porque!, /todavía no hay lecturas/);
});

test("las lecturas que bajan se descartan para las cuentas y se listan para validar", () => {
  const cargas = [carga({ fecha: "2026-12-01", km: 1000 }), carga({ fecha: "2026-12-05", km: 900 }), carga({ fecha: "2026-12-10", km: 1100 })];
  assert.deepEqual(lecturasDeKm("a1", cargas, [], []).map((l) => l.km), [1000, 1100]);
  assert.deepEqual(lecturasQueBajan("a1", cargas, [], []), [{ fecha: "2026-12-05", km: 900, antes: 1000 }]);
  // dos lecturas el mismo día: la mayor
  assert.deepEqual(lecturasDeKm("a1", [carga({ fecha: "2026-12-01", km: 1000 }), carga({ fecha: "2026-12-01", km: 1010 })], [], []), [{ fecha: "2026-12-01", km: 1010 }]);
});

test("costo del mes: por concepto y por km, solo energía aparte, sin mezclar monedas", () => {
  const cargas = [carga({ fecha: "2026-12-02", cantidad: 25, costo: 60000 }), carga({ fecha: "2026-12-03", cantidad: 10, costo: 1000, moneda: "USD" }), carga({ fecha: "2027-01-02", cantidad: 25, costo: 60000 }), carga({ fecha: "2026-12-04", cantidad: 5 })];
  const gastos = [gasto({ fecha: "2026-12-05", que: "Casetas", costo: 25000 }), gasto({ fecha: "2026-12-06", que: "Casetas", costo: 5000 }), gasto({ fecha: "2026-12-07", que: "Lavado", costo: 100, moneda: "USD" })];
  const c = costoDelPeriodo(auto(), cargas, gastos, "2026-12-01", "2026-12-31");
  assert.deepEqual(c, { total: 90000, energia: 60000, por_concepto: [{ concepto: "Gasolina", total: 60000 }, { concepto: "Casetas", total: 30000 }], estimado: false, sin_costo: 1 });
});

test("servicios: por kilómetros o por fecha, lo que ocurra primero, con la fecha por ritmo dicha como estimada", () => {
  const hoy = "2026-12-22";
  // 3,000 km en los últimos 90 días: 100 km cada 3 días
  const lecturas = [{ fecha: "2026-09-23", km: 29000 }, { fecha: "2026-12-22", km: 32000 }];
  assert.equal(Math.round(ritmoDeKm(lecturas, hoy)! * 10) / 10, 33.3);
  const s = (extra: Partial<Servicio>): Servicio => ({ id: "s1", auto: "a1", que: "Rotar llantas", cada_km: 5000, cada_meses: null, ultimo_fecha: "2026-06-01", ultimo_km: 28000, activo: true, ...extra });
  // le faltan 1,000 km: a 33.3 km por día, 30 días
  const porKm = siguienteServicio(s({}), lecturas, hoy).siguiente!;
  assert.deepEqual([porKm.por, porKm.en_km, porKm.faltan_km, porKm.fecha, porKm.dias, porKm.estimada, porKm.vencido], ["km", 33000, 1000, "2027-01-21", 30, true, false]);
  // cada 12 meses desde el 10 de febrero: en 50 días, aunque los km queden más lejos
  const porFecha = siguienteServicio(s({ cada_km: 50000, cada_meses: 12, ultimo_fecha: "2026-02-10" }), lecturas, hoy).siguiente!;
  assert.deepEqual([porFecha.por, porFecha.fecha, porFecha.dias, porFecha.estimada], ["fecha", "2027-02-10", 50, false]);
  // con las dos, gana lo primero: aquí los km (en 30 días) contra seis meses
  assert.equal(siguienteServicio(s({ cada_meses: 6, ultimo_fecha: "2026-12-01" }), lecturas, hoy).siguiente!.por, "km");
  assert.equal(siguienteServicio(s({ cada_meses: 1, ultimo_fecha: "2026-12-01" }), lecturas, hoy).siguiente!.por, "fecha");
  // ya pasado de km: vencido y hoy
  const pasado = siguienteServicio(s({ ultimo_km: 20000 }), lecturas, hoy).siguiente!;
  assert.deepEqual([pasado.vencido, pasado.faltan_km, pasado.fecha, pasado.estimada], [true, -7000, hoy, false]);
  // sin ritmo no hay fecha, pero sí cuántos km faltan
  const sinRitmo = siguienteServicio(s({}), [{ fecha: "2026-12-22", km: 32000 }], hoy).siguiente!;
  assert.deepEqual([sinRitmo.faltan_km, sinRitmo.fecha, sinRitmo.dias], [1000, null, null]);
  // lo que no se sabe es null con porqué
  assert.match(siguienteServicio(s({ ultimo_fecha: null, ultimo_km: null }), lecturas, hoy).porque!, /última vez/);
  assert.match(siguienteServicio(s({ cada_km: null }), lecturas, hoy).porque!, /no dice cada cuántos/);
  assert.match(siguienteServicio(s({ activo: false }), lecturas, hoy).porque!, /apagado/);
  assert.match(siguienteServicio(s({}), [], hoy).porque!, /lecturas/);
});

test("trámites: días para vencer, sin calendarios oficiales; lo siguiente en orden con servicios", () => {
  const hoy = "2026-12-22";
  const t = (extra: Partial<Tramite>): Tramite => ({ id: `t${++n}`, auto: "a1", tipo: "Seguro", nombre: null, vence: "2027-01-15", costo: null, quien: null, estado: "Pendiente", cumplido_el: null, ...extra });
  assert.equal(diasParaVencer(t({}), hoy), 24);
  assert.equal(diasParaVencer(t({ vence: "2026-12-31" }), hoy), 9);
  assert.equal(diasParaVencer(t({ vence: "2027-03-31" }), hoy), 99);
  assert.equal(diasParaVencer(t({ vence: null }), hoy), null);
  const pagado = t({ tipo: "Tenencia", estado: "Pagado", cumplido_el: "2026-03-20", costo: 200000, vence: "2026-03-31" });
  const vieja = t({ tipo: "Tenencia", estado: "Pagado", cumplido_el: "2025-03-20", vence: "2025-03-31" });
  const proxima = t({ tipo: "Tenencia", vence: "2027-03-31" });
  assert.equal(pagadoAnterior(proxima, [vieja, pagado, proxima])?.id, pagado.id);
  assert.equal(pagadoAnterior(t({ tipo: "Seguro" }), [pagado]), null);
  const servicios: Servicio[] = [
    { id: "s1", auto: "a1", que: "Líquido de frenos", cada_km: null, cada_meses: 12, ultimo_fecha: "2026-02-10", ultimo_km: null, activo: true },
    { id: "s2", auto: "a1", que: "Aceite", cada_km: 5000, cada_meses: null, ultimo_fecha: "2026-06-01", ultimo_km: 28000, activo: true },
  ];
  const lecturas = [{ fecha: "2026-09-23", km: 29000 }, { fecha: "2026-12-22", km: 32000 }];
  const lista = loQueSigue(servicios, [t({ nombre: null, vence: "2026-12-31", tipo: "Verificación" }), t({}), proxima, pagado, t({ estado: "No le toca", vence: "2032-12-31", tipo: "Verificación" })], () => lecturas, hoy);
  assert.deepEqual(lista.map((x) => [x.texto, x.dias]), [["Verificación", 9], ["Seguro", 24], ["Aceite", 30], ["Líquido de frenos", 50], ["Tenencia", 99]]);
  assert.equal(lista[2]!.estimada, true);
});

test("el ritmo de km necesita lecturas que cubran al menos una semana, y nunca mira lo que viene", () => {
  assert.equal(ritmoDeKm([{ fecha: "2026-12-01", km: 1000 }], "2026-12-22"), null);
  assert.equal(ritmoDeKm([{ fecha: "2026-12-20", km: 1000 }, { fecha: "2026-12-22", km: 1100 }], "2026-12-22"), null);
  assert.equal(ritmoDeKm([{ fecha: "2026-12-01", km: 1000 }, { fecha: "2026-12-01", km: 1000 }], "2026-12-22"), null);
  // lecturas de hace más de 90 días: cuenta desde el día 90 hacia atrás de la última
  assert.equal(ritmoDeKm([{ fecha: "2026-01-01", km: 0 }, { fecha: "2026-09-23", km: 9000 }, { fecha: "2026-12-22", km: 12000 }], "2026-12-22"), 3000 / 90);
  // con hoy antes de la última lectura, no se mira lo posterior
  assert.equal(ritmoDeKm([{ fecha: "2026-11-01", km: 1000 }, { fecha: "2026-12-01", km: 1300 }, { fecha: "2027-01-01", km: 9000 }], "2026-12-01"), 10);
});

test("lo que dice una carga eléctrica al anotarla y lo que no cuenta en un auto que no es de su motor", () => {
  const e = auto({ motor: "Eléctrico", bateria_kwh: 60 });
  const cargas = [
    carga({ fecha: "2026-12-01", energia: "Carga pública", cantidad: 30, costo: 27000, km: 1000, bateria_fin: 95 }),
    carga({ fecha: "2026-12-10", energia: "Carga pública", cantidad: 30, costo: 27000, km: 1150, bateria_fin: 95 }),
    carga({ fecha: "2026-12-12", energia: "Carga pública", cantidad: 10, costo: 9000 }),
  ];
  const r = rindeDeCarga(e, cargas, cargas[1]!.id);
  assert.deepEqual([r.combustible, r.electrico?.kwh_100km, r.ignorado], [null, 20, null]);
  // la carga de en medio sin kilómetros no cierra nada
  assert.deepEqual(rindeDeCarga(e, cargas, cargas[2]!.id), { combustible: null, electrico: null, ignorado: null });
  // un eléctrico no usa el rendimiento de combustible aunque tenga cargas de gasolina anotadas
  const mixto = [carga({ cantidad: 30, km: 1000, lleno: true, fecha: "2026-12-01" }), carga({ cantidad: 20, km: 1400, lleno: true, fecha: "2026-12-20" })];
  assert.deepEqual([rinde(e, mixto).gasolina, rinde(e, mixto).bateria], [null, null]);
  // y un auto de gasolina no lee cargas eléctricas
  assert.equal(rinde(auto(), cargas).bateria, null);
});

test("dos cargas del mismo día: se ordenan por kilómetros y una lectura repetida no estorba los km del mes", () => {
  const cargas = [carga({ fecha: "2026-12-05", cantidad: 10, km: 1100 }), carga({ fecha: "2026-12-05", cantidad: 10, km: 1050 }), carga({ fecha: "2026-12-20", cantidad: 10, km: 1500 })];
  const km = kmDelPeriodo(lecturasDeKm("a1", cargas, [], []), "2026-12-01", "2026-12-31");
  assert.deepEqual([km.km, km.hasta, km.parcial], [400, "2026-12-20", true]);
  // costo sin tarifa ni costo: no se inventa
  assert.deepEqual(costoDeCarga(carga({ energia: "Carga en casa", cantidad: 10 }), auto({ motor: "Eléctrico" })), { centavos: null, estimado: false });
});

test("enchufable: lo que dice una carga de gasolina cuando el tanque no cuenta por los km con batería, no por el tanque", () => {
  const e = { ...enchufable, consumo_ref: null };
  const cargas = [
    carga({ fecha: "2026-12-01", cantidad: 30, km: 1000, lleno: true }),
    carga({ fecha: "2026-12-05", energia: "Carga en casa", cantidad: 10, km: 1100 }),
    carga({ fecha: "2026-12-20", cantidad: 20, costo: 48000, km: 1500, lleno: true }),
  ];
  const r = rindeDeCarga(e, cargas, cargas[2]!.id);
  assert.deepEqual([r.combustible, r.ignorado?.porque], [null, "una carga eléctrica no dice cuántos km se hicieron con batería"]);
});

test("la portada del diseño: Norvia 750 km a $2.00 y 15 km/L, Monteal 1,000 km a $1.20 y Lumea 1,000 km a $0.70 y 15 kWh/100 km; $3,400 en 2,750 km", () => {
  const norvia = auto({ id: "n", nombre: "Norvia" });
  const lumea = auto({ id: "l", nombre: "Lumea", motor: "Eléctrico" });
  const nCargas = [carga({ auto: "n", fecha: "2026-11-30", cantidad: 30, costo: 90000, km: 30000, lleno: true }), carga({ auto: "n", fecha: "2026-12-31", cantidad: 50, costo: 150000, km: 30750, lleno: true })];
  const lCargas = [
    carga({ auto: "l", fecha: "2026-11-30", energia: "Carga pública", cantidad: 30, costo: 20000, km: 5000, bateria_fin: 95 }),
    carga({ auto: "l", fecha: "2026-12-31", energia: "Carga pública", cantidad: 150, costo: 70000, km: 6000, bateria_fin: 95 }),
  ];
  const n = mesDeAuto(norvia, nCargas, [], [], "2026-12");
  assert.deepEqual([n.km.km, n.km.parcial, n.costo.total, n.por_km, n.rinde.gasolina?.km_por_l], [750, false, 150000, 200, 15]);
  const l = mesDeAuto(lumea, lCargas, [], [], "2026-12");
  assert.deepEqual([l.km.km, l.costo.total, l.por_km, l.rinde.bateria?.kwh_100km, l.rinde.bateria?.centavos_por_km], [1000, 70000, 70, 15, 70]);
  const { cargas, gastos } = delMes();
  const m = mesDeAuto(enchufable, cargas, gastos, [], "2026-12");
  assert.deepEqual([m.km.km, m.costo.total, m.por_km], [1000, 120000, 120]);
  const meses = [n, l, m];
  assert.deepEqual([meses.reduce((s, x) => s + x.costo.total, 0), meses.reduce((s, x) => s + x.km.km!, 0)], [340000, 2750]);
});
