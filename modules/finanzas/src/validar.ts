import { cuentasDeTanda } from "./tandas-datos.ts";
import { centsToPesos } from "@nodo/core";
import { cargoVigente } from "./calculos.ts";
import { amortizar, primerPago } from "./planeacion.ts";
import { type Datos, saldoDe } from "./leer.ts";

const COMUNES = new Set(["transferencia", "recibida", "enviada", "abono", "pago", "cuenta", "deposito", "spei", "compra"]);
const palabras = (t: string) =>
  new Set(t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\([^)]*\)/g, " ").split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !COMUNES.has(w)));

/** Dos conceptos del mismo día e importe son un posible repetido salvo que nombren contrapartes distintas: sin palabra significativa en común y ambos con alguna. */
export function conceptosParecidos(a: string, b: string): boolean {
  const x = palabras(a);
  const y = palabras(b);
  if (!a.trim() || !b.trim()) return true;
  return [...x].some((w) => y.has(w)) || x.size === 0 || y.size === 0;
}

// «Ajuste…» al inicio o «ajuste de saldo» en cualquier parte; un cargo como «ajuste de plan» o un rendimiento que menciona el saldo no lo es
const AJUSTE = /^\s*(ajuste|cuadre)\b|\bajuste de saldo\b|\bcuadrar\b/i;

export interface Hallazgo {
  nivel: "error" | "aviso";
  mensaje: string;
  registro?: string;
}

/**
 * Lo que la base no impone y conviene mirar. Lo que sí impone (saldos, operaciones, monedas) no puede fallar
 * aquí; si fallara, sería un error de verdad y se reporta como tal.
 */
