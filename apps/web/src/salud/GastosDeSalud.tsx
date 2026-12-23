import { type FormEvent, useRef, useState } from "react";
import { CasillaDeFinanzas, type EnFinanzas, dicho, useFinanzas } from "../dinero/Casilla.tsx";
import { HojaDelGasto } from "../dinero/HojaDelGasto.tsx";
import { Ticket } from "../dinero/dibujos.tsx";
import { accion, useAccion } from "../lib/api.ts";
import { diaMes, hoyLocal, montoTexto } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";

// Lo que cuesta tu salud: consultas, estudios y medicinas, solo lo que la persona anota. A Finanzas va como «Salud», sin decir qué fue.

interface Gastado { registro: string; fecha: string; concepto: string; tipo: string | null; monto: string; moneda: string }
export interface GastosLeidos { disponible: boolean; anio: number; totales: { moneda: string; total: string; por_mes: string[] }[]; gastos: Gastado[] }
/** Los del módulo (modules/salud/src/esquema.ts). */
const TIPOS_DE_GASTO = ["Consulta", "Estudio", "Medicina", "Vacuna", "Dentista", "Lentes", "Otro"];
const MOTIVO = "desde la web";
const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");

export function PaginaDeGastosDeSalud({ areaId }: { areaId: string }) {
  const area = useAreas().areas.find((a) => a.area === areaId);
  if (!area || area.modulo !== "salud")
    return (
      <div className="pagina">
        <div className="estado">
          <p>Esta página no existe, el área no es de Salud o no tienes acceso a ella.</p>
        </div>
      </div>
    );
  return <Pagina area={area} />;
}

