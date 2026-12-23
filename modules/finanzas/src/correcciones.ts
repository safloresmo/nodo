import { randomUUID } from "node:crypto";
import { DomainError, isCalendarDate, movementFingerprint } from "@nodo/core";
import { applyChange } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { fechaDePago, mesDe } from "./calculos.ts";
import { alta, area, centavos, centavosOCero, delArea, id, motivo, movimiento, pesos } from "./comun.ts";
import { type Datos, type Movimiento, type Reg, categoriaDe, hoyDe, leer } from "./leer.ts";

// Corregir lo ya registrado sin tocar el dinero: el texto y la fecha de un movimiento, y el monto o la fecha de una cuota.
// Lo mismo que el resto de Finanzas: por la puerta de siempre (applyChange), con motivo, versión y libro, y todo en un lote
// que «deshacer_operacion» (con «lote») deshace entero.

const fechaNueva = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD");

const campos = {
  concepto: z.string().trim().min(1).max(200).optional().describe("El texto nuevo del movimiento."),
  procedencia: z.string().trim().min(1).max(80).nullable().optional().describe("De dónde vino el dinero (ganado, rendimiento…): sirve para agrupar ingresos. null la quita."),
  fecha: fechaNueva.optional().describe("AAAA-MM-DD. Mueve el movimiento de día: en un traspaso o un pago se mueven juntos los dos lados."),
  nota: z.string().trim().max(500).nullable().optional().describe("null la quita."),
};
type Cambios = { concepto?: string | undefined; procedencia?: string | null | undefined; fecha?: string | undefined; nota?: string | null | undefined };
const CLAVES = ["concepto", "procedencia", "fecha", "nota"] as const;
const traeCambios = (c: Cambios) => CLAVES.some((k) => c[k] !== undefined);

const entradaDeCorregir = z
  .strictObject({
    area,
    movimiento: id.optional().describe("El movimiento que corriges. Para varios a la vez usa «movimientos»."),
    version: z.number().int().optional().describe("La versión del movimiento que leíste."),
    ...campos,
    movimientos: z.array(z.strictObject({ movimiento: id, version: z.number().int(), ...campos })).min(1).max(500).optional().describe("Varios movimientos, cada uno con su versión y solo lo que cambia: todo o nada."),
    motivo,
    ...camposDeDinero,
  })
  .refine((e) => (e.movimientos ? e.movimiento === undefined && e.version === undefined && !traeCambios(e) : e.movimiento !== undefined && e.version !== undefined && traeCambios(e)), "manda «movimiento», «version» y lo que cambia, o «movimientos» con uno por movimiento; no los dos");

const entradaDeAjustar = z
  .strictObject({
    area,
    cuota: id,
    version: z.number().int().describe("La versión de la cuota que leíste."),
    monto: z.union([z.string(), z.number()]).optional().describe("El monto nuevo de la cuota, en pesos."),
    fecha: fechaNueva.optional().describe("La fecha de vencimiento nueva, AAAA-MM-DD."),
    motivo,
    ...camposDeDinero,
  })
  .refine((e) => e.monto !== undefined || e.fecha !== undefined, "manda «monto», «fecha» o los dos");

/** Cuánto se quita a cada cuota por vencer para absorber `diferencia`: partes iguales y el resto de centavos en la primera. */
export function repartirDiferencia(diferencia: number, cuantas: number): number[] {
  const base = Math.trunc(diferencia / cuantas);
  return Array.from({ length: cuantas }, (_, k) => (k === 0 ? diferencia - base * (cuantas - 1) : base));
}

type Objetivo = { reg: Reg<Movimiento>; cambios: Cambios; version: number; arrastrado: boolean };

const antes = (m: Movimiento, k: (typeof CLAVES)[number]) => m[k] ?? null;
const dif = (m: Movimiento, c: Cambios, k: (typeof CLAVES)[number]) => c[k] !== undefined && (c[k] ?? null) !== antes(m, k);

