import assert from "node:assert/strict";
import { test } from "node:test";
import { sumarDias } from "../src/calculos.ts";
import { type Entrada, type Limites, limitesValidos, proponerMeta, redondear } from "../src/meta-de-comida.ts";

// La cuenta de «Tu meta de comida», con cifras inventadas. Hoy es martes 22 de dic: la ventana va del 8 al 21 y la semana, del 21 al 27.
const HOY = "2026-12-22";
const AYER = sumarDias(HOY, -1);
const LIMITES: Limites = { ritmo: -40, minimo: 1800, cambio_max: 100 };
const METAS = [{ tipo: "calorias", valor: 2100, desde: "2026-11-01" }, { tipo: "proteina", valor: 120, desde: null }, { tipo: "carbohidratos", valor: 270, desde: null }, { tipo: "grasa", valor: 60, desde: null }];

/** Comida completa de `n` días terminando ayer, a `kcal` cada día. */
const comidas = (n: number, kcal = 2050, extra: object = {}) => Array.from({ length: n }, (_, i) => ({ fecha: sumarDias(AYER, -i), momento: "Comida", calorias: kcal, ...extra }));
/** Un pesaje diario desde hace 120 días hasta ayer que baja `semanal` kg por semana (la media móvil ya está en régimen). */
const pesos = (semanal: number, final = 80) => Array.from({ length: 120 }, (_, i) => ({ fecha: sumarDias(AYER, -i), kilos: final - (semanal / 7) * i })).reverse();
const entrada = (c: Partial<Entrada> = {}): Entrada => ({ hoy: HOY, comidas: comidas(14), pesajes: pesos(-0.2), metas: METAS, limites: LIMITES, ...c });

test("redondeo a 50: la mitad se va hacia afuera del cero y nunca sale −0", () => {
  assert.equal(redondear(25, 50), 50);
  assert.equal(redondear(-25, 50), -50);
  assert.equal(redondear(24, 50), 0);
  assert.equal(redondear(-24, 50), 0);
  assert.equal(redondear(0, 50), 0);
  assert.equal(redondear(-75, 50), -100);
  assert.equal(redondear(12.5, 1), 13);
  assert.equal(redondear(-12.5, 1), -13);
});

test("la semana va de lunes a domingo", () => {
  assert.deepEqual(proponerMeta(entrada()).semana, { desde: "2026-12-21", hasta: "2026-12-27" });
  assert.deepEqual(proponerMeta(entrada({ hoy: "2026-12-21", comidas: comidas(14).map((c) => ({ ...c, fecha: sumarDias(c.fecha, -1) })) })).semana, { desde: "2026-12-21", hasta: "2026-12-27" });
  assert.deepEqual(proponerMeta(entrada({ hoy: "2026-12-27" })).semana, { desde: "2026-12-21", hasta: "2026-12-27" });
});

test("sin meta de calorías no hay propuesta", () => {
  assert.equal(proponerMeta(entrada({ metas: [] })).estado, "sin_meta");
  // una meta que empieza mañana todavía no rige
  assert.equal(proponerMeta(entrada({ metas: [{ tipo: "calorias", valor: 2100, desde: "2026-12-23" }] })).estado, "sin_meta");
});

test("la comida: 10 días completos bastan y 9 no; hoy, los incompletos y los días sin calorías no cuentan", () => {
  const nueve = proponerMeta(entrada({ comidas: comidas(9) }));
  assert.equal(nueve.estado, "faltan_datos");
  assert.deepEqual(nueve.faltan, ["comida"]);
  assert.equal(nueve.datos.dias_anotados, 9);
  assert.equal(proponerMeta(entrada({ comidas: comidas(10) })).estado, "propuesta");
  // el décimo día es de hoy (no cuenta), uno es parcial y uno no trae calorías
  const raros = [...comidas(9), { fecha: HOY, calorias: 2000 }, { fecha: sumarDias(AYER, -9), calorias: 2000, parcial: true }, { fecha: sumarDias(AYER, -10), momento: "Cena", proteina: 30 }];
  assert.equal(proponerMeta(entrada({ comidas: raros })).datos.dias_anotados, 9);
  // el día 15 atrás queda fuera de la ventana de 14
  assert.equal(proponerMeta(entrada({ comidas: [...comidas(9), { fecha: sumarDias(AYER, -14), calorias: 2000 }] })).datos.dias_anotados, 9);
  // el total del día de un servicio cuenta una vez aunque haya comidas sueltas
  const total = [...comidas(9), { fecha: sumarDias(AYER, -9), momento: "Día", calorias: 2000 }, { fecha: sumarDias(AYER, -9), momento: "Comida", calorias: 100 }];
  assert.equal(proponerMeta(entrada({ comidas: total })).datos.dias_anotados, 10);
});

