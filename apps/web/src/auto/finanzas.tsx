import { useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { monedaTexto, pesos } from "../lib/formato.ts";
import { useAreas } from "../marco/areas.tsx";
import { Selector } from "../ui/Campo.tsx";
import { dineroCorto } from "./datos.ts";

// Anotar un gasto de Auto en Finanzas: Auto no escribe allá. La persona elige el área y la cuenta, la acción pública de Finanzas pide su
// confirmación a partir de cierto monto y la huella del gasto evita que se anote dos veces.

const RECUERDO = "nodo.auto.finanzas";
export interface Sugerido {
  concepto: string;
  monto: string;
  moneda: string;
  fecha: string;
  huella: string;
}
interface Cuenta {
  cuenta: string;
  nombre: string;
  clase: string;
  moneda: string;
}
interface Categoria {
  categoria: string;
  nombre: string;
}

const recordado = (): { area?: string; cuenta?: string } => {
  try {
    return JSON.parse(localStorage.getItem(RECUERDO) ?? "{}") as { area?: string; cuenta?: string };
  } catch {
    return {};
  }
};

/** Las áreas de Finanzas donde se puede escribir, su cuenta y su categoría: lo que hace falta para anotar un gasto. */
export function useDestinoDeGasto(moneda: string) {
  const { areas } = useAreas();
  const finanzas = areas.filter((a) => a.modulo === "finanzas" && (a.nivel === "datos" || a.nivel === "definicion"));
  const [area, setArea] = useState(() => (finanzas.some((a) => a.area === recordado().area) ? recordado().area! : (finanzas[0]?.area ?? "")));
  const [cuenta, setCuenta] = useState<string | null>(null);
  const [categoria, setCategoria] = useState("");
  const lectura = useAccion<{ cuentas: Cuenta[]; categorias_disponibles: Categoria[] }>(area ? "finanzas.resumen" : null, { area, campos: ["cuentas", "categorias_disponibles"] });
  const cuentas = (lectura.datos?.cuentas ?? []).filter((c) => c.moneda === moneda && c.clase !== "inversion" && c.clase !== "retiro");
  const categorias = lectura.datos?.categorias_disponibles ?? [];
  // sin elegir, la que se usó la vez pasada y, si no, la primera
  const elegida = cuentas.find((c) => c.cuenta === cuenta) ?? cuentas.find((c) => c.cuenta === recordado().cuenta) ?? cuentas[0];
  const parecida = categorias.find((c) => /auto|gasolina|transporte|veh[ií]culo/i.test(c.nombre));
  return {
    hay: finanzas.length > 0,
    finanzas,
    area,
    cambiarArea: (a: string) => {
      setArea(a);
      setCuenta(null);
      setCategoria("");
    },
    cuentas,
    cargando: lectura.cargando && !lectura.datos,
    cuenta: elegida ?? null,
    cambiarCuenta: setCuenta,
    categorias,
    categoria: categoria || (parecida?.categoria ?? ""),
    cambiarCategoria: setCategoria,
  };
}
export type Destino = ReturnType<typeof useDestinoDeGasto>;

export type Resultado = { estado: "listo" } | { estado: "confirmar"; codigo: string; monto: number } | { estado: "fallo"; mensaje: string };

/** Registra el gasto sugerido. Con el código que pidió Finanzas, lo confirma. Nunca lanza: dice qué pasó. */
export async function registrarGasto(d: Destino, s: Sugerido, confirmacion?: string, motivo = "gasto de mi auto, desde Auto"): Promise<Resultado> {
  if (!d.cuenta) return { estado: "fallo", mensaje: "Elige la cuenta de Finanzas." };
  try {
    await accion("finanzas.registrar_movimiento", {
      area: d.area,
      cuenta: d.cuenta.cuenta,
      monto: s.monto,
      concepto: s.concepto,
      clase: "gasto",
      fecha: s.fecha,
      huella: s.huella,
      ...(d.categoria ? { categoria: d.categoria } : {}),
      motivo,
      ...(confirmacion ? { confirmacion } : {}),
    });
    try {
      localStorage.setItem(RECUERDO, JSON.stringify({ area: d.area, cuenta: d.cuenta.cuenta }));
    } catch {
      // se recuerda solo mientras dure esta visita
    }
    return { estado: "listo" };
  } catch (e) {
    const detalle = e instanceof ErrorDeAccion ? (e.detalle as { confirmacion?: string; monto?: number } | undefined) : undefined;
    if (detalle?.confirmacion) return { estado: "confirmar", codigo: detalle.confirmacion, monto: detalle.monto ?? 0 };
    return { estado: "fallo", mensaje: e instanceof ErrorDeAccion ? e.message : "Finanzas no respondió." };
  }
}

export const montoDeConfirmar = (monto: number, moneda: string) => (moneda === "MXN" ? pesos(monto) : monedaTexto(monto, moneda));

/** Las elecciones del gasto: dónde se anota. Solo se pinta con el interruptor encendido. */
export function EleccionDeFinanzas({ d, moneda }: { d: Destino; moneda: string }) {
  return (
    <div className="auto-finanzas-campos">
      {d.finanzas.length > 1 && (
        <Selector etiqueta="Área de Finanzas" value={d.area} onChange={(e) => d.cambiarArea(e.target.value)}>
          {d.finanzas.map((a) => (
            <option key={a.area} value={a.area}>
              {a.nombre}
            </option>
          ))}
        </Selector>
      )}
      <Selector etiqueta="Cuenta" value={d.cuenta?.cuenta ?? ""} onChange={(e) => d.cambiarCuenta(e.target.value)} {...(!d.cuentas.length && !d.cargando ? { error: `No tienes una cuenta en ${moneda} donde anotarlo.` } : {})}>
        {d.cargando && <option value="">Cargando…</option>}
        {d.cuentas.map((c) => (
          <option key={c.cuenta} value={c.cuenta}>
            {c.nombre}
          </option>
        ))}
      </Selector>
      {d.categorias.length > 0 && (
        <Selector etiqueta="Categoría" value={d.categoria} onChange={(e) => d.cambiarCategoria(e.target.value)}>
          <option value="">Sin categoría</option>
          {d.categorias.map((c) => (
            <option key={c.categoria} value={c.categoria}>
              {c.nombre}
            </option>
          ))}
        </Selector>
      )}
    </div>
  );
}

/** «$600 en Auto, con Lago Débito», o lo que falta para poder anotarlo. */
export const notaDelGasto = (d: Destino, s: Sugerido | null) => (s ? `${dineroCorto(s.monto, s.moneda)}${d.cuenta ? `, con ${d.cuenta.nombre}` : ""}` : "Pon cuánto pagaste");