/** Lo que mover un movimiento de fecha cambia a su alrededor: se dice siempre, en el ensayo y al escribir. */
function efectosDeLaFecha(datos: Datos, o: Objetivo, hoy: string): string[] {
  const m = o.reg.d;
  const nueva = o.cambios.fecha!;
  const quien = `«${m.concepto}» (${m.fecha} → ${nueva})`;
  const avisos: string[] = [];
  if (mesDe(m.fecha) !== mesDe(nueva)) avisos.push(`${quien}: cambia de mes, del ${mesDe(m.fecha)} al ${mesDe(nueva)}; el gasto y el ingreso de cada mes se recalculan`);
  const cuenta = datos.cuentas.find((c) => c.id === m.cuenta)?.d;
  if (cuenta?.clase === "credito" && cuenta.dia_corte && cuenta.dia_pago) {
    const de = fechaDePago(m.fecha, cuenta.dia_corte, cuenta.dia_pago);
    const a = fechaDePago(nueva, cuenta.dia_corte, cuenta.dia_pago);
    if (de !== a) {
      const vencidos = [de, a].filter((pago) => pago < hoy);
      avisos.push(`${quien}: cruza un corte de «${cuenta.nombre}» y pasa del estado de cuenta que se paga el ${de} al del ${a}${vencidos.length ? `; el del ${vencidos.join(" y el del ")} ya venció y quizá ya está pagado` : ""}`);
    }
  }
  if (nueva > hoy) avisos.push(`${quien}: queda con fecha futura`);
  if (m.clase === "saldo_inicial") {
    const primero = datos.movimientos.filter((x) => x.d.cuenta === m.cuenta && x.d.clase !== "saldo_inicial").map((x) => x.d.fecha).sort()[0];
    if (primero && nueva > primero) avisos.push(`${quien}: el saldo inicial queda después de otros movimientos de la cuenta (desde el ${primero}) y los saldos por fecha cambian`);
  }
  return avisos;
}