test("el peso: pide 4 días distintos y que cubran 10 días o más dentro de la ventana", () => {
  const en = (...atras: number[]) => atras.map((n, i) => ({ fecha: sumarDias(HOY, -n), kilos: 80 - i * 0.1 }));
  const falta = (p: ReturnType<typeof en>) => proponerMeta(entrada({ pesajes: p }));
  // 4 días que cubren 10 (del 8 al 18 de dic): alcanza
  const justo = falta(en(14, 10, 7, 4));
  assert.equal(justo.estado, "propuesta");
  assert.equal(justo.datos.pesajes_cobertura, 10);
  // 4 días que cubren solo 9
  assert.deepEqual(falta(en(14, 11, 8, 5)).faltan, ["peso"]);
  // 3 días que cubren 13
  const tres = falta(en(14, 8, 1));
  assert.deepEqual(tres.faltan, ["peso"]);
  assert.equal(tres.datos.pesajes_dias, 3);
  // el de hoy y el de hace 15 días no cuentan
  assert.deepEqual(falta(en(15, 10, 7, 4, 0).filter((p) => p.fecha !== sumarDias(HOY, -4))).faltan, ["peso"]);
  // dos pesajes el mismo día son un día
  assert.deepEqual(falta([...en(14, 10, 7), { fecha: sumarDias(HOY, -7), kilos: 79 }]).faltan, ["peso"]);
  assert.deepEqual(falta([]).faltan, ["peso"]);
  assert.deepEqual(proponerMeta(entrada({ comidas: [], pesajes: [] })).faltan, ["comida", "peso"]);
});

test("la cuenta del diseño: baja 0.2, elige 0.4, la meta de 2,100 pasa a 2,000 y los carbohidratos de 270 a 245", () => {
  const r = proponerMeta(entrada());
  assert.equal(r.estado, "propuesta");
  assert.equal(r.datos.ritmo_real, -20);
  assert.equal(r.datos.promedio_kcal, 2050);
  assert.equal(r.datos.dias_anotados, 14);
  // (−40 − (−20)) × 11 = −220, que se redondea a −200 y el tope semanal deja en −100
  assert.deepEqual(r.propuesta, { actual: 2100, nueva: 2000, cambio: -100, razon: "tope_semana", macros: { proteina: 120, carbohidratos: 245, grasa: 60, carbohidratos_antes: 270 }, sin_macros: null });
  assert.equal(r.peso.puntos.length, 4);
  assert.equal(r.peso.plan.length, 4);
});

test("el cambio máximo por semana: 50 y 200 son los extremos permitidos", () => {
  assert.equal(proponerMeta(entrada({ limites: { ...LIMITES, cambio_max: 50 } })).propuesta?.cambio, -50);
  const sin = proponerMeta(entrada({ limites: { ...LIMITES, cambio_max: 200 } })).propuesta!;
  assert.deepEqual([sin.cambio, sin.razon], [-200, "ritmo"]);
  assert.equal(limitesValidos({ ...LIMITES, cambio_max: 50 }), null);
  assert.equal(limitesValidos({ ...LIMITES, cambio_max: 200 }), null);
  assert.ok(limitesValidos({ ...LIMITES, cambio_max: 25 }));
  assert.ok(limitesValidos({ ...LIMITES, cambio_max: 250 }));
  assert.ok(limitesValidos({ ...LIMITES, cambio_max: 75 }));
});

test("a su ritmo se queda igual, y una diferencia de 0.02 kg por semana (22 kcal) también", () => {
  const igual = proponerMeta(entrada({ pesajes: pesos(-0.4) }));
  assert.deepEqual([igual.propuesta?.cambio, igual.propuesta?.razon, igual.propuesta?.macros], [0, "igual", null]);
  const casi = proponerMeta(entrada({ pesajes: pesos(-0.38) }));
  assert.deepEqual([casi.datos.ritmo_real, casi.propuesta?.cambio, casi.propuesta?.razon], [-38, 0, "igual"]);
  // 0.03 de diferencia son 33 kcal y ya se redondean a 50
  const poco = proponerMeta(entrada({ pesajes: pesos(-0.37) }));
  assert.deepEqual([poco.datos.ritmo_real, poco.propuesta?.cambio], [-37, -50]);
  assert.equal(Object.is(casi.propuesta?.cambio, -0), false);
});

