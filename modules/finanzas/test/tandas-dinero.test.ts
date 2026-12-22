import assert from "node:assert/strict";
import { test } from "node:test";
import type { Datos, Movimiento, Reg } from "../src/leer.ts";
import { puedesGastar } from "../src/puedes-gastar.ts";
import { calcularResumen, paraBloques } from "../src/resumen.ts";
import { dineroPorDia, proximosMovimientos } from "../src/series.ts";
import { saldoPorDia } from "../src/saldo-por-dia.ts";
import { estrategiaDeDeudas } from "../src/plan-deudas.ts";
import { validarFinanzas } from "../src/validar.ts";

// El dinero de una tanda no es ingreso ni gasto: se aparta y regresa. Cada paso se prueba contra lo que importa: patrimonio, gasto del mes,
// ingreso del mes y dinero libre, antes y después de poner, cobrar, juntar de otros, entregar y deshacer.

const HOY = "2026-12-13";
const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const cuenta = (id: string, clase: string) => reg(id, { nombre: id, clase, moneda: "MXN", banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null } as never);
const mov = (id: string, c: string, fecha: string, importe: number, clase: Movimiento["clase"], operacion: string | null = null) =>
  reg(id, { cuenta: c, fecha, importe, moneda: "MXN", clase, concepto: "x", operacion, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null });
const datos = (parte: Partial<Datos>): Datos => ({ area: "a", colecciones: {}, cuentas: [], movimientos: [], cuotas: [], categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], ...parte });

const tanda = (rol: "participo" | "organizo") => reg("t", { nombre: "Oficina", rol, aportacion: 100_000, frecuencia: "mensual", primera_fecha: "2027-01-31", cuenta: "T", organiza: null, cuenta_pago: "B" });
const lugares = ["Ana", "Beto", "Cata", "Tú", "Elsa", "Fer", "Gil", "Hugo", "Iván", "Jara"].map((nombre, i) => reg(`l${i + 1}`, { tanda: "t", nombre, numero: i + 1, tuyo: nombre === "Tú", entregado: null, entregado_monto: null }));
const traspaso = (op: string, de: string, a: string, monto: number) => [mov(`${op}-1`, de, HOY, -monto, "traspaso", op), mov(`${op}-2`, a, HOY, monto, "traspaso", op)];
const SALDO = mov("s", "B", "2026-11-01", 5_000_000, "saldo_inicial");

/** Lo que el dueño mira: patrimonio, gasto del mes, ingreso del mes, dinero libre y «puedes gastar». */
function mirar(d: Datos) {
  const r = calcularResumen(d, HOY);
  const t = r.por_moneda.MXN!;
  const libre = (paraBloques(r, d)("patrimonio_libre") as { cifra: { valor: number } }).cifra.valor;
  return { neto: t.neto, gasto: t.gasto_mes, ingreso: t.ingreso_mes, libre, a_favor: t.a_favor, deuda: t.deuda, puedes: r.puedes_gastar!.puedes, disponible: t.disponible };
}

