import { pesosToCents } from "@nodo/core";
import { useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { diaMes, pesos, pesosEnteros } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import type { Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { OfertaPlegable } from "../ui/OfertaPlegable.tsx";
import "./finanzas.css";

type Estrategia = "bola_de_nieve" | "avalancha";
interface Deuda {
  cuenta: string;
  nombre: string;
  saldo: string;
  tasa: number | null;
  pago_minimo: string | null;
  a_meses: { monto: string; n_cuotas: number; hasta: string | null } | null;
  pago: string | null;
  extra: string;
  liquidacion: string | null;
  falta: ("tasa" | "pago_minimo")[];
}
interface Lectura {
  estrategia: Estrategia;
  termina: { fecha: string; meses: number; intereses: string; contra_minimos: { meses_ahorrados: number; intereses_ahorrados: string } | null } | null;
  orden: Deuda[];
  sin_tasa: Deuda[];
  solo_a_meses: Deuda[];
  extra_sin_destino: boolean;
  sin_deudas: boolean;
  sin_contar_otras_monedas: boolean;
}
interface Respuesta {
  plan: { disponible: boolean; version: number | null; estrategia: { elegida: Estrategia | null; pago_extra: string | null; lectura: Lectura | null } };
}

const NOMBRE: Record<Estrategia, string> = { bola_de_nieve: "Bola de nieve", avalancha: "Avalancha" };
const c = (monto: string | null) => pesosToCents(monto ?? "0") ?? 0;
const m = (centavos: number) => (centavos % 100 === 0 ? pesosEnteros(centavos) : pesos(centavos));
const d = (monto: string | null) => m(c(monto));
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const mesAnio = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const MOTIVO = "estrategia elegida desde Deudas";

/** La estrategia de deudas, compacta, dentro de la pestaña Deudas: aparte del plan de gasto. Nada se paga solo. */
export function EstrategiaDeDeudas({ area }: { area: Area }) {
  const lectura = useAccion<Respuesta>("finanzas.resumen", { area: area.area, campos: ["plan"] });
  const { escribe } = useNivel(area.area);
  const avisar = useAviso();
  const [eligiendo, setEligiendo] = useState(false);
  const [menu, setMenu] = useState(false);
  const [dejando, setDejando] = useState(false);
  const p = lectura.datos?.plan;
  if (!p || !p.disponible) return null;
  const e = p.estrategia;
  const cuentas = area.colecciones.find((x) => x.clave === "cuentas")?.coleccion;
  const editar = (cuenta: string) => `/a/${area.area}?registro=${cuenta}&coleccion=${cuentas}`;
  const dialogo = eligiendo && <Elegir area={area} version={p.version} actual={e.elegida} extra={e.pago_extra} alCerrar={() => setEligiendo(false)} alGuardar={() => (setEligiendo(false), lectura.recargar())} />;

  if (!e.elegida || !e.lectura)
    return (
      <>
        <OfertaPlegable clave={`estrategia.${area.area}`} titulo="Una estrategia para tus deudas">
          {(ahoraNo) => (
            <section className="hoja fin-plan" data-area="finanzas" aria-label="Estrategia de deudas">
              <h2>Estrategia de deudas</h2>
              <p className="gris">Ordena tus deudas para saber cuál pagar primero. Es opcional.</p>
              <div className="acciones-registro">
                {escribe && (
                  <button type="button" className="boton pri" onClick={() => setEligiendo(true)}>
                    Elegir estrategia
                  </button>
                )}
                {ahoraNo}
              </div>
            </section>
          )}
        </OfertaPlegable>
        {dialogo}
      </>
    );

  const l = e.lectura;
  async function dejar() {
    try {
      await accion("finanzas.elegir_estrategia_de_deudas", { area: area.area, estrategia: "ninguna", ...(p!.version ? { version: p!.version } : {}), motivo: MOTIVO });
      setDejando(false);
      avisar("Dejaste la estrategia. Tus deudas siguen igual.");
      lectura.recargar();
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo dejar la estrategia.");
    }
  }
  return (
    <>
      <section className="hoja fin-plan" data-area="finanzas" aria-label={`Estrategia ${NOMBRE[l.estrategia]}`}>
        <h2>{NOMBRE[l.estrategia]}</h2>
        {l.sin_deudas ? (
          <p className="gris">No tienes deudas en pesos con saldo pendiente.</p>
        ) : (
          <>
            <p className="gris">{l.estrategia === "bola_de_nieve" ? "Pagas primero el saldo menor." : "Pagas primero la tasa mayor."} El saldo que se ordena es el que genera intereses.</p>
            {l.termina && (
              <p className="fin-plan-termina">
                {c(l.termina.contra_minimos?.intereses_ahorrados ?? "0") > 0 ? (
                  <Mascara texto={`Terminas en ${mesAnio(l.termina.fecha)} y pagas ${d(l.termina.contra_minimos!.intereses_ahorrados)} menos de intereses`} />
                ) : (
                  `Terminas en ${mesAnio(l.termina.fecha)}`
                )}
                .
              </p>
            )}
            <ol className="fin-plan-ordenadas">
              {l.orden.map((x, i) => (
                <li key={x.cuenta}>
                  <div className="fin-plan-cab">
                    <strong>
                      {i + 1}. {x.nombre}
                    </strong>
                    <Mascara texto={d(x.saldo)} />
                  </div>
                  <p className="gris fin-plan-det">
                    {x.tasa !== null && `Tasa ${x.tasa} %`}
                    {x.pago !== null && (
                      <>
                        {x.tasa !== null && " · "}
                        <Mascara texto={`Pago ${d(x.pago)}${c(x.extra) > 0 ? ` (con ${d(x.extra)} extra)` : ""}`} />
                      </>
                    )}
                    {x.liquidacion ? ` · Se liquida ${diaMes(x.liquidacion)} ${x.liquidacion.slice(0, 4)}` : x.falta.length > 0 ? " · Sin fecha: falta un dato" : ""}
                  </p>
                  {x.falta.length > 0 && (
                    <p className="fin-plan-det">
                      Anota {x.falta.map((f) => (f === "tasa" ? "su tasa" : "su pago mínimo")).join(" y ")}. <Link href={editar(x.cuenta)}>Editar la cuenta</Link>
                    </p>
                  )}
                  {x.a_meses && (
                    <p className="gris fin-plan-det">
                      A meses, sin intereses: <Mascara texto={d(x.a_meses.monto)} /> en {x.a_meses.n_cuotas} {x.a_meses.n_cuotas === 1 ? "cuota" : "cuotas"}; se paga con sus cuotas.
                    </p>
                  )}
                </li>
              ))}
            </ol>
            {l.sin_tasa.length > 0 && (
              <div className="fin-plan-clasificar">
                {l.sin_tasa.map((x) => (
                  <p key={x.cuenta}>
                    <strong>{x.nombre}</strong> sin ordenar. Anota su tasa para ordenarla. <Link href={editar(x.cuenta)}>Editar la cuenta</Link>
                  </p>
                ))}
              </div>
            )}
            {l.solo_a_meses.length > 0 && (
              <p className="gris fin-plan-det">
                Solo a meses (se pagan con sus cuotas): {l.solo_a_meses.map((x) => x.nombre).join(", ")}.
              </p>
            )}
            <p className="gris fin-plan-det">Al liquidar una, su pago pasa a la siguiente. Supone que no haces compras nuevas.</p>
            {l.extra_sin_destino && <p className="fin-plan-det">Tu pago extra no tiene a dónde ir hasta que anotes las tasas.</p>}
            {l.sin_contar_otras_monedas && <p className="pie">Solo cuenta pesos: tus deudas en dólares no se cuentan.</p>}
          </>
        )}
        {escribe && (
          <div className="acciones-registro">
            <button type="button" className="boton" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              Opciones
            </button>
          </div>
        )}
        {menu && (
          <div className="fin-plan-menu">
            <button type="button" className="boton" onClick={() => (setMenu(false), setEligiendo(true))}>
              Cambiar estrategia o pago extra
            </button>
            <button type="button" className="boton" onClick={() => (setMenu(false), setDejando(true))}>
              Dejar de usarla
            </button>
          </div>
        )}
      </section>
      {dialogo}
      <Confirmar abierto={dejando} titulo="¿Dejar la estrategia?" texto="No se borra nada: tus deudas y pagos siguen igual." accion="Sí, dejarla" onConfirmar={() => void dejar()} onCerrar={() => setDejando(false)} />
    </>
  );
}

function Elegir({ area, version, actual, extra, alCerrar, alGuardar }: { area: Area; version: number | null; actual: Estrategia | null; extra: string | null; alCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const [que, setQue] = useState<Estrategia | null>(actual);
  const [pago, setPago] = useState(extra ? String(c(extra) / 100) : "");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function guardar() {
    if (!que) return;
    const t = pago.trim();
    if (t && ((pesosToCents(t) ?? 0) <= 0)) return setError("El pago extra va en pesos y es mayor que cero, o déjalo vacío.");
    setOcupado(true);
    try {
      await accion("finanzas.elegir_estrategia_de_deudas", { area: area.area, estrategia: que, ...(t ? { pago_extra: t } : {}), ...(version ? { version } : {}), motivo: MOTIVO });
      avisar(`Elegiste ${NOMBRE[que]}`);
      alGuardar();
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
      setOcupado(false);
    }
  }
  const OPC: { k: Estrategia; frase: string; conviene: string }[] = [
    { k: "bola_de_nieve", frase: "Pagas primero el saldo menor.", conviene: "Conviene si quieres cerrar deudas pronto." },
    { k: "avalancha", frase: "Pagas primero la tasa mayor.", conviene: "Conviene si quieres pagar menos intereses. Pide la tasa de cada deuda." },
  ];
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Estrategia de deudas" area="finanzas">
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <ul className="fin-plan-opciones">
        {OPC.map((o) => (
          <li key={o.k}>
            <button type="button" className="fin-plan-fila" aria-pressed={que === o.k} onClick={() => setQue(o.k)}>
              <strong>
                {NOMBRE[o.k]}
                {que === o.k && <span className="fin-plan-marca"> · Elegida</span>}
              </strong>
              <span>{o.frase}</span>
              <span className="gris">{o.conviene}</span>
            </button>
          </li>
        ))}
      </ul>
      <Campo etiqueta="Pago extra al mes (pesos, opcional)" inputMode="decimal" autoComplete="off" value={pago} onChange={(e) => setPago(e.target.value)} />
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" disabled={ocupado || !que} onClick={() => void guardar()}>
          Guardar
        </button>
      </div>
    </Dialogo>
  );
}