test("quien mantiene o sube también tiene su cuenta", () => {
  // mantiene (0) y sube 0.1 por semana: (0 − 10) × 11 = −110 → −100
  assert.equal(proponerMeta(entrada({ limites: { ...LIMITES, ritmo: 0 }, pesajes: pesos(0.1) })).propuesta?.cambio, -100);
  // elige subir 0.5 y baja 0.2: (50 + 20) × 11 = 770, topado a +100
  const sube = proponerMeta(entrada({ limites: { ...LIMITES, ritmo: 50 } })).propuesta!;
  assert.deepEqual([sube.cambio, sube.razon, sube.macros?.carbohidratos], [100, "tope_semana", 295]);
  // +50 son 12.5 g de carbohidratos: se redondean a 13
  assert.equal(proponerMeta(entrada({ limites: { ...LIMITES, ritmo: 0 }, pesajes: pesos(-0.05) })).propuesta?.cambio, 50);
  assert.equal(proponerMeta(entrada({ limites: { ...LIMITES, ritmo: 0 }, pesajes: pesos(-0.05), comidas: comidas(14, 2050) })).propuesta?.macros?.carbohidratos, 283);
});

test("si ya baja más rápido de lo elegido, nunca baja la meta (propiedad sobre una rejilla)", () => {
  for (const ritmo of [-70, -40, 0, 50]) {
    for (const real of [-0.9, -0.7, -0.5, -0.3, -0.1, 0.1, 0.3, 0.5]) {
      for (const peso of [55, 80, 120]) {
        const p = proponerMeta(entrada({ limites: { ...LIMITES, ritmo }, pesajes: pesos(real, peso) })).propuesta;
        if (p && p.cambio < 0) assert.ok(aCentesimas(real) >= ritmo, `ritmo ${ritmo}, real ${real}, peso ${peso}: bajó la meta`);
        assert.ok(!p || Math.abs(p.cambio) <= 100 || p.razon === "minimo", "pasó del cambio máximo");
        assert.ok(!p || p.nueva >= 1800 || p.actual < 1800);
      }
    }
  }
  const sube = proponerMeta(entrada({ limites: { ...LIMITES, ritmo: -20 }, pesajes: pesos(-0.5) })).propuesta!;
  assert.ok(sube.cambio > 0);
});
const aCentesimas = (kg: number) => Math.round(kg * 100);

test("el mínimo: la propuesta no baja de él y, si ya está en él, se queda", () => {
  const cerca = proponerMeta(entrada({ metas: [{ tipo: "calorias", valor: 1850, desde: null }], comidas: comidas(14, 1850) })).propuesta!;
  assert.deepEqual([cerca.nueva, cerca.cambio, cerca.razon, cerca.macros, cerca.sin_macros], [1800, -50, "minimo", null, "sin_metas"]);
  const en = proponerMeta(entrada({ metas: [{ tipo: "calorias", valor: 1800, desde: null }], comidas: comidas(14, 1800) })).propuesta!;
  assert.deepEqual([en.nueva, en.cambio, en.razon], [1800, 0, "en_minimo"]);
  // el mínimo no puede ser menor de 1,500, ni aquí ni al guardarlo
  const bajo = proponerMeta(entrada({ metas: [{ tipo: "calorias", valor: 1520, desde: null }], comidas: comidas(14, 1520), limites: { ...LIMITES, minimo: 1000 } })).propuesta!;
  assert.deepEqual([bajo.nueva, bajo.razon], [1500, "minimo"]);
  assert.ok(limitesValidos({ ...LIMITES, minimo: 1499 }));
  assert.equal(limitesValidos({ ...LIMITES, minimo: 1500 }), null);
});

test("los límites del ritmo: de −0.7 a +0.5", () => {
  assert.equal(limitesValidos({ ...LIMITES, ritmo: -70 }), null);
  assert.equal(limitesValidos({ ...LIMITES, ritmo: 50 }), null);
  assert.ok(limitesValidos({ ...LIMITES, ritmo: -71 }));
  assert.ok(limitesValidos({ ...LIMITES, ritmo: 51 }));
});

