import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { estaOculto, ponerOculto } from "../src/lib/oculto.ts";
import { montoTexto } from "../src/lib/formato.ts";
import { comparacion, lineaDePago, lineaDelUltimo, montoInicial, encabezadoDePagos, fechaCorta, pagoUrgente, plazo, plural, sumarMesesISO } from "../src/casa/fechas.ts";

test("los plazos se dicen en español llano", () => {
  assert.deepEqual([0, 1, -1, -3, 5, 40, 90, 800].map(plazo), ["hoy", "mañana", "ayer", "hace 3 días", "en 5 días", "en 40 días", "en 3 meses", "en 2 años"]);
});

test("la fecha corta omite el año de este año", () => {
  assert.equal(fechaCorta("2026-12-15", "2026-12-20"), "15 dic");
  assert.equal(fechaCorta("2027-01-05", "2026-12-20"), "5 ene 2027");
});

test("un recibo contra el anterior: más, menos, igual o nada", () => {
  const f = (m: string) => `$${m}`;
  assert.equal(comparacion("120.00", f), "$120.00 más que el pasado");
  assert.equal(comparacion("-100.50", f), "$100.50 menos que el pasado");
  assert.equal(comparacion("0.00", f), "igual que el pasado");
  assert.equal(comparacion(null, f), null);
});

test("sumar meses no se sale del mes", () => {
  assert.equal(sumarMesesISO("2026-12-20", 6), "2027-06-20");
  assert.equal(sumarMesesISO("2026-01-31", 1), "2026-02-28");
  assert.equal(sumarMesesISO("2027-12-15", 12), "2028-12-15");
});

test("el encabezado de pagos cuenta lo de los próximos 30 días o atrasado; si no hay, al día", () => {
  assert.equal(encabezadoDePagos([]), "nada programado");
  assert.equal(encabezadoDePagos([{ dias: 61 }, { dias: 120 }]), "al día");
  assert.equal(encabezadoDePagos([{ dias: -2 }, { dias: 30 }, { dias: 31 }]), "2 por pagar");
});

test("«Pagado» es primario solo a 7 días o menos, o atrasado", () => {
  assert.deepEqual([-5, 0, 7, 8, 60].map(pagoUrgente), [true, true, true, false, false]);
});

test("singular y plural en los encabezados", () => {
  assert.deepEqual([0, 1, 2].map((n) => plural(n, "programado", "programados")), ["0 programados", "1 programado", "2 programados"]);
  assert.equal(plural(1, "anotada", "anotadas"), "1 anotada");
});

afterEach(() => ponerOculto(false));

test("con los montos ocultos no queda ninguna cifra de dinero en los textos de un pago", () => {
  const f = { dias: 5, fecha: "2026-12-26", ultimo_pago: "600.00", pago_anterior: "480.00", costo: "450.00" };
  assert.match(lineaDePago(f, "2026-12-21", montoTexto), /suele ser \$600\.00/);
  assert.equal(lineaDelUltimo(f, montoTexto), "El último fue $600.00, $120.00 más que el pasado");
  assert.equal(montoInicial("600.00"), "600.00");
  ponerOculto(true);
  assert.ok(estaOculto());
  const textos = [lineaDePago(f, "2026-12-21", montoTexto), lineaDelUltimo(f, montoTexto)!, comparacion("-100.50", montoTexto)!];
  for (const t of textos) assert.doesNotMatch(t, /[$]|\d{3}/, t);
  assert.match(textos[0]!, /suele ser oculto/);
  assert.equal(montoInicial("600.00"), "");
});
