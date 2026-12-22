import assert from "node:assert/strict";
import { test } from "node:test";
import { widgetIcs } from "../src/ics.ts";

const datos = (eventos: { registro: string; fecha: string; titulo: string }[]) => ({ estado: "ok" as const, tipo: "calendario" as const, desde: "2026-12-01", hasta: "2026-12-31", eventos: eventos.map((e) => ({ ...e, version: 1 })) });
const ahora = new Date("2026-12-13T18:30:00Z");

test("un evento de día completo por registro, con el formato del calendario", () => {
  const ics = widgetIcs("Lo que vence", "w1", datos([{ registro: "r1", fecha: "2026-12-31", titulo: "Pagar luz" }, { registro: "r2", fecha: "2026-12-05", titulo: "Tarjeta" }]), ahora);
  const lineas = ics.split("\r\n");
  assert.equal(lineas.at(-1), "", "termina en CRLF");
  assert.deepEqual(lineas.slice(0, 4), ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Nodo//Widgets//ES", "CALSCALE:GREGORIAN"]);
  assert.ok(lineas.includes("X-WR-CALNAME:Lo que vence") && lineas.includes("REFRESH-INTERVAL;VALUE=DURATION:PT1H"));
  assert.equal(lineas.filter((l) => l === "BEGIN:VEVENT").length, 2);
  assert.ok(!ics.replace(/\r\n/g, "").includes("\n"), "ningún salto de línea suelto");
  // fin exclusivo: el día siguiente, también al cruzar de año y de mes
  assert.ok(lineas.includes("DTSTART;VALUE=DATE:20261231") && lineas.includes("DTEND;VALUE=DATE:20270101"));
  assert.ok(lineas.includes("DTSTART;VALUE=DATE:20261205") && lineas.includes("DTEND;VALUE=DATE:20261206"));
  assert.ok(lineas.includes("DTSTAMP:20261213T000000Z"), "UTC y fijo en el día");
  assert.ok(!ics.includes("TZID"));
  assert.equal(lineas.at(-2), "END:VCALENDAR");
});

test("un evento de varios días ocupa todos sus días: el fin exclusivo es el día siguiente al último", () => {
  const e = { registro: "r1", version: 1, fecha: "2026-12-30", hasta: "2027-01-02", titulo: "Viaje" };
  const lineas = widgetIcs("Viajes", "w1", { ...datos([]), eventos: [e, { ...e, registro: "r2", fecha: "2026-12-05", hasta: "2026-12-05", titulo: "Un día" }] }, ahora).split("\r\n");
  assert.ok(lineas.includes("DTSTART;VALUE=DATE:20261230") && lineas.includes("DTEND;VALUE=DATE:20270103"));
  assert.ok(lineas.includes("DTSTART;VALUE=DATE:20261205") && lineas.includes("DTEND;VALUE=DATE:20261206"));
});

test("el UID es estable entre lecturas, distinto por registro y por widget, y no deja ver el id del registro", () => {
  const e = [{ registro: "registro-secreto-1", fecha: "2026-12-05", titulo: "A" }, { registro: "registro-secreto-2", fecha: "2026-12-06", titulo: "B" }];
  const uids = (ics: string) => [...ics.matchAll(/^UID:(.+)$/gm)].map((m) => m[1]!);
  const a = uids(widgetIcs("N", "w1", datos(e), ahora));
  assert.deepEqual(a, uids(widgetIcs("N", "w1", datos(e), new Date("2027-01-01T00:00:00Z"))));
  assert.deepEqual(a, uids(widgetIcs("Otro nombre", "w1", datos([{ ...e[0]!, titulo: "cambió" }, e[1]!]), ahora)), "cambiar el título no cambia el UID: el calendario actualiza, no duplica");
  assert.notEqual(a[0], a[1]);
  assert.notDeepEqual(a, uids(widgetIcs("N", "w2", datos(e), ahora)));
  assert.ok(a.every((u) => /^[0-9a-f]{32}@nodo$/.test(u)));
  assert.doesNotMatch(widgetIcs("N", "w1", datos(e), ahora), /registro-secreto/);
});

test("el texto se escapa y las líneas largas se pliegan sin partir caracteres", () => {
  const titulo = `Cena; con, comas \\ y\nsalto ${"ñandú ".repeat(30)}`;
  const ics = widgetIcs("Casa; y, más", "w", datos([{ registro: "r", fecha: "2026-12-05", titulo }, { registro: "s", fecha: "2026-12-06", titulo: "" }]), ahora);
  // corregida: el punto y coma se escapa con su barra (la prueba anterior fijaba el `\;` de JS, que es solo `;`)
  assert.match(ics, /X-WR-CALNAME:Casa\\; y\\, más\r\n/);
  const desplegado = ics.replace(/\r\n /g, "");
  assert.ok(desplegado.includes("SUMMARY:Cena\\; con\\, comas \\\\ y\\nsalto ñandú ñandú"));
  assert.ok(desplegado.includes("SUMMARY:(sin título)"));
  for (const l of ics.split("\r\n")) assert.ok(Buffer.byteLength(l) <= 75, `${Buffer.byteLength(l)} octetos: ${l.slice(0, 30)}`);
  assert.ok(ics.includes("\r\n "), "se plegó");
  assert.ok(!desplegado.includes("�"));
});

test("sin eventos sigue siendo un calendario válido", () => {
  const ics = widgetIcs("Vacío", "w", datos([]), ahora);
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n") && ics.endsWith("END:VCALENDAR\r\n") && !ics.includes("VEVENT"));
});

test("el punto y coma se escapa y ningún salto de línea, ni un \\r suelto, abre una línea nueva en el calendario", () => {
  const titulo = "Cena; con, todos\rATTENDEE:mailto:x@y.z\u2028BEGIN:VALARM\u0085fin\\ \u0001";
  const ics = widgetIcs("Nombre;uno\rBEGIN:VEVENT", "w1", datos([{ registro: "r1", fecha: "2026-12-05", titulo }]), ahora);
  const lineas = ics.split("\r\n").map((l) => l.replace(/^ /, ""));
  assert.ok(ics.replace(/\r\n /g, "").includes("SUMMARY:Cena\\; con\\, todos\\nATTENDEE:mailto:x@y.z\\nBEGIN:VALARM\\nfin\\\\ "), ics);
  assert.ok(!/[\r\u0085\u2028\u2029\u0001]/.test(ics.replace(/\r\n/g, "")));
  assert.equal(lineas.filter((l) => l === "BEGIN:VEVENT").length, 1);
  assert.ok(!lineas.some((l) => l.startsWith("ATTENDEE") || l.startsWith("BEGIN:VALARM")));
  assert.ok(ics.includes("X-WR-CALNAME:Nombre\\;uno\\nBEGIN:VEVENT"));
});