test("participas: lo que pones es dinero que te deben, lo que cobras no es ingreso y lo que falta es deuda; el patrimonio no se mueve", () => {
  const base = (movs: Reg<Movimiento>[]) => datos({ cuentas: [cuenta("B", "corriente"), cuenta("T", "prestamo")], movimientos: [SALDO, ...movs], tandas: [tanda("participo")] as never, tanda_lugares: lugares as never });
  const antes = mirar(base([]));
  assert.deepEqual([antes.neto, antes.gasto, antes.ingreso, antes.libre], [5_000_000, 0, 0, 5_000_000]);

  // pones cuatro veces $1,000: el dinero sale de tu cuenta pero sigue siendo tuyo (te lo deben)
  const puse = [...traspaso("p1", "B", "T", 100_000), ...traspaso("p2", "B", "T", 100_000), ...traspaso("p3", "B", "T", 100_000), ...traspaso("p4", "B", "T", 100_000)];
  const poniendo = mirar(base(puse));
  assert.equal(poniendo.neto, 5_000_000, "poner no baja el patrimonio");
  assert.equal(poniendo.gasto, 0, "poner no es gasto");
  assert.equal(poniendo.ingreso, 0);
  assert.equal(poniendo.a_favor, 400_000, "antes de cobrar, lo puesto es dinero que te deben");
  assert.equal(poniendo.deuda, 0);
  assert.equal(poniendo.libre, 4_600_000, "lo puesto ya no es dinero libre");

  // cobras $10,000: no es ingreso ni sueldo; lo que falta por poner es deuda y no es dinero libre
  const cobre = [...puse, ...traspaso("c", "T", "B", 1_000_000)];
  const cobrando = mirar(base(cobre));
  assert.equal(cobrando.neto, 5_000_000, "cobrar no sube el patrimonio");
  assert.equal(cobrando.ingreso, 0, "cobrar no es ingreso ganado");
  assert.equal(cobrando.gasto, 0);
  assert.equal(cobrando.a_favor, 0);
  assert.equal(cobrando.deuda, 600_000, "después de cobrar, lo que falta por poner es deuda");
  assert.equal(cobrando.disponible, 5_000_000 - 400_000 + 1_000_000);
  assert.equal(cobrando.libre, 5_000_000 - 400_000 + 1_000_000 - 600_000, "libre = disponible − deuda: lo cobrado no se puede gastar");

  // pones los seis pagos que faltaban: la deuda se paga y todo regresa
  const fin = [...cobre, ...[5, 6, 7, 8, 9, 10].flatMap((k) => traspaso(`p${k}`, "B", "T", 100_000))];
  const terminada = mirar(base(fin));
  assert.deepEqual([terminada.neto, terminada.gasto, terminada.ingreso, terminada.libre, terminada.deuda, terminada.a_favor], [5_000_000, 0, 0, 5_000_000, 0, 0]);

  // deshacer el cobro (sus dos lados se archivan juntos): vuelve a «poniendo»
  assert.deepEqual(mirar(base(puse)), poniendo);
});

test("organizas: lo que juntas de otros pasa por tu cuenta pero no suma a tu patrimonio ni a tu dinero libre ni a lo que puedes gastar", () => {
  const base = (movs: Reg<Movimiento>[]) => datos({ cuentas: [cuenta("B", "corriente"), cuenta("T", "prestamo")], movimientos: [SALDO, ...movs], tandas: [tanda("organizo")] as never, tanda_lugares: lugares as never });
  const antes = mirar(base([]));
  // te pagan cuatro personas: el dinero entra a tu cuenta, contra la tanda
  const juntado = [...traspaso("r1", "T", "B", 100_000), ...traspaso("r2", "T", "B", 100_000), ...traspaso("r3", "T", "B", 100_000), ...traspaso("r4", "T", "B", 100_000)];
  const juntando = mirar(base(juntado));
  assert.equal(juntando.disponible, antes.disponible + 400_000, "el dinero está en tu cuenta");
  assert.equal(juntando.neto, antes.neto, "no suma a tu patrimonio");
  assert.equal(juntando.libre, antes.libre, "no suma a tu dinero libre");
  assert.equal(juntando.puedes, antes.puedes, "no suma a lo que puedes gastar");
  assert.equal(juntando.ingreso, 0, "no es ingreso");
  assert.equal(juntando.gasto, 0);
  assert.equal(juntando.deuda, 400_000, "lo guardas de otros: lo debes a la tanda");

  // entregas lo reunido a quien le toca: sale de tu cuenta y la tanda queda en paz
  const entregado = [...juntado, ...traspaso("e", "B", "T", 400_000)];
  const entregando = mirar(base(entregado));
  assert.deepEqual([entregando.neto, entregando.libre, entregando.puedes, entregando.gasto, entregando.ingreso], [antes.neto, antes.libre, antes.puedes, 0, 0]);
  assert.equal(entregando.deuda, 0);

  // deshacer la entrega: vuelve a lo juntado
  assert.deepEqual(mirar(base(juntado)), juntando);
});