export function validarFinanzas(datos: Datos): Hallazgo[] {
  const h: Hallazgo[] = [];
  const cuenta = new Map(datos.cuentas.map((c) => [c.id, c]));
  const categoria = new Map(datos.categorias.map((c) => [c.id, c]));

  const deTanda = cuentasDeTanda(datos);
  for (const c of datos.cuentas) {
    if (deTanda.has(c.id)) continue; // su saldo a favor o en contra es lo normal de una tanda
    const saldo = saldoDe(datos, c.id);
    if (c.d.clase === "credito" || c.d.clase === "prestamo") {
      if (saldo > 0) h.push({ nivel: "aviso", registro: c.id, mensaje: `«${c.d.nombre}» tiene saldo a favor (${centsToPesos(saldo)}): se pagó de más o se deshizo una compra ya pagada` });
      if (c.d.clase === "credito" && (!c.d.dia_corte || !c.d.dia_pago)) h.push({ nivel: "aviso", registro: c.id, mensaje: `«${c.d.nombre}» no tiene día de corte o de pago: no se pueden calcular sus compras a meses ni su estado de cuenta` });
      if (saldo < 0 && c.d.pago_minimo && c.d.tasa && amortizar(-saldo, c.d.tasa, c.d.pago_minimo, primerPago(c.d.dia_pago, "2000-01-01"), c.d.dia_pago).sin_fin) h.push({ nivel: "aviso", registro: c.id, mensaje: `Si solo pagas el mínimo de «${c.d.nombre}» (${centsToPesos(c.d.pago_minimo)}), no alcanza ni para el interés: la deuda nunca baja` });
      if (c.d.clase === "credito" && c.d.limite && -saldo > c.d.limite) h.push({ nivel: "aviso", registro: c.id, mensaje: `«${c.d.nombre}» debe más que su límite de crédito` });
    } else if (saldo < 0 && c.d.clase !== "inversion" && c.d.clase !== "retiro") {
      h.push({ nivel: "aviso", registro: c.id, mensaje: `«${c.d.nombre}» tiene saldo negativo: ¿falta un saldo inicial o un ingreso?` });
    }
  }

  const grupos = new Map<string, Datos["movimientos"]>();
  const traspasos = new Map<string, Datos["movimientos"]>();
  for (const m of datos.movimientos) {
    const { clase, importe, cuenta: cid, categoria: cat } = m.d;
    if ((clase === "gasto" || clase === "compra_meses") && importe > 0) h.push({ nivel: "aviso", registro: m.id, mensaje: `el ${clase} «${m.d.concepto}» suma en vez de restar` });
    if ((clase === "ingreso" || clase === "reembolso") && importe < 0) h.push({ nivel: "aviso", registro: m.id, mensaje: `el ${clase} «${m.d.concepto}» resta en vez de sumar` });
    if (!cuenta.has(cid)) h.push({ nivel: "error", registro: m.id, mensaje: `«${m.d.concepto}» apunta a una cuenta archivada` });
    if (cat) {
      const c = categoria.get(cat);
      if (!c) h.push({ nivel: "error", registro: m.id, mensaje: `«${m.d.concepto}» apunta a una categoría archivada` });
      else if (c.d.tipo === "ingreso" && (clase === "gasto" || clase === "compra_meses")) h.push({ nivel: "aviso", registro: m.id, mensaje: `el gasto «${m.d.concepto}» usa la categoría de ingreso «${c.d.nombre}»` });
      else if (c.d.tipo === "gasto" && clase === "ingreso") h.push({ nivel: "aviso", registro: m.id, mensaje: `el ingreso «${m.d.concepto}» usa la categoría de gasto «${c.d.nombre}»` });
    }
    if (clase === "gasto" || clase === "ingreso" || clase === "reembolso") {
      const k = `${cid}|${clase}|${importe}|${m.d.fecha}`;
      grupos.set(k, [...(grupos.get(k) ?? []), m]);
    }
    if (clase === "traspaso") {
      const k = `${cid}|${importe}|${m.d.fecha}`;
      traspasos.set(k, [...(traspasos.get(k) ?? []), m]);
    }
    // un ajuste contra el banco no es gasto ni ingreso: con clase «gasto» infla lo gastado del mes
    if ((clase === "gasto" || clase === "ingreso") && AJUSTE.test(m.d.concepto)) h.push({ nivel: "aviso", registro: m.id, mensaje: `«${m.d.concepto}» parece un ajuste de saldo pero está como ${clase}: cuenta en lo ${clase === "gasto" ? "gastado" : "ganado"} del mes. Para cuadrar con el banco usa «Cuadrar con el banco», que lo guarda como ajuste` });
  }

  // dos traspasos del mismo día, importe y cuenta, en operaciones distintas: puede ser el mismo dinero anotado dos veces
  const vistos = new Set<string>();
  for (const g of traspasos.values()) {
    const ops = [...new Set(g.map((m) => m.d.operacion ?? m.id))].sort();
    if (ops.length < 2 || vistos.has(ops.join("|"))) continue;
    vistos.add(ops.join("|"));
    const lista = g.map((m) => `«${m.d.concepto}» (id ${m.id})`).join(" y ");
    h.push({ nivel: "aviso", registro: g[1]!.id, mensaje: `posibles traspasos repetidos en «${cuenta.get(g[0]!.d.cuenta)?.d.nombre ?? "una cuenta"}» el ${g[0]!.d.fecha} por ${centsToPesos(Math.abs(g[0]!.d.importe))}: ${lista}. Si es el mismo dinero anotado dos veces, «deshacer» quita los dos lados del que sobra` });
  }

  // solo detecta: quien revisa decide si sobra uno y lo quita con «deshacer»
  for (let g of grupos.values()) {
    // un grupo de varios se reparte en los que sí se parecen a alguno (por palabra común)
    g = g.filter((m) => g.some((o) => o !== m && conceptosParecidos(m.d.concepto, o.d.concepto)));
    if (g.length < 2) continue;
    const lista = g.map((m) => `«${m.d.concepto}» (${m.d.fecha}, ${centsToPesos(m.d.importe)}, id ${m.id})`).join(" y ");
    h.push({ nivel: "aviso", registro: g[1]!.id, mensaje: `posibles repetidos en «${cuenta.get(g[0]!.d.cuenta)?.d.nombre ?? "una cuenta"}»: ${lista}. Revisa y, si sobra uno, usa «deshacer»` });
  }

  // las cuotas sin compra viva las impide la base; las de una cuenta archivada, no
  for (const q of datos.cuotas) if (!cuenta.has(q.d.cuenta)) h.push({ nivel: "error", registro: q.id, mensaje: "una cuota apunta a una cuenta archivada" });
  for (const v of datos.valuaciones) {
    const c = cuenta.get(v.d.cuenta);
    if (!c) h.push({ nivel: "error", registro: v.id, mensaje: "un valor de inversión apunta a una cuenta archivada" });
    else if (c.d.moneda !== v.d.moneda) h.push({ nivel: "aviso", registro: v.id, mensaje: `un valor de «${c.d.nombre}» está en ${v.d.moneda} y la cuenta es ${c.d.moneda}: no se toma` });
  }
  for (const m of datos.movimientos) if (m.d.fuente && m.d.clase !== "ingreso") h.push({ nivel: "aviso", registro: m.id, mensaje: `«${m.d.concepto}» dice cumplir un ingreso recurrente pero es ${m.d.clase}` });
  for (const i of datos.ingresos_recurrentes) if (["activo", "estimado"].includes(i.d.estado ?? "activo")) {
    if (!i.d.monto) h.push({ nivel: "aviso", registro: i.id, mensaje: `el ingreso «${i.d.nombre}» no tiene monto: no entra a las proyecciones` });
    else if (!i.d.cuenta) h.push({ nivel: "aviso", registro: i.id, mensaje: `el ingreso «${i.d.nombre}» no tiene cuenta: cuenta en lo que se espera cobrar, pero no sube el saldo de ninguna cuenta ni se podrá registrar` });
  }
  for (const r of datos.recurrentes) if (cargoVigente(r.d) && (!r.d.monto || !r.d.cuenta)) h.push({ nivel: "aviso", registro: r.id, mensaje: `el cargo fijo «${r.d.nombre}» no tiene monto o cuenta: no se podrá registrar` });
  return h;
}
