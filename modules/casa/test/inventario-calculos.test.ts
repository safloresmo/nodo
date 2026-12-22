import assert from "node:assert/strict";
import { test } from "node:test";
import { buscarEnInventario, costoPorMes, estadoDeGarantia, gastadoEn, mesesEntre, proponerLigas, terminaEn, tiempoDeUso, tipoDe, totales, type Cosa } from "../src/inventario-calculos.ts";
import { vencimientoDeGarantia } from "../src/calculos.ts";

const cosa = (nombre: string, extra: Partial<Cosa> = {}): Cosa => ({ id: nombre, version: 1, nombre, cuarto: "Cocina", tipo: null, costo: null, compra_el: null, tienda: null, modelo: null, serie: null, garantia: null, estado: "Tengo", salio_el: null, vendida_en: null, deseado: null, nota: null, ...extra });

test("el total es lo que costó: lo sin precio no suma y se cuenta; lo dado o vendido no entra", () => {
  const t = totales([cosa("a", { costo: 1_600_000 }), cosa("b", { costo: 800_000 }), cosa("c"), cosa("d", { costo: 500_000, estado: "Vendida" }), cosa("e", { cuarto: "Sala", costo: 3_000_000 })]);
  assert.equal(t.total, 5_400_000);
  assert.equal(t.cosas, 4);
  assert.equal(t.sin_precio, 1);
  assert.deepEqual(t.cuartos.map((c) => [c.cuarto, c.cosas, c.total, c.sin_precio]), [["Sala", 1, 3_000_000, 0], ["Cocina", 3, 2_400_000, 1]]);
});

test("un cuarto con quehaceres y sin cosas sale con cero; sin ninguna cosa no hay cuartos", () => {
  assert.deepEqual(totales([], ["Patio"]).cuartos, [{ cuarto: "Patio", cosas: 0, total: 0, sin_precio: 0 }]);
  assert.deepEqual(totales([]).cuartos, []);
});

test("garantía por meses: del 31 de enero más un mes es el último día de febrero; los meses de 28 a 31 días cuadran", () => {
  assert.equal(vencimientoDeGarantia("2025-01-31", 1), "2025-02-28");
  assert.equal(vencimientoDeGarantia("2024-01-31", 1), "2024-02-29");
  assert.equal(vencimientoDeGarantia("2025-03-10", 24), "2027-03-10");
  assert.equal(vencimientoDeGarantia("2025-08-31", 6), "2026-02-28");
  assert.equal(mesesEntre("2025-01-31", "2025-02-28"), 1);
  assert.equal(mesesEntre("2025-01-15", "2025-02-14"), 0);
  assert.equal(mesesEntre("2025-03-10", "2027-03-10"), 24);
});

test("estado de la garantía: días que faltan, avance, aviso y vencida", () => {
  const g = { id: "v", concepto: "x", fecha: "2027-03-10", hecho: false, compra_el: "2025-03-10", garantia_meses: 24, aviso_dias: 30 };
  const e = estadoDeGarantia(g, null, "2025-12-22");
  assert.equal(e.estado, "vigente");
  assert.equal(e.dias, 443);
  assert.equal(e.meses, 24);
  assert.equal(e.avisa_el, "2027-02-08");
  assert.equal(e.dias_total, 730);
  assert.equal(e.dias_pasados, 287);
  assert.equal(e.avance, 39.3);
  assert.equal(estadoDeGarantia(g, null, "2027-03-11").estado, "vencida");
  assert.equal(estadoDeGarantia(g, null, "2027-03-10").estado, "vigente", "el último día aún cuenta");
  assert.equal(estadoDeGarantia({ ...g, hecho: true }, null, "2025-12-22").estado, "cumplida");
  assert.equal(estadoDeGarantia(null, null, "2025-12-22").estado, "sin");
  // por fecha, sin meses: se deducen de la compra de la cosa
  const porFecha = estadoDeGarantia({ ...g, compra_el: null, garantia_meses: null }, "2025-03-10", "2025-12-22");
  assert.equal(porFecha.meses, 24);
  assert.equal(estadoDeGarantia({ ...g, compra_el: null, garantia_meses: null }, null, "2025-12-22").avance, null);
});