test("tu turno es una entrada esperada en «lo que viene», sin ser ingreso ni el próximo ingreso de «puedes gastar»", () => {
  const d = datos({ cuentas: [cuenta("B", "corriente"), cuenta("T", "prestamo")], movimientos: [SALDO], tandas: [tanda("participo")] as never, tanda_lugares: lugares as never });
  const prox = proximosMovimientos(d, HOY, 200);
  const cobro = prox.find((p) => /tu turno/.test(p.concepto))!;
  assert.match(cobro.concepto, /entrada esperada/);
  assert.equal(cobro.monto, 1_000_000);
  assert.equal(cobro.fecha, "2027-04-30", "el turno 4 de una tanda mensual que empieza el 31 de enero");
  // los pagos que faltan salen como pagos, con su día
  assert.ok(prox.some((p) => p.concepto === "Tanda Oficina" && p.monto === -100_000 && p.fecha === "2027-01-31"));
  const pg = puedesGastar(d, HOY)!;
  assert.equal(pg.proximo_ingreso, null, "un turno por cobrar no es el próximo ingreso");
  assert.equal(calcularResumen(d, HOY).por_moneda.MXN!.ingreso_mes, 0);
  // la proyección de dinero no cuenta el cobro: solo baja con los pagos
  const dias = dineroPorDia(d, HOY, 200);
  assert.ok(dias.at(-1)!.valor < dias[0]!.valor);
  assert.ok(saldoPorDia(d, HOY));
});

test("la cuenta de la tanda no entra al plan de deudas ni a «Deudas», ni da avisos de saldo a favor", () => {
  const d = datos({ cuentas: [cuenta("B", "corriente"), cuenta("T", "prestamo")], movimientos: [SALDO, ...traspaso("c", "T", "B", 300_000)], tandas: [tanda("participo")] as never, tanda_lugares: lugares as never });
  assert.equal(estrategiaDeDeudas(d, HOY, "avalancha", 100_000).sin_deudas, true);
  assert.deepEqual(validarFinanzas(d).filter((h) => /«T»/.test(h.mensaje)), []);
  const r = calcularResumen(d, HOY);
  assert.equal(r.cuentas.find((c) => c.cuenta === "T")!.tanda, true);
  assert.equal(r.por_moneda.MXN!.deuda, 300_000, "sí cuenta en lo que debes: el patrimonio lo dice completo");
});

test("poner tu parte de una tanda no baja el patrimonio proyectado: el pago va contra la cuenta de la tanda", async () => {
  const { proyectar } = await import("../src/planeacion.ts");
  const { entradaDeProyeccion } = await import("../src/series.ts");
  const d = datos({ cuentas: [cuenta("B", "corriente"), cuenta("T", "prestamo")], movimientos: [SALDO], tandas: [tanda("participo")] as never, tanda_lugares: lugares as never });
  const p = proyectar(entradaDeProyeccion(d, HOY, 12));
  assert.ok(p.eventos.some((e) => e.tipo === "tanda"));
  const total = (mes: number) => p.cuentas.filter((c) => ["B", "T"].includes(c.cuenta)).reduce((a, c) => a + c.meses[mes]!.saldo, 0);
  // los tres meses con pagos: el dinero que sale de B entra a T, y la suma no cambia
  for (const k of [0, 1, 2, 3, 4]) assert.equal(total(k), 5_000_000, `mes ${k}`);
  assert.ok(p.cuentas.find((c) => c.cuenta === "B")!.meses.at(-1)!.saldo < 5_000_000, "la cuenta sí baja");
});

test("quien participa no tiene terminada la tanda mientras le falte poner o cobrar, aunque ya haya pasado el día del último turno", () => {
  const futuro = "2028-01-01";
  const d = datos({ cuentas: [cuenta("B", "corriente"), cuenta("T", "prestamo")], movimientos: [SALDO], tandas: [tanda("participo")] as never, tanda_lugares: lugares as never });
  assert.equal(calcularResumen(d, futuro).vence.filter((v) => v.tipo === "tanda").length, 10 - 0, "los 10 pagos pendientes siguen en «Lo que vence»");
});