function Pagina({ area }: { area: Area }) {
  const lectura = useAccion<GastosLeidos>("salud.gastos_de_salud", { area: area.area });
  const { escribe, define } = useNivel(area.area);
  const { recargar } = useAreas();
  const avisar = useAviso();
  const oculto = useOculto();
  const [hoja, setHoja] = useState<"nuevo" | string | null>(null);
  const cerrar = () => setHoja(null);
  const activar = () =>
    accion("salud.actualizar_salud", { area: area.area, motivo: MOTIVO }).then(
      async () => (await recargar(), lectura.recargar()),
      (e) => avisar(mensajeDe(e)),
    );
  return (
    <div className="pagina cx-pagina" data-area="salud">
      <Atras a={`/a/${area.area}/salud/hoy`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Gastos de salud</h1>
        {escribe && !!lectura.datos?.gastos.length && (
          <button type="button" className="boton pri" onClick={() => setHoja("nuevo")}>
            Anotar un gasto
          </button>
        )}
      </div>
      <Cargable lectura={lectura} que="tus gastos de salud">
        {(l) => {
          const t = l.totales.find((x) => x.moneda === "MXN") ?? l.totales[0];
          if (!l.disponible || !t)
            return (
              <section className="hoja cx-vacio">
                <figure className="cx-uno">
                  <Ticket modulo="salud" tramos={[]} parte={0.45} />
                </figure>
                <div>
                  <h2>¿Cuánto te cuesta tu salud?</h2>
                  <p>Anota consultas, estudios y medicinas. Si lo llevas a Finanzas, allá solo dirá «Salud».</p>
                  {l.disponible
                    ? escribe && (
                        <button type="button" className="boton pri" onClick={() => setHoja("nuevo")}>
                          Anotar un gasto
                        </button>
                      )
                    : define && (
                        <button type="button" className="boton pri" onClick={() => void activar()}>
                          Activar los gastos
                        </button>
                      )}
                </div>
              </section>
            );
          // un tramo por gasto, del primero al último; si son muchos, uno por mes
          const suyos = l.gastos.filter((g) => g.moneda === t.moneda);
          const porGasto = suyos.length <= 20;
          const tramos = porGasto ? suyos.map((g) => Number(g.monto)).reverse() : t.por_mes.map(Number);
          const otras = l.totales.filter((x) => x !== t);
          return (
            <>
              <section className="hoja cx-costos" aria-label="Lo que llevas este año">
                <div className="cx-dicho">
                  <p>{`Tu salud te ha costado en ${l.anio}`}</p>
                  <p className="cx-cifra">
                    <Mascara texto={montoTexto(t.total, t.moneda)} />
                  </p>
                  <p>
                    {`En ${l.gastos.length} ${l.gastos.length === 1 ? "gasto" : "gastos"}`}
                    {otras.map((o) => (
                      <span key={o.moneda}>
                        , y aparte <Mascara texto={montoTexto(o.total, o.moneda)} />
                      </span>
                    ))}
                    .
                  </p>
                  {!oculto && <small>{porGasto ? "Cada tramo del ticket es un gasto." : "Cada tramo del ticket es un mes."}</small>}
                </div>
                <figure className="cx-uno">
                  <Ticket modulo="salud" tramos={tramos} parte={Math.min(1, 0.2 + tramos.filter((x) => x > 0).length * 0.1)} oculto={oculto} />
                </figure>
              </section>
              <section className="hoja cx-lista">
                <h2>Uno por uno</h2>
                <ul>
                  {l.gastos.map((g) => (
                    <li key={g.registro}>
                      <span>
                        {escribe && !oculto ? (
                          <button type="button" onClick={() => setHoja(g.registro)}>
                            {g.concepto}
                          </button>
                        ) : (
                          <Mascara texto={oculto ? "oculto" : g.concepto} />
                        )}
                        <small>{[diaMes(g.fecha), oculto ? null : g.tipo].filter(Boolean).join(" · ")}</small>
                      </span>
                      <b>
                        <Mascara texto={montoTexto(g.monto, g.moneda)} />
                      </b>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          );
        }}
      </Cargable>
      {hoja === "nuevo" && <NuevoGasto areaId={area.area} alCerrar={cerrar} alGuardar={lectura.recargar} />}
      {hoja && hoja !== "nuevo" && <HojaDelGasto areaId={area.area} clave="gastos_de_salud" registro={hoja} alCambiar={lectura.recargar} alCerrar={cerrar} />}
    </div>
  );
}

function NuevoGasto({ areaId, alCerrar, alGuardar }: { areaId: string; alCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const [concepto, setConcepto] = useState("");
  const [monto, setMonto] = useState("");
  const [tipo, setTipo] = useState("Consulta");
  const [fecha, setFecha] = useState(hoyLocal());
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const huella = useRef(crypto.randomUUID());
  // ni el concepto ni lo que se busca con él sale de Salud: solo el monto y la fecha, para no contarlo dos veces
  const f = useFinanzas({ area: areaId, clave: "gastos_de_salud", monto, fecha });
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!concepto.trim() || !monto.trim()) return setError("Escribe qué fue y cuánto costó.");
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ en_finanzas?: EnFinanzas | null }>("salud.anotar_gasto_de_salud", { area: areaId, concepto: concepto.trim(), tipo, monto: monto.trim(), fecha, huella: huella.current, motivo: MOTIVO, ...f.campo() });
      alCerrar();
      alGuardar();
      avisar(`Gasto anotado${dicho(r)}`);
    } catch (e) {
      setError(mensajeDe(e));
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Anotar un gasto de salud" area="salud">
      <form className="cx-form" onSubmit={(e) => void guardar(e)} noValidate>
        <Campo etiqueta="Qué fue" value={concepto} onChange={(e) => setConcepto(e.target.value)} placeholder="Dentista" maxLength={200} autoFocus />
        <div className="cx-dos-campos">
          <Campo etiqueta="Cuánto costó" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="850.00" />
          <Campo etiqueta="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </div>
        <Selector etiqueta="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {TIPOS_DE_GASTO.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Selector>
        <CasillaDeFinanzas f={f} area={areaId} />
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : "Anotar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