test("tiempo de uso y costo por mes", () => {
  assert.equal(tiempoDeUso("2025-03-10", "2026-12-22")?.texto, "1 año y 9 meses");
  assert.equal(tiempoDeUso("2026-06-10", "2026-09-10")?.texto, "3 meses");
  assert.equal(tiempoDeUso("2024-12-22", "2026-12-22")?.texto, "2 años");
  assert.equal(tiempoDeUso("2026-12-01", "2026-12-22")?.texto, "menos de un mes");
  assert.equal(tiempoDeUso(null, "2026-12-22"), null);
  assert.equal(tiempoDeUso("2027-01-01", "2026-12-22"), null);
  assert.equal(costoPorMes(1_650_000, 21), 78_571);
  assert.equal(costoPorMes(1_650_000, null), null);
  assert.equal(costoPorMes(0, 5), null);
  assert.equal(costoPorMes(100_000, 0), 100_000);
  assert.deepEqual(gastadoEn({ costo: 1_600_000 }, [{ costo: 50_000 }, { costo: null }]), { total: 1_650_000, compra: 1_600_000, arreglos: 50_000, sin_precio: false });
  assert.equal(gastadoEn({ costo: null }, []).sin_precio, true);
  assert.equal(terminaEn("RF-20-4060"), "4060");
  assert.equal(terminaEn("  "), null);
});

test("el dibujo sale del tipo o, si no, del nombre", () => {
  assert.equal(tipoDe("Mi refri", null), "Refrigerador");
  assert.equal(tipoDe("Cafetera de goteo", null), "Cafetera");
  assert.equal(tipoDe("Cosa rara", null), "Otro");
  for (const [n, t] of [["Lavadora LG", "Lavadora"], ["Cama king", "Cama"], ["Sillón de piel", "Sillón"], ["Laptop de trabajo", "Computadora"], ["Taladro", "Herramienta"], ["Bici de ruta", "Bicicleta"]] as const) assert.equal(tipoDe(n, null), t, n);
  assert.equal(tipoDe("Cosa rara", "Mesa"), "Mesa");
});

test("proponer ligas solo sugiere garantías sin liga que se parecen; nunca una ya ligada", () => {
  const cosas = [cosa("Licuadora"), cosa("Estufa", { garantia: "v2" }), cosa("Cafetera")];
  const venc = [
    { id: "v1", concepto: "Garantía licuadora", fecha: "2027-01-15", hecho: false, compra_el: null, garantia_meses: null, aviso_dias: null, tipo: "Garantía" },
    { id: "v2", concepto: "Garantía estufa", fecha: "2027-01-15", hecho: false, compra_el: null, garantia_meses: null, aviso_dias: null, tipo: "Garantía" },
    { id: "v3", concepto: "Servicio del boiler", fecha: "2027-01-15", hecho: false, compra_el: null, garantia_meses: null, aviso_dias: null, tipo: "Mantenimiento" },
    { id: "v4", concepto: "Cafetera", fecha: "2027-01-15", hecho: true, compra_el: null, garantia_meses: null, aviso_dias: null, tipo: "Garantía" },
  ];
  assert.deepEqual(proponerLigas(cosas, venc).map((p) => [p.nombre, p.vencimiento]), [["Licuadora", "v1"]]);
});

test("buscar: por cosa, por lo que dice el recibo o el manual, sin acentos ni mayúsculas, y no encuentra papeles de otra cosa", () => {
  const cosas = [cosa("Cafetera", { tienda: "Casa Hogar" }), cosa("Mesa de café", { cuarto: "Sala" }), cosa("Estufa")];
  const papeles = [
    { id: "p1", version: 1, cosa: "Cafetera", tipo: "Recibo", fecha: null, texto: "cafetera de filtro, 22 de junio de 2026", enlace: null },
    { id: "p2", version: 1, cosa: "Estufa", tipo: "Manual", fecha: null, texto: null, enlace: "https://marca.example/manual" },
    { id: "p3", version: 1, cosa: "Fantasma", tipo: "Recibo", fecha: null, texto: "café", enlace: null },
  ];
  const h = buscarEnInventario("CAFÉ", cosas, papeles);
  assert.deepEqual(h.map((x) => [x.tipo, x.titulo]), [["cosa", "Cafetera"], ["cosa", "Mesa de café"], ["papel", "Recibo de Cafetera"]]);
  assert.deepEqual(buscarEnInventario("manual", cosas, papeles).map((x) => x.titulo), ["Manual de Estufa"]);
  assert.deepEqual(buscarEnInventario("casa hogar cafetera", cosas, papeles).map((x) => x.titulo), ["Cafetera"]);
  assert.deepEqual(buscarEnInventario("   ", cosas, papeles), []);
  assert.deepEqual(buscarEnInventario("zzz", cosas, papeles), []);
});
