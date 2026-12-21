import assert from "node:assert/strict";
import { test } from "node:test";
import { cargosRepetidos, comercioNormalizado } from "../src/cargos-repetidos.ts";
import type { Datos, Movimiento, Reg } from "../src/leer.ts";
import { calcularResumen } from "../src/resumen.ts";

const HOY = "2026-12-20";
const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const gasto = (id: string, concepto: string, fecha: string, centavos: number) => reg(id, { cuenta: "C", fecha, importe: -centavos, moneda: "MXN", clase: "gasto" as Movimiento["clase"], concepto, operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null });
const fijo = (nombre: string, estado = "activo") => reg("r", { nombre, monto: 19_900, moneda: "MXN", frecuencia: "mensual" as const, dia: null, siguiente_fecha: "2027-01-10", cuenta: "C", categoria: null, estado });
function datos(movs: Reg<Movimiento>[], recurrentes: Datos["recurrentes"] = []): Datos {
  return { area: "a", colecciones: {}, cuentas: [], movimientos: movs, cuotas: [], categorias: [], recurrentes, metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [] };
}
// tres meses seguidos de 199.00, con el comercio escrito distinto cada vez
const netflix = () => [gasto("1", "NETFLIX.COM 1234", "2026-10-10", 19_900), gasto("2", "Netflix com", "2026-11-09", 19_900), gasto("3", "netflix.com", "2026-12-10", 19_900)];

test("el comercio se normaliza sin mayúsculas, acentos, números ni signos", () => {
  assert.equal(comercioNormalizado("CAFÉ  Ñandú #12"), "cafe nandu");
  assert.equal(comercioNormalizado("NETFLIX.COM 1234"), "netflix com");
});

test("se repite: tres cargos iguales a un mes de distancia, con lo que sumaría al mes y su siguiente fecha", () => {
  const r = cargosRepetidos(datos(netflix()), HOY);
  assert.equal(r.parecen_fijos.length, 1);
  assert.deepEqual([r.parecen_fijos[0]!.veces, r.parecen_fijos[0]!.monto, r.parecen_fijos[0]!.siguiente_fecha, r.parecen_fijos[0]!.cuenta], [3, 19_900, "2027-01-10", "C"]);
  assert.equal(r.total_mes, 19_900);
});

test("varía hasta 10 % y cuenta; más de 10 % no", () => {
  const con = (ultimo: number) => [gasto("1", "Spotify", "2026-10-05", 10_000), gasto("2", "Spotify", "2026-11-05", 10_500), gasto("3", "Spotify", "2026-12-05", ultimo)];
  assert.equal(cargosRepetidos(datos(con(10_900)), HOY).parecen_fijos.length, 1);
  assert.equal(cargosRepetidos(datos(con(12_000)), HOY).parecen_fijos.length, 0); // 10,000 a 12,000 es 16.7 % del mayor
});

test("solo dos veces, o con una separación que no es mensual, no se sugiere", () => {
  assert.equal(cargosRepetidos(datos(netflix().slice(1)), HOY).parecen_fijos.length, 0);
  const quincenal = [gasto("1", "Café", "2026-11-26", 5_000), gasto("2", "Café", "2026-12-10", 5_000), gasto("3", "Café", "2026-12-24", 5_000)];
  assert.equal(cargosRepetidos(datos(quincenal), "2026-12-25").parecen_fijos.length, 0);
});

test("uno que dejó de cobrarse hace más de 45 días ya no se sugiere", () => {
  assert.equal(cargosRepetidos(datos(netflix()), "2027-02-01").parecen_fijos.length, 0);
});

test("ya es recurrente: no se sugiere, aunque se llame distinto o esté pausado", () => {
  assert.equal(cargosRepetidos(datos(netflix(), [fijo("Netflix")]), HOY).parecen_fijos.length, 0);
  assert.equal(cargosRepetidos(datos(netflix(), [fijo("Netflix", "pausado")]), HOY).parecen_fijos.length, 0);
  assert.equal(cargosRepetidos(datos(netflix(), [fijo("Gimnasio")]), HOY).parecen_fijos.length, 1);
});

test("un recurrente subió de precio frente al cargo anterior (5 % o más)", () => {
  const sube = [gasto("1", "Netflix", "2026-11-10", 19_900), gasto("2", "Netflix", "2026-12-10", 24_900)];
  const r = cargosRepetidos(datos(sube, [fijo("Netflix")]), HOY);
  assert.deepEqual(r.subieron.map((s) => [s.nombre, s.antes, s.ahora]), [["Netflix", 19_900, 24_900]]);
  assert.equal(cargosRepetidos(datos([gasto("1", "Netflix", "2026-11-10", 19_900), gasto("2", "Netflix", "2026-12-10", 20_000)], [fijo("Netflix")]), HOY).subieron.length, 0);
  assert.equal(cargosRepetidos(datos(sube.reverse().map((g, i) => ({ ...g, d: { ...g.d, fecha: i ? "2026-12-10" : "2026-11-10" } })), [fijo("Netflix")]), HOY).subieron.length, 0); // bajó
});

test("el resumen lo trae", () => {
  assert.equal(calcularResumen(datos(netflix()), HOY).cargos_repetidos.parecen_fijos.length, 1);
});
