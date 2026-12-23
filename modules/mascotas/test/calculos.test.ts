import assert from "node:assert/strict";
import { test } from "node:test";
import { cuandoDice, diasHasta, edadDe, kilos, platoDe, siguienteDe, sumarDias } from "../src/calculos.ts";
import { avisosMascotas, pendientesDe, semanaDeMascotas } from "../src/avisos.ts";
import { desdeFilas } from "../src/leer.ts";
import { calcularFicha, calcularResumen, costoDelAnio } from "../src/resumen.ts";

const HOY = "2026-12-23";
const col = { mascotas: "m", cuidados: "c", pesos: "p", alimento: "a" };
let n = 0;
const fila = (collection_id: string, data: Record<string, unknown>) => ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, collection_id, version: 1, data, created_at: new Date() });
const luna = fila("m", { nombre: "Luna", especie: "Perro", nacimiento: "2023-10-05", color: "Café" });
const datos = (filas: ReturnType<typeof fila>[]) => desdeFilas("area", col, [luna, ...filas]);

test("edad: años y meses cumplidos, y nada si no hay fecha o es futura", () => {
  assert.equal(edadDe("2023-10-05", HOY)?.texto, "3 años y 2 meses");
  assert.equal(edadDe("2025-12-23", HOY)?.texto, "1 año");
  assert.equal(edadDe("2026-12-01", HOY)?.texto, "menos de un mes");
  assert.equal(edadDe("2026-10-30", HOY)?.texto, "1 mes");
  assert.equal(edadDe(null, HOY), null);
  assert.equal(edadDe("2027-01-01", HOY), null);
});

test("alimento: tamaño entre gramos al día, desde que se abrió; al pasarse dice cuántos de más", () => {
  const c = { nombre: "Croquetas", costal_kg: 15, gramos_dia: 250, abierto: "2026-12-01", costo: null };
  const p = platoDe(c, HOY);
  assert.equal(p.total_dias, 60);
  assert.equal(p.quedan, 38);
  assert.equal(p.se_acaba, "2027-01-30");
  assert.equal(p.kg_quedan, 9.5);
  assert.ok(Math.abs(p.resta - 38 / 60) < 1e-9);
  const viejo = platoDe({ ...c, abierto: "2026-09-01" }, HOY);
  assert.deepEqual([viejo.quedan, viejo.de_mas, viejo.resta, viejo.kg_quedan], [0, 53, 0, 0]);
  assert.equal(platoDe({ ...c, abierto: "2026-12-23" }, HOY).quedan, 60);
});

test("siguiente: la fecha que dijo la persona manda; si no, la fecha más cada cuántos días; si no, nada", () => {
  assert.equal(siguienteDe("2026-12-23", 30, null), "2027-01-22");
  assert.equal(siguienteDe("2026-12-23", 30, "2027-03-01"), "2027-03-01");
  assert.equal(siguienteDe("2026-12-23", null, null), null);
  assert.equal(sumarDias("2026-12-31", 1), "2027-01-01");
  assert.equal(diasHasta("2026-12-23", "2026-12-20"), -3);
  assert.equal(kilos(12.46), 12.5);
});

test("cuándo se dice: hoy, mañana, el día de la semana, la fecha y el atraso", () => {
  assert.equal(cuandoDice(0, HOY), "hoy");
  assert.equal(cuandoDice(1, "2026-12-24"), "mañana");
  assert.equal(cuandoDice(3, "2026-12-26"), "el sábado");
  assert.equal(cuandoDice(20, "2027-01-12"), "el 12 de enero");
  assert.equal(cuandoDice(-1, "2026-12-22"), "desde ayer");
  assert.equal(cuandoDice(-3, "2026-12-20"), "desde hace 3 días");
});

