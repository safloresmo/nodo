import { DomainError, isCalendarDate, pesosToCents } from "@nodo/core";
import { z } from "zod";
import { CLASES_DE_GASTO, type ClaseMovimiento, esApoyo } from "./calculos.ts";
import { origenesDe } from "@nodo/db";
import { defineAction } from "@nodo/plugin-sdk";
import { area, delArea, pesos } from "./comun.ts";
import { type Movimiento, type Reg, categoriaDe, cuentaDe, hoyDe, leer } from "./leer.ts";
import { logoDe } from "./resumen.ts";

// «Movimientos»: encontrar y sumar lo ya anotado. Filtra sobre lo que `leer` ya trae (un área tiene miles de movimientos, no millones).

const LIMITE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLASES: Record<"gasto" | "ingreso" | "traspasos", readonly ClaseMovimiento[]> = { gasto: CLASES_DE_GASTO, ingreso: ["ingreso"], traspasos: ["traspaso", "pago_tarjeta"] };
const plano = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const dia = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD");
const cantidad = z.union([z.string(), z.number()]);

function cents(valor: string | number | undefined, que: string): number | undefined {
  if (valor === undefined || valor === "") return undefined;
  const c = pesosToCents(valor);
  if (c === null || c < 0) throw new DomainError("invalido", `«${que}» va en pesos y no puede ser negativo (por ejemplo 120.50)`);
  return c;
}