export const accionesDeCorreccion: ActionDef[] = [
  defineAction({
    id: "finanzas.corregir_movimiento",
    descripcion:
      "Corrige el texto o la fecha de movimientos ya registrados: «concepto», «procedencia», «fecha» o «nota». No cambia el importe, la cuenta ni la clase (para eso, «deshacer_operacion» y registrar de nuevo), así que ningún saldo se mueve. Uno solo («movimiento», «version» y lo que cambia) o hasta 500 en «movimientos», todo o nada. Los dos lados de un traspaso o de un pago se mueven juntos de fecha, y una compra a meses no cambia de fecha (sus cuotas salen de ella). Con «prueba»: true responde lo que cambiaría y avisa si la fecha cambia de mes, cruza el corte de una tarjeta o deja un posible repetido. Responde un «lote»: con él, «deshacer_operacion» lo revierte.",
    permiso: "datos",
    prueba: true,
    porMinuto: 20,
    sobre: "movimientos",
    entrada: entradaDeCorregir,
    salida: z.object({
      lote: id.describe("Con este id se deshace todo: «deshacer_operacion» con «lote»."),
      corregidos: z.array(z.object({ movimiento: id, version: z.number().int().describe("La versión que quedó."), renglon: id, arrastrado: z.boolean().describe("true si se movió de fecha por ser el otro lado de una operación."), cambios: z.record(z.string(), z.object({ antes: z.unknown(), despues: z.unknown() })) })),
      sin_cambio: z.array(id).describe("Los que ya tenían esos valores: no se tocaron."),
      avisos: z.array(z.string()).describe("Lo que la fecha cambia a su alrededor: de mes, de estado de cuenta de una tarjeta, un posible repetido."),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, movimiento: e.registro, version: e.version, concepto: "Ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const pedidos = e.movimientos ?? [{ movimiento: e.movimiento!, version: e.version!, concepto: e.concepto, procedencia: e.procedencia, fecha: e.fecha, nota: e.nota }];
      const objetivos = new Map<string, Objetivo>();
      const sinCambio: string[] = [];
      for (const p of pedidos) {
        if (objetivos.has(p.movimiento) || sinCambio.includes(p.movimiento)) throw new DomainError("invalido", "un movimiento aparece dos veces: manda un solo cambio por movimiento");
        if (!traeCambios(p)) throw new DomainError("invalido", `el movimiento ${p.movimiento} no trae ningún campo que cambiar`);
        const reg = datos.movimientos.find((m) => m.id === p.movimiento);
        if (!reg) throw new DomainError("no_existe", `el movimiento ${p.movimiento} no existe, está archivado o no es de esta área`);
        if (reg.d.clase === "ajuste" && ctx.keyId) throw new DomainError("sin_permiso", "un ajuste de saldo lo toca solo una persona: afirma que el banco tiene la razón");
        if (p.fecha !== undefined && reg.d.clase === "compra_meses" && p.fecha !== reg.d.fecha) throw new DomainError("invalido", `«${reg.d.concepto}» es una compra a meses: sus cuotas salen de su fecha. Mueve una cuota con «ajustar_cuota», o deshaz la compra con «deshacer_operacion» y regístrala de nuevo`);
        const cambios: Cambios = Object.fromEntries(CLAVES.filter((k) => dif(reg.d, p, k)).map((k) => [k, p[k]]));
        if (!traeCambios(cambios)) sinCambio.push(p.movimiento);
        else objetivos.set(p.movimiento, { reg, cambios, version: p.version, arrastrado: false });
      }

      // los lados de una operación llevan la misma fecha: mover uno es mover todos, o rechazarlo si se piden fechas distintas
      const fechaDeLaOperacion = new Map<string, string>();
      for (const p of pedidos) {
        const op = datos.movimientos.find((m) => m.id === p.movimiento)!.d.operacion;
        if (!op || p.fecha === undefined) continue;
        if (fechaDeLaOperacion.get(op) !== undefined && fechaDeLaOperacion.get(op) !== p.fecha) throw new DomainError("invalido", "los lados de una operación llevan la misma fecha: pediste dos fechas distintas para la misma");
        fechaDeLaOperacion.set(op, p.fecha);
      }
      for (const [op, nueva] of fechaDeLaOperacion) {
        for (const lado of datos.movimientos.filter((m) => m.d.operacion === op && m.d.fecha !== nueva)) {
          const ya = objetivos.get(lado.id);
          if (ya) ya.cambios.fecha = nueva;
          else {
            const k = sinCambio.indexOf(lado.id);
            if (k >= 0) sinCambio.splice(k, 1);
            const pedido = pedidos.find((p) => p.movimiento === lado.id);
            objetivos.set(lado.id, { reg: lado, cambios: { fecha: nueva }, version: pedido?.version ?? lado.version, arrastrado: !pedido });
          }
        }
      }

      const hoy = await hoyDe(ctx.tx);
      const avisos = [...objetivos.values()].filter((o) => o.cambios.fecha !== undefined && o.cambios.fecha !== o.reg.d.fecha).flatMap((o) => efectosDeLaFecha(datos, o, hoy));
      // un gasto o un ingreso que queda igual a otro de su cuenta (mismo día, importe y texto) parece repetido
      const huellaDe = (m: Movimiento, c: Cambios = {}) => ((m.clase === "gasto" || m.clase === "ingreso") && !m.operacion ? movementFingerprint({ date: c.fecha ?? m.fecha, cents: m.importe, concept: c.concepto ?? m.concepto }) : null);
      const cambiaLaHuella = (movimiento: string) => objetivos.get(movimiento)?.cambios.fecha !== undefined || objetivos.get(movimiento)?.cambios.concepto !== undefined;
      const vistas = new Map<string, string>();
      for (const m of datos.movimientos) {
        const f = huellaDe(m.d, objetivos.get(m.id)?.cambios);
        if (!f) continue;
        const clave = `${m.d.cuenta}|${f}`;
        const otro = vistas.get(clave);
        if (otro && (cambiaLaHuella(m.id) || cambiaLaHuella(otro))) avisos.push(`«${(objetivos.get(m.id) ?? objetivos.get(otro))!.cambios.concepto ?? m.d.concepto}» queda igual a otro movimiento de la misma cuenta el mismo día y por el mismo importe: ¿está repetido?`);
        vistas.set(clave, m.id);
      }

      const lote = randomUUID();
      const corregidos = [];
      for (const [movimiento, o] of objetivos) {
        const hecho = await applyChange(ctx.tx, { collectionId: datos.colecciones.movimientos!, recordId: movimiento, change: { kind: "update", patch: o.cambios as Record<string, unknown>, version: o.version }, reason: e.motivo, batch: lote });
        corregidos.push({ movimiento, version: hecho.record.version, renglon: hecho.ledgerId!, arrastrado: o.arrastrado, cambios: Object.fromEntries(CLAVES.filter((k) => o.cambios[k] !== undefined).map((k) => [k, { antes: antes(o.reg.d, k), despues: o.cambios[k] ?? null }])) });
      }
      return { lote, corregidos, sin_cambio: sinCambio, avisos };
    },
  }),

  defineAction({
    id: "finanzas.dividir_movimiento",
    descripcion:
      "Divide un gasto (o un ingreso) ya anotado en varias categorías, por ejemplo un ticket del súper de $500 en $380 de súper y $120 de farmacia. Manda «partes»: de 2 a 10, cada una con «monto» (mayor que cero), «categoria» y, si quieres, «concepto»; la suma debe ser exactamente el monto del movimiento. El movimiento original se queda con la primera parte (conserva su foto del ticket, su fecha y su cuenta) y las demás se crean nuevas con la misma fecha, cuenta, comercio y moneda. Los saldos y el gasto del mes no cambian. Se rechazan traspasos, pagos de tarjeta, compras a meses, préstamos, recibos de nómina, ingresos esperados cumplidos y cargos fijos registrados. Todo en una operación: responde un «lote» y «deshacer_operacion» con ese «lote» la revierte entera. Con «prueba»: true dice lo que quedaría sin guardar.",
    permiso: "datos",
    prueba: true,
    porMinuto: 20,
    sobre: "movimientos",
    entrada: z.strictObject({
      area,
      movimiento: id.describe("El movimiento que divides."),
      version: z.number().int().describe("La versión del movimiento que leíste."),
      partes: z.array(z.strictObject({ monto: z.union([z.string(), z.number()]).describe("En pesos, mayor que cero."), categoria: z.string().trim().min(1).describe("El nombre o la clave de la categoría, o su id."), concepto: z.string().trim().min(1).max(200).optional().describe("Sin él, el del movimiento original.") })).min(2).max(10).describe("La primera se queda en el movimiento original; la suma debe ser su monto."),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({
      lote: id.describe("Con este id se deshace todo: «deshacer_operacion» con «lote»."),
      movimientos: z.array(z.object({ movimiento: id, version: z.number().int(), monto: z.string().describe("En pesos."), categoria: id, original: z.boolean() })),
      avisos: z.array(z.string()),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, movimiento: e.registro, version: e.version, partes: [{ monto: "0.40", categoria: "Comida" }, { monto: "0.60", categoria: "Comida" }], motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const reg = datos.movimientos.find((m) => m.id === e.movimiento);
      if (!reg) throw new DomainError("no_existe", "ese movimiento no existe, está archivado o no es de esta área");
      const m = reg.d;
      if ((await ctx.tx.query("select 1 from money_links where movement_id = $1", [reg.id])).rows.length) throw new DomainError("invalido", `«${m.concepto}» está conectado con el gasto de otra área y su monto dejaría de ser el mismo: suéltalo primero («soltar_conexion») y luego divídelo`);
      const cuenta = datos.cuentas.find((c) => c.id === m.cuenta);
      if (!cuenta) throw new DomainError("invalido", "la cuenta del movimiento está archivada");
      const crudo = m as Movimiento & { cfdi?: string | null; imss?: number | null; meses?: number | null; etiqueta?: string | null; unico?: boolean | null };
      const no = (que: string) => new DomainError("invalido", `«${m.concepto}» ${que}: no se divide`);
      if (m.clase !== "gasto" && m.clase !== "ingreso") throw no(`es de clase «${m.clase}»`);
      if (m.operacion || crudo.meses || cuenta.d.clase === "prestamo") throw no("es parte de una operación (traspaso, pago, compra a meses, préstamo o cargo fijo)");
      if (m.fuente || m.bruto != null || m.retencion != null || crudo.imss != null || crudo.cfdi || m.periodo_desde) throw no("es un recibo de nómina o un ingreso esperado cumplido");
      if (m.importe < 0 !== (m.clase === "gasto")) throw no("tiene el signo al revés de su clase");

      const cents = e.partes.map((p) => centavos(p.monto, "monto de la parte"));
      const total = Math.abs(m.importe);
      const suma = cents.reduce((a, b) => a + b, 0);
      if (suma !== total) throw new DomainError("invalido", `las partes suman ${pesos(suma)} y el movimiento es de ${pesos(total)}: ${suma < total ? `faltan ${pesos(total - suma)}` : `sobran ${pesos(suma - total)}`}`);
      const categorias = e.partes.map((p) => categoriaDe(datos, p.categoria).id);
      const signo = m.clase === "gasto" ? -1 : 1;
      const conceptos = e.partes.map((p) => p.concepto ?? m.concepto);

      const avisos: string[] = [];
      const vistos = new Set<string>();
      cents.forEach((c, k) => {
        const clave = `${conceptos[k]}|${c}`;
        if (vistos.has(clave)) avisos.push(`dos partes de ${pesos(c)} llevan el mismo concepto «${conceptos[k]}»: «validar» puede avisarlas como posible repetido`);
        vistos.add(clave);
      });

      const lote = randomUUID();
      const hecho = await applyChange(ctx.tx, { collectionId: datos.colecciones.movimientos!, recordId: reg.id, change: { kind: "update", patch: { importe: signo * cents[0]!, categoria: categorias[0], ...(e.partes[0]!.concepto ? { concepto: conceptos[0] } : {}) }, version: e.version }, reason: e.motivo, unit: "centavos", batch: lote });
      const salida = [{ movimiento: reg.id, version: hecho.record.version, monto: pesos(cents[0]!), categoria: categorias[0]!, original: true }];
      for (let k = 1; k < cents.length; k++) {
        // sin huella: la del original sigue siendo la de la carga que lo trajo, y las partes nuevas no copian ninguna referencia
        const nuevo = await alta(ctx.tx, datos, "movimientos", { ...movimiento(cuenta, { fecha: m.fecha, importe: signo * cents[k]!, concepto: conceptos[k]!, clase: m.clase, categoria: categorias[k]!, tipo_cambio: m.tipo_cambio, origen: m.origen ?? "manual", etiqueta: crudo.etiqueta ?? undefined }), procedencia: m.procedencia ?? null, ...(crudo.unico != null ? { unico: crudo.unico } : {}) }, e.motivo, { lote });
        salida.push({ movimiento: nuevo.recordId, version: nuevo.record.version, monto: pesos(cents[k]!), categoria: categorias[k]!, original: false });
      }
      return { lote, movimientos: salida, avisos };
    },
  }),

  defineAction({
    id: "finanzas.ajustar_cuota",
    descripcion:
      "Ajusta el monto o la fecha de vencimiento de una cuota que ya existe (lo que de verdad cobra el banco). Proyecciones, deudas, «lo que vence» y la gráfica de lo que pagarás por mes usan el monto nuevo. Una cuota suelta (un pago pendiente del estado de cuenta) cambia sola. Las cuotas de una compra a meses deben seguir sumando el total de la compra: si cambias el monto, la diferencia se reparte en partes iguales entre las demás cuotas de esa compra que aún no vencen (cada una debe quedar de al menos un centavo), y la compra y los saldos no cambian; sin cuotas por vencer donde repartir se rechaza. Con una llave, un cambio de $5,000 o más lo aprueba una persona en Nodo. Responde un «lote»: con él, «deshacer_operacion» lo revierte; el monto anterior y el motivo quedan en el libro.",
    permiso: "datos",
    prueba: true,
    sobre: "cuotas",
    confirmar: {
      monto: async (e, ctx) => {
        if (e.monto === undefined) return 0;
        const actual = Number((await ctx.tx.query("select coalesce((data->>'monto')::bigint, 0) as m from records where id = $1", [e.cuota])).rows[0]?.m ?? 0);
        return Math.abs(centavosOCero(e.monto) - actual);
      },
      estado: async (ctx, e) => (await ctx.tx.query("select version, data->>'monto' as monto, data->>'fecha' as fecha from records where id = $1", [e.cuota])).rows[0] ?? null,
    },
    entrada: entradaDeAjustar,
    salida: z.object({
      lote: id.describe("Con este id se deshace todo: «deshacer_operacion» con «lote»."),
      cuota: id,
      version: z.number().int().describe("La versión que quedó."),
      monto: z.string().describe("En pesos."),
      fecha: z.string(),
      anterior: z.object({ monto: z.string(), fecha: z.string() }),
      repartido: z.array(z.object({ cuota: id, numero: z.number().int().nullable(), fecha: z.string(), monto_anterior: z.string(), monto: z.string() })).describe("Las demás cuotas de la compra que absorbieron la diferencia; vacío en una cuota suelta o si solo cambió la fecha."),
      avisos: z.array(z.string()),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuota: e.registro, version: e.version, monto: "10.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const q = datos.cuotas.find((c) => c.id === e.cuota);
      if (!q) throw new DomainError("no_existe", "esa cuota no existe, está archivada o no es de esta área");
      const monto = e.monto === undefined ? q.d.monto : centavos(e.monto);
      const fecha = e.fecha ?? q.d.fecha;
      if (monto === q.d.monto && fecha === q.d.fecha) throw new DomainError("invalido", "la cuota ya tiene ese monto y esa fecha");
      const hoy = await hoyDe(ctx.tx);
      const lote = randomUUID();

      // las demás cuotas por vencer de la misma compra absorben la diferencia: la suma de la compra no cambia (lo exige la base)
      const nuevas: { reg: (typeof datos.cuotas)[number]; monto: number }[] = [];
      if (monto !== q.d.monto && q.d.operacion) {
        const otras = datos.cuotas.filter((c) => c.d.operacion === q.d.operacion && c.id !== q.id && c.d.fecha >= hoy).sort((a, b) => (a.d.fecha < b.d.fecha ? -1 : a.d.fecha > b.d.fecha ? 1 : (a.d.numero ?? 0) - (b.d.numero ?? 0)));
        if (otras.length === 0) throw new DomainError("invalido", "esa compra no tiene otras cuotas por vencer donde repartir la diferencia: las cuotas suman el total de la compra. Para cambiarlo, deshaz la compra con «deshacer_operacion» y regístrala de nuevo con sus mensualidades");
        const quita = repartirDiferencia(monto - q.d.monto, otras.length);
        otras.forEach((o, k) => nuevas.push({ reg: o, monto: o.d.monto - quita[k]! }));
        const mal = nuevas.find((n) => n.monto < 1);
        if (mal) throw new DomainError("invalido", `la diferencia no cabe en las otras cuotas por vencer de la compra: la cuota del ${mal.reg.d.fecha} quedaría en ${pesos(mal.monto)}`);
      }

      const patch: Record<string, unknown> = {};
      if (monto !== q.d.monto) patch.monto = monto;
      if (fecha !== q.d.fecha) patch.fecha = fecha;
      const hecho = await applyChange(ctx.tx, { collectionId: datos.colecciones.cuotas!, recordId: q.id, change: { kind: "update", patch, version: e.version }, reason: e.motivo, unit: "centavos", batch: lote });
      const repartido = [];
      for (const n of nuevas) {
        await applyChange(ctx.tx, { collectionId: datos.colecciones.cuotas!, recordId: n.reg.id, change: { kind: "update", patch: { monto: n.monto }, version: n.reg.version }, reason: e.motivo, unit: "centavos", batch: lote });
        repartido.push({ cuota: n.reg.id, numero: n.reg.d.numero, fecha: n.reg.d.fecha, monto_anterior: pesos(n.reg.d.monto), monto: pesos(n.monto) });
      }
      const avisos = [];
      if (fecha !== q.d.fecha && fecha < hoy) avisos.push(`la cuota queda con fecha del ${fecha}, ya vencida: no entra a lo que vence ni a las proyecciones`);
      return { lote, cuota: q.id, version: hecho.record.version, monto: pesos(monto), fecha, anterior: { monto: pesos(q.d.monto), fecha: q.d.fecha }, repartido, avisos };
    },
  }),
];