test("lo que toca: pendientes por fecha, el alimento a una semana, y la frase de la portada", () => {
  const d = datos([
    fila("c", { mascota: luna.id, que: "Vacuna", nombre: "Rabia", siguiente: "2026-12-26" }),
    fila("c", { mascota: luna.id, que: "Baño", siguiente: "2026-12-20" }),
    fila("c", { mascota: luna.id, que: "Uñas", fecha: "2026-11-01" }),
    fila("a", { mascota: luna.id, nombre: "Croquetas", costal_kg: 15, gramos_dia: 250, abierto: "2026-10-31" }),
  ]);
  const r = calcularResumen(d, HOY);
  const luna_ = r.mascotas[0]!;
  assert.deepEqual(luna_.toca.map((t) => [t.que, t.dias]), [["Baño", -3], ["Vacuna", 3], ["Alimento", 7]]);
  assert.equal(luna_.frase, "A Luna le tocaba baño hace 3 días");
  assert.equal(luna_.toca[1]!.frase, "A Luna le toca vacuna el sábado");
  assert.equal(r.lo_que_toca.length, 3);
});

test("sin nada anotado: «todavía no anotas»; con algo y nada pendiente: «está al día»", () => {
  assert.equal(calcularResumen(datos([]), HOY).mascotas[0]!.frase, "Todavía no anotas nada de Luna");
  assert.equal(calcularResumen(datos([fila("p", { mascota: luna.id, fecha: HOY, kilos: 12.4 })]), HOY).mascotas[0]!.frase, "Luna está al día");
});

test("una mascota que ya no está (inactiva) sale aparte y no cuenta en lo que toca", () => {
  const d = desdeFilas("area", col, [fila("m", { nombre: "Kiko", especie: "Ave", activa: false }), luna, fila("c", { mascota: luna.id, que: "Baño", siguiente: HOY })]);
  const r = calcularResumen(d, HOY);
  assert.deepEqual([r.mascotas.map((m) => m.nombre), r.archivadas.map((m) => m.nombre)], [["Luna"], ["Kiko"]]);
});

test("peso: el último y lo que cambió contra el anterior; el costo del año cuenta cuidados hechos y costales del año", () => {
  const d = datos([
    fila("p", { mascota: luna.id, fecha: "2026-11-01", kilos: 12 }),
    fila("p", { mascota: luna.id, fecha: "2026-12-01", kilos: 12.6 }),
    fila("c", { mascota: luna.id, que: "Vacuna", fecha: "2026-03-01", costo: 45000 }),
    fila("c", { mascota: luna.id, que: "Vacuna", fecha: "2025-03-01", costo: 40000 }),
    fila("c", { mascota: luna.id, que: "Baño", siguiente: HOY, costo: 9900 }),
    fila("a", { mascota: luna.id, nombre: "Croquetas", costal_kg: 15, gramos_dia: 250, abierto: "2026-02-01", costo: 80000 }),
  ]);
  const f = calcularFicha(d, d.mascotas[0]!, HOY);
  assert.deepEqual(f.peso, { kilos: 12.6, fecha: "2026-12-01", cambio: 0.6 });
  assert.deepEqual(costoDelAnio(d, HOY), { cuidados: 45000, alimento: 80000, total: 125000 });
  assert.equal(f.cartilla.length, 2);
  assert.equal(f.cartilla[0]!.fecha, "2026-03-01");
  assert.equal(f.pesos.length, 2);
});

test("avisos: lo de hoy, mañana y atrasado; el alimento a 3 días; lo de 30 días solo en el Inicio; la semana cuenta lo hecho", () => {
  const d = datos([
    fila("c", { mascota: luna.id, que: "Vacuna", siguiente: "2026-12-24" }),
    fila("c", { mascota: luna.id, que: "Consulta", siguiente: "2027-01-10" }),
    fila("c", { mascota: luna.id, que: "Baño", fecha: "2026-12-20" }),
    fila("a", { mascota: luna.id, nombre: "Croquetas", costal_kg: 5, gramos_dia: 250, abierto: "2026-12-05" }),
    fila("p", { mascota: luna.id, fecha: "2026-12-22", kilos: 12 }),
  ]);
  const push = pendientesDe(d, HOY);
  assert.deepEqual(push.map((p) => p.tipo).sort(), ["mascota_alimento", "mascota_cuidado"]);
  assert.ok(!JSON.stringify(push).includes("monto"));
  const inicio = pendientesDe(d, HOY, true);
  assert.equal(inicio.length, 3);
  assert.deepEqual(semanaDeMascotas(d, HOY).map((r) => r.valor), ["1 cuidado", "1"]);
  assert.equal(avisosMascotas.tipos.length, 2);
});
