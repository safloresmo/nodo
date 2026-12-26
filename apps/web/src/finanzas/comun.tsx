import { pesosToCents } from "@nodo/core";
import { type ReactNode, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { pesos } from "../lib/formato.ts";
import { PALABRA } from "../lib/oculto.ts";
import { telefonoActual } from "../lib/telefono.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { impuestosDe } from "../marco/dentro-de-finanzas.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Objeto, type NombreDeObjeto } from "../ui/objetos/Objeto.tsx";
import { PestanasDeslizables } from "../ui/PestanasDeslizables.tsx";
import "../ui/losa-areas.css";
import "./finanzas.css";

/** Pesos con centavos y moneda si no son pesos: el monto llega exacto del servidor como texto («12000.00», «-500.00»). */
export const importe = (monto: string | null | undefined, moneda?: string | null): string => {
  const centavos = monto === null || monto === undefined ? null : pesosToCents(monto);
  if (centavos === null) return "Sin monto";
  return moneda && moneda !== "MXN" ? `${pesos(centavos)} ${moneda}` : pesos(centavos);
};
/** Una diferencia con su signo, en rojo si es negativa. */
export function Diferencia({ monto, moneda }: { monto: string; moneda?: string | null }) {
  const c = pesosToCents(monto) ?? 0;
  const texto = importe(monto, moneda);
  // el signo también dice cuánto: tapado, no se enseña
  if (texto === PALABRA) return <span>{texto}</span>;
  return <span className={c < 0 ? "neg" : undefined}>{c > 0 ? "+" : ""}{texto}</span>;
}

export const PAGINAS = [
  ["inversiones", "Inversiones"],
  ["deudas", "Deudas"],
  ["ingresos", "Ingresos"],
  ["suscripciones", "Suscripciones"],
  ["proyecciones", "Proyecciones"],
  ["rendimientos", "Rendimientos"],
  ["tandas", "Tandas"],
] as const;

export function Pestanas({ area, actual }: { area: Area; actual: string }) {
  const paginas: (readonly [string, string])[] = [...PAGINAS, ...(area.nivel === "definicion" ? ([["historial", "Historial de «yo»"]] as const) : [])];
  const impuestos = impuestosDe(useAreas().areas, area);
  return (
    <PestanasDeslizables etiqueta="Finanzas" clase="fin-pestanas" actual={actual}>
      <Link replace href={`/a/${area.area}/movimientos`}>Movimientos</Link>
      <Link replace href={`/a/${area.area}/vence`}>Lo que vence</Link>
      <Link replace href={`/a/${area.area}/mes`}>Cierre de mes</Link>
      <Link replace href={`/a/${area.area}/tarjeta`}>Qué tarjeta usar</Link>
      {paginas.map(([id, nombre]) => (
        <Link key={id} replace href={`/a/${area.area}/finanzas/${id}`} aria-current={id === actual ? "page" : undefined}>
          {nombre}
        </Link>
      ))}
      <Link replace href={`/a/${area.area}/finanzas/amigos`} aria-current={actual === "amigos" ? "page" : undefined}>Entre amigos</Link>
      <Link replace href={`/a/${area.area}/finanzas/semanas`} aria-current={actual === "semanas" ? "page" : undefined}>Semanas cotizadas</Link>
      {area.nivel !== "leer" && telefonoActual() && <Link replace href={`/a/${area.area}/finanzas/telefono`} aria-current={actual === "telefono" ? "page" : undefined}>Pagos del teléfono</Link>}
      {impuestos.map((i) => (
        <Link key={i.area} href={`/a/${i.area}`}>
          {impuestos.length > 1 ? i.nombre : "Impuestos"}
        </Link>
      ))}
    </PestanasDeslizables>
  );
}

/** Un área hecha antes de estas funciones: quien la administra la pone al día con un botón. */
export function SinActualizar({ area, alActualizar }: { area: Area; alActualizar: () => void }) {
  const avisar = useAviso();
  const { recargar } = useAreas();
  const [ocupado, setOcupado] = useState(false);
  async function actualizar() {
    setOcupado(true);
    try {
      await accion("finanzas.actualizar_area", { area: area.area, motivo: "puesta al día desde la web" });
      recargar();
      alActualizar();
      avisar("Finanzas está al día");
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo actualizar.");
    }
    setOcupado(false);
  }
  return (
    <div className="fin-aviso" role="status">
      <p>Esta área de Finanzas se creó antes de esta función y le faltan sus colecciones.</p>
      {area.nivel === "definicion" ? (
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void actualizar()}>
          Actualizar Finanzas
        </button>
      ) : (
        <p className="gris">Quien administra el área puede activarla desde aquí.</p>
      )}
    </div>
  );
}

export function Hoja({ titulo, objeto, children }: { titulo?: string; /** Con objeto la hoja es la losa de la página: pastel, con su dibujo; una sola por página. */ objeto?: NombreDeObjeto; children: ReactNode }) {
  if (objeto && titulo)
    return (
      <section className="hoja pat" data-area="finanzas" aria-label={titulo}>
        <div className="pat-cab">
          <h2 className="pat-titulo">{titulo}</h2>
          <Objeto que={objeto} tamano="grande" />
        </div>
        {children}
      </section>
    );
  return (
    <section className="hoja" data-area="finanzas" aria-label={titulo}>
      {titulo && <h2>{titulo}</h2>}
      {children}
    </section>
  );
}

export const mesLegible = (mes: string) => new Intl.DateTimeFormat("es-MX", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${mes}-01T00:00:00Z`)).replace(/\./g, "");
