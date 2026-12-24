import { useEffect, useRef, useState } from "react";
import { oirAreaAlDia } from "../editor/alActualizarse.ts";
import { accion, useAccion } from "../lib/api.ts";
import { diaMes, montoTexto } from "../lib/formato.ts";
import { useAreas } from "../marco/areas.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import "./dinero.css";

// «También en Finanzas»: la casilla que acompaña a cualquier gasto de un área. Lo que se elige viaja en el campo «finanzas» de la misma
// acción que anota el gasto, así que quedan los dos lados o ninguno (docs/plan/conexiones.md).

export type Modo = "solo" | "preguntar" | "no";
export const MODOS: [Modo, string][] = [["solo", "Anotar solo"], ["preguntar", "Preguntarme"], ["no", "No conectar"]];
interface Cuenta { cuenta: string; nombre: string; clase: string; moneda: string }
export interface DestinoLeido {
  modo: Modo;
  detalle: boolean;
  neutro: string | null;
  areas: { area: string; nombre: string }[];
  en: string | null;
  cuentas: Cuenta[];
  categorias: { categoria: string; nombre: string }[];
  cuenta: string | null;
  /** Ya se ha anotado algo de esta área en Finanzas. */
  habitual: boolean;
  categoria: string | null;
  parecidos: { movimiento: string; cuenta_nombre: string; concepto: string; monto: string; moneda: string; fecha: string }[];
  cargos: { cargo: string; nombre: string; monto: string | null; fecha: string; cuenta: string | null }[];
}
export interface EnFinanzas { movimiento: string; area: string; cuenta_nombre: string; monto: string; moneda: string; ya_estaba: boolean }

export interface GastoPorAnotar {
  area: string;
  /** La colección del gasto en su área, para proponer su categoría. */
  clave: string;
  concepto?: string | undefined;
  monto?: string | undefined;
  moneda?: string | undefined;
  fecha?: string | undefined;
}

