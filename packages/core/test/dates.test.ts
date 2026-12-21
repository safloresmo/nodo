import assert from "node:assert/strict";
import { test } from "node:test";
import { isCalendarDate, todayIn } from "../src/dates.ts";

test("una fecha de calendario existe de verdad", () => {
  for (const bien of ["2026-02-28", "2024-02-29", "2000-02-29", "2026-12-31"]) assert.equal(isCalendarDate(bien), true, bien);
  const malas: unknown[] = ["2026-02-30", "2026-02-29", "2100-02-29", "2026-13-45", "2026-00-10", "0000-00-00", "28/02/2026", "2026-2-8", "2026-02-28T00:00:00Z", " 2026-02-28", "", 20260228, null, undefined, new Date()];
  for (const mala of malas) assert.equal(isCalendarDate(mala), false, String(mala));
});

test("hoy depende de la zona de quien escribe, no de la del servidor", () => {
  const instant = new Date("2026-12-14T03:30:00Z");
  assert.equal(todayIn(instant, "America/Mexico_City"), "2026-12-13");
  assert.equal(todayIn(instant, "UTC"), "2026-12-14");
  assert.equal(todayIn(instant, "Pacific/Auckland"), "2026-12-14");
  assert.equal(todayIn(new Date("2026-12-14T05:59:59Z"), "America/Mexico_City"), "2026-12-13");
  assert.equal(todayIn(new Date("2026-12-14T06:00:00Z"), "America/Mexico_City"), "2026-12-14");
});

test("hoy respeta el cambio de horario de la zona", () => {
  assert.equal(todayIn(new Date("2026-07-01T05:30:00Z"), "America/New_York"), "2026-07-01");
  assert.equal(todayIn(new Date("2026-01-01T04:30:00Z"), "America/New_York"), "2025-12-31");
});

test("una zona que no existe falla en vez de adivinar", () => {
  assert.throws(() => todayIn(new Date(0), "Marte/Olimpo"), RangeError);
});