export const accionesDeMovimientos = [
  defineAction({
    id: "finanzas.movimientos",
    descripcion:
      "Busca entre los movimientos ya anotados y suma lo que encuentra. Filtros (todos opcionales, se combinan): «texto» (palabras que deben estar en el concepto, la nota, la categoría o la cuenta, sin acentos ni mayúsculas), «cuenta» y «categoria» (nombre o id; «sin categoría» para los que no tienen), «clase» (gasto, ingreso o traspasos: traspasos y pagos de tarjeta), «desde» y «hasta» (fechas, ambas incluidas), «minimo» y «maximo» (en pesos, sobre el valor sin signo). Del más nuevo al más viejo, de «limite» en «limite» (50 por omisión, 200 máximo); «siguiente» de la respuesta se manda como «cursor» y la página no repite ni salta aunque se anote algo entre una y otra. Responde «total» de coincidencias y, por moneda y nunca mezcladas, «gasto» e «ingreso» de TODAS las coincidencias con la misma regla del resumen: traspasos, pagos de tarjeta y ajustes no son gasto ni ingreso, los reembolsos restan del gasto, el apoyo familiar y los regalos no son ingreso, y lo de fecha futura aún no suma.",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      texto: z.string().trim().max(200).optional(),
      cuenta: z.string().trim().min(1).optional(),
      categoria: z.string().trim().min(1).optional().describe("Nombre o id de una categoría, o «sin categoría»."),
      clase: z.enum(["gasto", "ingreso", "traspasos"]).optional(),
      desde: dia.optional(),
      hasta: dia.optional(),
      minimo: cantidad.optional(),
      maximo: cantidad.optional(),
      cursor: z.string().max(100).optional().describe("El valor de «siguiente» de la página anterior."),
      limite: z.number().int().min(1).max(200).default(LIMITE),
      hoy: dia.optional().describe("Verlo como si hoy fuera esta fecha."),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const minimo = cents(e.minimo, "minimo");
      const maximo = cents(e.maximo, "maximo");
      const cuenta = e.cuenta ? (UUID.test(e.cuenta) ? e.cuenta : cuentaDe(datos, e.cuenta).id) : undefined;
      const sinCategoria = e.categoria !== undefined && plano(e.categoria).replace(/\s+/g, " ") === "sin categoria";
      const categoria = e.categoria && !sinCategoria ? (UUID.test(e.categoria) ? e.categoria : categoriaDe(datos, e.categoria).id) : undefined;
      const clases = e.clase ? CLASES[e.clase] : undefined;
      const palabras = plano(e.texto ?? "").split(/\s+/).filter(Boolean);
      const cuentas = new Map(datos.cuentas.map((c) => [c.id, c.d.nombre]));
      const categorias = new Map(datos.categorias.map((c) => [c.id, c.d.nombre]));

      const coinciden = datos.movimientos.filter(({ d: m }) => {
        if (cuenta && m.cuenta !== cuenta) return false;
        if (sinCategoria && m.categoria) return false;
        if (categoria && m.categoria !== categoria) return false;
        if (clases && !clases.includes(m.clase)) return false;
        if (e.desde && m.fecha < e.desde) return false;
        if (e.hasta && m.fecha > e.hasta) return false;
        const valor = Math.abs(m.importe);
        if (minimo !== undefined && valor < minimo) return false;
        if (maximo !== undefined && valor > maximo) return false;
        if (palabras.length) {
          const pajar = plano(`${m.concepto} ${m.nota ?? ""} ${(m.categoria && categorias.get(m.categoria)) || ""} ${cuentas.get(m.cuenta) ?? ""}`);
          if (!palabras.every((p) => pajar.includes(p))) return false;
        }
        return true;
      });

      // la suma sigue la del resumen (gastoPorCategoria e ingresoDelMes), cada moneda aparte
      const sumas = new Map<string, { gasto: number; ingreso: number }>();
      for (const { d: m } of coinciden) {
        if (m.fecha > hoy) continue;
        const s = sumas.get(m.moneda) ?? { gasto: 0, ingreso: 0 };
        if (CLASES_DE_GASTO.includes(m.clase)) s.gasto -= m.importe;
        else if (m.clase === "ingreso" && !esApoyo(m)) s.ingreso += m.importe;
        sumas.set(m.moneda, s);
      }
      for (const m of new Set(coinciden.map((x) => x.d.moneda))) if (!sumas.has(m)) sumas.set(m, { gasto: 0, ingreso: 0 });

      // del más nuevo al más viejo; el id desempata para que el cursor (fecha|id) nunca repita ni salte
      const llave = (r: Reg<Movimiento>) => `${r.d.fecha}|${r.id}`;
      const orden = [...coinciden].sort((a, b) => (llave(a) < llave(b) ? 1 : -1));
      const despues = e.cursor ? orden.filter((r) => llave(r) < e.cursor!) : orden;
      const pagina = despues.slice(0, e.limite);
      const siguiente = despues.length > pagina.length ? llave(pagina.at(-1)!) : null;

      const fotos = new Set<string>();
      if (pagina.length) for (const r of (await tx.query("select registro_id from app.tickets_del_area($1)", [e.area])).rows) fotos.add(r.registro_id as string);

      const origenes = await origenesDe(tx, pagina.map((r) => r.id));
      return {
        hoy,
        total: coinciden.length,
        totales: Object.fromEntries([...sumas].sort(([a], [b]) => (a < b ? -1 : 1)).map(([moneda, s]) => [moneda, { gasto: pesos(s.gasto), ingreso: pesos(s.ingreso) }])),
        movimientos: pagina.map((r) => ({
          registro: r.id,
          version: r.version,
          fecha: r.d.fecha,
          concepto: r.d.concepto,
          importe: pesos(r.d.importe),
          moneda: r.d.moneda,
          cuenta: r.d.cuenta,
          cuenta_nombre: cuentas.get(r.d.cuenta) ?? null,
          categoria: r.d.categoria ?? null,
          categoria_nombre: (r.d.categoria && categorias.get(r.d.categoria)) || null,
          clase: r.d.clase,
          foto: fotos.has(r.id),
          en_operacion: !!r.d.operacion,
          logo: logoDe(null, r.d.concepto).logo,
          // «De tu viaje a Lago Azul»: solo si quien pide también lee esa área
          de: origenes.get(r.id)?.frase ?? null,
        })),
        siguiente,
      };
    },
  }),
];