/** Lo que se está escribiendo, cuando la persona deja de teclear. */
function useCalma<T>(valor: T, ms = 400): T {
  const [quieto, setQuieto] = useState(valor);
  const clave = JSON.stringify(valor);
  useEffect(() => {
    const t = setTimeout(() => setQuieto(valor), ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);
  return quieto;
}
const limpio = (monto: string | undefined) => (monto ?? "").replace(/[$,\s]/g, "");

export function useFinanzas(g: GastoPorAnotar, { omision, categoria: suya }: { omision?: boolean; /** La categoría que le toca a este gasto, si existe. */ categoria?: RegExp } = {}) {
  const { areas } = useAreas();
  const hayFinanzas = areas.some((a) => a.modulo === "finanzas" && a.nivel !== "leer");
  const [en, setEn] = useState<string | null>(null);
  const [cuenta, setCuenta] = useState<string | null>(null);
  const [categoria, setCategoria] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<boolean | null>(null);
  const [cobrado, setCobrado] = useState("");
  const [otro, setOtro] = useState(false);
  const [quiere, setQuiere] = useState<boolean | null>(null);
  const moneda = g.moneda ?? "MXN";
  const monto = limpio(g.monto);
  const pedido = useCalma({ area: g.area, clave: g.clave, moneda, ...(en ? { en } : {}), ...(g.fecha ? { fecha: g.fecha } : {}), ...(g.concepto?.trim() ? { concepto: g.concepto.trim().slice(0, 200) } : {}), ...(/^\d+(\.\d{1,2})?$/.test(monto) ? { monto } : {}) });
  const lectura = useAccion<DestinoLeido>(hayFinanzas ? "finanzas.destino_de_gasto" : null, pedido);
  // si la puesta al día automática llega después de la primera lectura (el área aún no guardaba esos gastos), se vuelve a leer
  const recargarRef = useRef(lectura.recargar);
  recargarRef.current = lectura.recargar;
  useEffect(() => oirAreaAlDia(g.area, () => recargarRef.current()), [g.area]);
  // mientras se escribe, lo último que se supo sigue a la vista
  const ultimo = useRef<DestinoLeido | undefined>(undefined);
  if (lectura.datos) ultimo.current = lectura.datos;
  const d = lectura.datos ?? ultimo.current;
  const hay = !!d && d.modo !== "no" && d.cuentas.length > 0;
  // ya encendida en «anotar solo» y donde ya se ha usado; la primera vez la enciende la persona
  const si = quiere ?? omision ?? (d?.modo === "solo" || !!d?.habitual);
  const elegida = d?.cuentas.find((c) => c.cuenta === (cuenta ?? d.cuenta)) ?? null;
  const propuesta = (suya && d?.categorias.find((c) => suya.test(c.nombre))?.categoria) || d?.categoria;
  const parecido = otro ? undefined : d?.parecidos[0];
  const cargo = otro || parecido ? undefined : d?.cargos[0];
  const otraMoneda = !!elegida && elegida.moneda !== moneda && !parecido;
  return {
    d,
    hay,
    si: hay && si,
    moneda,
    elegida,
    categoria: categoria ?? propuesta ?? "",
    detalle: detalle ?? d?.detalle ?? false,
    parecido,
    cargo,
    otraMoneda,
    cobrado,
    setCobrado,
    querer: setQuiere,
    cambiarArea: (a: string) => (setEn(a), setCuenta(null), setCategoria(null)),
    cambiarCuenta: setCuenta,
    cambiarCategoria: setCategoria,
    cambiarDetalle: setDetalle,
    esOtro: () => setOtro(true),
    recargar: lectura.recargar,
    /** Lo que se suma a la entrada de la acción. Sin casilla a la vista no se dice nada y vale lo que la persona prefiere. */
    campo: (): { finanzas?: false | Record<string, unknown> } => {
      if (!hay || !d) return {};
      if (!si) return { finanzas: false };
      if (parecido) return { finanzas: { area: d.en, movimiento: parecido.movimiento } };
      return { finanzas: { area: d.en, cuenta: elegida!.cuenta, categoria: (categoria ?? propuesta) || null, detalle: detalle ?? d.detalle, ...(otraMoneda ? { monto: limpio(cobrado) } : {}), ...(cargo ? { cargo: cargo.cargo } : {}) } };
    },
  };
}
export type Finanzas = ReturnType<typeof useFinanzas>;

/** Para el aviso de «guardado»: qué pasó en Finanzas. */
export const dicho = (r: { en_finanzas?: EnFinanzas | null } | null | undefined): string =>
  !r?.en_finanzas ? "" : r.en_finanzas.ya_estaba ? ". Ya estaba en Finanzas: quedaron conectados" : `. También en Finanzas, con ${r.en_finanzas.cuenta_nombre}`;

export function CasillaDeFinanzas({ f, area }: { f: Finanzas; area: string }) {
  const [abierta, setAbierta] = useState(false);
  const { d } = f;
  if (!f.hay || !d) return null;
  const categoria = d.categorias.find((c) => c.categoria === f.categoria)?.nombre;
  const con = f.parecido ? "Ya está anotado allá" : f.cargo ? `Tu cargo fijo «${f.cargo.nombre}»` : [f.elegida?.nombre, categoria].filter(Boolean).join(" · ");
  async function preferir(modo: Modo) {
    await accion("finanzas.preferir_conexion", { area, modo, en: d!.en, cuenta: f.elegida?.cuenta ?? null, categoria: f.categoria || null, detalle: f.detalle, motivo: "desde la web" });
    f.recargar();
  }
  return (
    <div className="cx" data-area="finanzas">
      <div className="cx-renglon">
        <label className="cx-casilla">
          <input type="checkbox" checked={f.si} onChange={(e) => f.querer(e.target.checked)} />
          <span>
            También en Finanzas
            {f.si && <small>{con}</small>}
          </span>
        </label>
        {f.si && !f.parecido && (
          <button type="button" className="boton" aria-label={abierta ? "Listo: cuenta y categoría" : "Cambiar la cuenta de Finanzas"} aria-expanded={abierta} onClick={() => setAbierta(!abierta)}>
            {abierta ? "Listo" : "Cambiar"}
          </button>
        )}
      </div>
      {f.si && f.parecido && (
        <div className="cx-igual">
          <p>{`«${f.parecido.concepto}», ${montoTexto(f.parecido.monto, f.parecido.moneda)} del ${diaMes(f.parecido.fecha)} en ${f.parecido.cuenta_nombre}. Se conecta con ese y no se cuenta dos veces.`}</p>
          <button type="button" className="boton" onClick={f.esOtro}>
            Es otro gasto
          </button>
        </div>
      )}
      {f.si && f.cargo && (
        <div className="cx-igual">
          <p>{`Tocaba el ${diaMes(f.cargo.fecha)}${f.cargo.monto ? ` por ${montoTexto(f.cargo.monto)}` : ""}. Se registra ese, con lo que pagaste.`}</p>
          <button type="button" className="boton" onClick={f.esOtro}>
            Es otro gasto
          </button>
        </div>
      )}
      {f.si && f.otraMoneda && (
        <Campo etiqueta={`Cuánto te cobraron en ${f.elegida!.moneda}`} inputMode="decimal" value={f.cobrado} onChange={(e) => f.setCobrado(e.target.value)} placeholder="742.10" required ayuda={`${f.elegida!.nombre} está en ${f.elegida!.moneda} y este gasto en ${f.moneda}.`} />
      )}
      {f.si && abierta && !f.parecido && (
        <div className="cx-campos">
          {d.areas.length > 1 && (
            <div className="cx-entera"><Selector etiqueta="Área de Finanzas" value={d.en ?? ""} onChange={(e) => f.cambiarArea(e.target.value)}>
              {d.areas.map((a) => (
                <option key={a.area} value={a.area}>
                  {a.nombre}
                </option>
              ))}
            </Selector></div>
          )}
          <Selector etiqueta="Cuenta" value={f.elegida?.cuenta ?? ""} onChange={(e) => f.cambiarCuenta(e.target.value)}>
            {d.cuentas.map((c) => (
              <option key={c.cuenta} value={c.cuenta}>
                {c.moneda === f.moneda ? c.nombre : `${c.nombre} (${c.moneda})`}
              </option>
            ))}
          </Selector>
          <Selector etiqueta="Categoría" value={f.categoria} onChange={(e) => f.cambiarCategoria(e.target.value)}>
            <option value="">Sin categoría</option>
            {d.categorias.map((c) => (
              <option key={c.categoria} value={c.categoria}>
                {c.nombre}
              </option>
            ))}
          </Selector>
          <div className="cx-entera"><Selector etiqueta="Los próximos gastos de aquí" value={d.modo} onChange={(e) => void preferir(e.target.value as Modo)}>
            {MODOS.map(([m, t]) => (
              <option key={m} value={m}>
                {t}
              </option>
            ))}
          </Selector></div>
          {d.neutro && (
            <label className="cx-casilla cx-entera">
              <input type="checkbox" checked={f.detalle} onChange={(e) => f.cambiarDetalle(e.target.checked)} />
              <span>
                Decir también qué fue
                <small>{f.detalle ? "En Finanzas se verá el nombre del gasto" : `En Finanzas solo dirá «${d.neutro}»`}</small>
              </span>
            </label>
          )}
        </div>
      )}
    </div>
  );
}
