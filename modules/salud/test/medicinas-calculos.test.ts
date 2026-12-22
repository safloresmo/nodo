import assert from "node:assert/strict";
import { test } from "node:test";
import { alcance, describirPrograma, programadas, tomasDelDia } from "@nodo/core";
import { aInstante } from "../src/comun.ts";

// Cada cuenta se sacó a mano; 2026-12-23 es miércoles.
const HOY = "2026-12-23";
const una = (extra: object = {}) => ({ horarios: ["08:00|Al despertar"], por_toma: 1, ...extra });
const dos = (extra: object = {}) => ({ horarios: ["22:00|Antes de dormir", "08:00|Al despertar"], por_toma: 1, ...extra });

test("una al día: 4 pastillas alcanzan hasta el sábado 26 y se acaban el 27", () => {
  const r = alcance(una(), 4, HOY);
  assert.deepEqual([r.dias, r.hasta, r.se_acaba, r.termina_antes], [4, "2026-12-26", "2026-12-27", false]);
});

test("dos al día: 20 alcanzan 10 días, no 20; las tomas salen ordenadas por hora", () => {
  const r = alcance(dos(), 20, HOY);
  assert.deepEqual([r.dias, r.hasta, r.se_acaba], [10, "2027-01-01", "2027-01-02"]);
  assert.deepEqual(tomasDelDia(dos(), HOY).map((t) => t.hora), ["08:00", "22:00"]);
});

test("lo tomado hoy ya se descontó: no se cuenta dos veces", () => {
  // quedaban 4, hoy se tomó la de las 8:00 y quedan 3: mañana, pasado y el 26; la caja ya no cubre el 27
  const r = alcance(una(), 3, HOY, ["08:00"]);
  assert.deepEqual([r.dias, r.hasta, r.se_acaba], [3, "2026-12-26", "2026-12-27"]);
  // dos al día, con la de la mañana tomada: quedan 19 y hoy falta la de la noche
  assert.equal(alcance(dos(), 19, HOY, ["08:00"]).se_acaba, "2027-01-02");
  // una omitida tampoco se cuenta ni se descuenta: con 21 la caja llega un día más lejos que sin marcar
  assert.equal(alcance(dos(), 21, HOY).se_acaba, "2027-01-02");
  assert.equal(alcance(dos(), 21, HOY, ["08:00"]).se_acaba, "2027-01-03");
});

test("medias pastillas: 5 con media por toma, dos al día, duran 5 días", () => {
  const r = alcance(dos({ por_toma: 0.5 }), 5, HOY);
  assert.deepEqual([r.dias, r.se_acaba], [5, "2026-12-28"]);
});

test("solo ciertos días: lunes y jueves, 4 pastillas, cubren dos semanas", () => {
  const p = una({ dias: ["lun", "jue"] });
  // jueves 24, lunes 28, jueves 31 y lunes 4 de enero; el jueves 7 ya no
  const r = alcance(p, 4, HOY);
  assert.deepEqual([r.hasta, r.se_acaba, r.dias], ["2027-01-04", "2027-01-07", 14]);
  assert.deepEqual(tomasDelDia(p, "2026-12-25"), []);
  assert.equal(tomasDelDia(p, "2026-12-24").length, 1);
});

test("el tratamiento termina antes de acabarse la caja: lo dice y no promete falta", () => {
  const r = alcance(una({ hasta: "2026-12-25" }), 10, HOY);
  assert.deepEqual([r.termina_antes, r.sobran, r.se_acaba, r.hasta], [true, 7, null, "2026-12-25"]);
  // si la caja no alcanza hasta el fin, se acaba antes
  const corto = alcance(una({ hasta: "2026-12-30" }), 2, HOY);
  assert.deepEqual([corto.termina_antes, corto.se_acaba], [false, "2026-12-25"]);
});

test("desde en el futuro, pausada y sin horario: nada que cubrir", () => {
  assert.equal(alcance(una({ desde: "2026-12-30" }), 2, HOY).se_acaba, "2027-01-01");
  assert.equal(alcance(una({ activa: false }), 2, HOY).sin_tomas, true);
  assert.equal(alcance({ por_toma: 1 }, 2, HOY).sin_tomas, true);
  assert.deepEqual(tomasDelDia(una({ activa: false }), HOY), []);
});

test("una caja que alcanza más que el horizonte no se promete", () => {
  const r = alcance(una(), 5000, HOY);
  assert.deepEqual([r.dias, r.se_acaba, r.sin_tomas], [null, null, false]);
});

test("sin quedar nada, el primer día ya no se cubre", () => {
  const r = alcance(una(), 0, HOY);
  assert.deepEqual([r.dias, r.hasta, r.se_acaba], [0, null, HOY]);
});

test("el cambio de horario a mitad de la caja no mueve los días: las cuentas son de calendario", () => {
  // en Nueva York el reloj se adelanta el domingo 14 de marzo de 2027
  const r = alcance(una(), 10, "2027-03-10");
  assert.deepEqual([r.dias, r.hasta, r.se_acaba], [10, "2027-03-19", "2027-03-20"]);
  // y en Europa se atrasa el 31 de octubre de 2027, con dos al día
  assert.equal(alcance(dos(), 10, "2027-10-29").se_acaba, "2027-11-03");
});

test("la ventana de 48 horas y la medianoche en su zona", () => {
  // 8:00 de México (UTC-6 en diciembre) es 14:00 UTC; en el verano de Madrid (UTC+2) las 8:00 son las 6:00 UTC
  assert.equal(aInstante("2026-12-22", "08:00", "America/Mexico_City"), "2026-12-22T14:00:00Z");
  assert.equal(aInstante("2027-07-01", "08:00", "Europe/Madrid"), "2027-07-01T06:00:00Z");
  // 23:30 del 22 en México ya es 23 en UTC: la toma de las 22:00 es del día 22 para quien la toma
  assert.equal(aInstante("2026-12-22", "23:30", "America/Mexico_City"), "2026-12-23T05:30:00Z");
  // la toma de las 2:30 el día en que el reloj salta de 2:00 a 3:00 (Nueva York, 2027-03-14) existe una vez, sin reventar
  assert.match(aInstante("2027-03-14", "02:30", "America/New_York"), /^2027-03-14T0[6-7]:30:00Z$/);
});

test("cuántas tocaban en un periodo y cómo se dice el programa", () => {
  assert.equal(programadas(dos(), "2026-12-01", "2026-12-07"), 14);
  assert.equal(programadas(una({ dias: ["lun"] }), "2026-12-01", "2026-12-31"), 4);
  assert.equal(describirPrograma(dos()), "2 al día, 8:00 y 22:00");
  assert.equal(describirPrograma({ horarios: ["14:00|Con la comida"] }), "1 al día, con la comida");
  assert.equal(describirPrograma(una({ dias: ["lun", "jue"] })), "1 al día, 8:00 · lun, jue");
});