test("lo comido contra la meta: hasta 20 % de diferencia se propone y más, no", () => {
  const con = (kcal: number) => proponerMeta(entrada({ metas: [{ tipo: "calorias", valor: 2000, desde: null }], comidas: comidas(14, kcal) }));
  assert.equal(con(2400).estado, "propuesta");
  assert.equal(con(2401).estado, "no_coincide");
  assert.equal(con(1600).estado, "propuesta");
  assert.equal(con(1599).estado, "no_coincide");
  assert.equal(con(2401).propuesta, null);
  assert.equal(con(2401).actual, 2000);
});

test("una bajada de más de 1 % del peso por semana no se acelera", () => {
  // elige bajar 0.7 y baja cerca de 0.6: con 59.9 kg el 1 % es 0.599 y ya pasó; con 60.1 kg no
  const l = { ...LIMITES, ritmo: -70 };
  const ligero = proponerMeta(entrada({ limites: l, pesajes: pesos(-0.6, 59.1) }));
  const pesado = proponerMeta(entrada({ limites: l, pesajes: pesos(-0.6, 59.3) }));
  assert.equal(ligero.datos.ritmo_real, -60);
  assert.ok(ligero.datos.peso_kg! < 60 && pesado.datos.peso_kg! > 60, `${ligero.datos.peso_kg} ${pesado.datos.peso_kg}`);
  assert.deepEqual([ligero.propuesta?.cambio, ligero.propuesta?.razon], [0, "baja_rapida"]);
  assert.deepEqual([pesado.propuesta?.cambio, pesado.propuesta?.razon], [-100, "ritmo"]);
  // subir la meta sí se propone aunque baje rápido
  assert.ok(proponerMeta(entrada({ limites: { ...l, ritmo: -20 }, pesajes: pesos(-0.6, 59.1) })).propuesta!.cambio > 0);
});

test("los carbohidratos: sin metas de macros, si no caben o si no cuadran, no se proponen macros y se dice por qué", () => {
  const con = (metas: object[], limites = LIMITES) => proponerMeta(entrada({ metas: [{ tipo: "calorias", valor: 2100, desde: null }, ...metas] as never, limites })).propuesta!;
  assert.equal(con([]).sin_macros, "sin_metas");
  assert.equal(con([{ tipo: "proteina", valor: 120 }, { tipo: "carbohidratos", valor: 270 }]).sin_macros, "sin_metas");
  // −100 kcal son 25 g: con 20 g de carbohidratos no caben (y 4·120 + 4·20 + 9·60 ≈ no cuadra, así que se mira primero eso)
  assert.equal(con([{ tipo: "proteina", valor: 120 }, { tipo: "carbohidratos", valor: 20 }, { tipo: "grasa", valor: 60 }]).sin_macros, "no_cuadran");
  // cuadra (4·200 + 4·25 + 9·... ) con carbohidratos justos: 25 g bajan a 0 y 24 g no caben
  const cuadra = (c: number, g: number) => [{ tipo: "proteina", valor: 100 }, { tipo: "carbohidratos", valor: c }, { tipo: "grasa", valor: g }];
  const exacto = con(cuadra(25, (2100 - 400 - 100) / 9));
  assert.deepEqual([exacto.macros?.carbohidratos, exacto.sin_macros], [0, null]);
  const corto = proponerMeta(entrada({ metas: [{ tipo: "calorias", valor: 2100, desde: null }, ...cuadra(24, (2100 - 400 - 96) / 9)] as never })).propuesta!;
  assert.deepEqual([corto.macros, corto.sin_macros], [null, "no_caben"]);
  // un cambio de cero no toca macros
  assert.equal(proponerMeta(entrada({ pesajes: pesos(-0.4) })).propuesta?.macros, null);
});

test("la meta de macros que rige es la de la fecha: una que empieza mañana no cuenta", () => {
  const r = proponerMeta(entrada({ metas: [...METAS.filter((m) => m.tipo !== "carbohidratos"), { tipo: "carbohidratos", valor: 270, desde: "2026-12-23" }] }));
  assert.equal(r.propuesta?.sin_macros, "sin_metas");
});
