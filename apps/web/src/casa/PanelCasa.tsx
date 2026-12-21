import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { montoTexto, pesos as pesosCentavos } from "../lib/formato.ts";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Avatar } from "../ui/Avatar.tsx";
import { useComparte } from "../compartir/comparte.ts";
import { DialogoCompartir } from "../compartir/Compartir.tsx";
import { ArmarCasa, type Armado } from "./Armar.tsx";
import { GarantiasCasa } from "./Garantias.tsx";
import { MantenimientoCasa } from "./Mantenimiento.tsx";
import { PagosCasa, type Cuidados } from "./Pagos.tsx";
import { hoyLocal } from "./fechas.ts";
import { Despensa, type Existencia } from "./Despensa.tsx";
import { type DatosSuper, Super } from "./Super.tsx";
import "./casa.css";

interface Resumen {
  yo: { persona: string };
  personas: { persona: string; nombre: string; estado: "acceso" | "invitada" }[];
  anotaciones_sin_cuenta: number;
  para_empezar: string[];
  armar?: Armado;
  cuidados?: Cuidados;
  te_toca: { quehacer: string; version: number; tarea: string; dias: number | null }[];
  super: DatosSuper;
  despensa: { falta: Existencia[]; todos?: Existencia[] };
  saldos: { moneda_principal: string; por_moneda: Record<string, { pagos: { de: string; a: string; de_nombre: string; a_nombre: string; monto: string }[] }> };
}
/** Una operación de dinero que pidió confirmación: se muestra lo que mueve y se repite con el código si la persona confirma. */
interface PorConfirmar {
  texto: string;
  accion: string;
  entrada: Record<string, unknown>;
  codigo: string;
}

const MOTIVO = "desde Casa";
const pesos = (monto: string) => montoTexto(monto);

/** Lo que se hace con un toque desde el teléfono: añadir al súper, marcar lo comprado y hacer lo que te toca. El resto usa los tableros. */
export function PanelCasa({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const resumen = useAccion<Resumen>("casa.resumen_casa", { area: areaId, campos: ["personas", "anotaciones_sin_cuenta", "te_toca", "super", "despensa", "saldos", "para_empezar", "armar", "cuidados"] });
  const nivel = useNivel(areaId);
  const administras = useAreas().areas.find((a) => a.area === areaId)?.administras === true;
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [concepto, setConcepto] = useState("");
  const [monto, setMonto] = useState("");
  const [porConfirmar, setPorConfirmar] = useState<PorConfirmar | null>(null);
  const [invitar, setInvitar] = useState(false);
  const comparte = useComparte();

  // un área de Casa de la plantilla genérica todavía no es del módulo: quien la administra la activa
  if (resumen.error) return comparte && nivel.define && resumen.error.codigo === "invalido" ? <Activar areaId={areaId} alCambiar={() => { resumen.recargar(); alCambiar(); }} /> : null;
  const datos = resumen.datos;
  if (!datos) return null;

  async function hacer(clave: string, f: () => Promise<string>) {
    setOcupado(clave);
    try {
      avisar(await f());
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
    } finally {
      setOcupado(null);
      resumen.recargar();
      alCambiar();
    }
  }

  const hecho = (q: Resumen["te_toca"][number]) =>
    hacer(q.quehacer, async () => {
      const r = await accion<{ ya_hecho: boolean; le_toca_a: string | null }>("casa.hacer_quehacer", { area: areaId, quehacer: q.quehacer, version: q.version, motivo: MOTIVO });
      return r.ya_hecho ? "Ya estaba hecho hoy" : `«${q.tarea}» hecho${r.le_toca_a ? `; sigue ${r.le_toca_a}` : ""}`;
    });

  /** Una operación de dinero: si pide confirmación (desde 5,000 pesos), se muestra y la persona la confirma. */
  async function dinero(clave: string, id: string, entrada: Record<string, unknown>, dicho: () => string) {
    setOcupado(clave);
    try {
      await accion(id, entrada);
      avisar(dicho());
      setPorConfirmar(null);
    } catch (e) {
      const detalle = e instanceof ErrorDeAccion ? (e.detalle as { confirmacion?: string; monto?: number } | undefined) : undefined;
      if (detalle?.confirmacion) setPorConfirmar({ texto: `Esto mueve ${pesosCentavos(detalle.monto ?? 0)}. ¿Lo confirmas?`, accion: id, entrada, codigo: detalle.confirmacion });
      else avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
    } finally {
      setOcupado(null);
      resumen.recargar();
      alCambiar();
    }
  }
  const registrarGasto = (ev: FormEvent) => {
    ev.preventDefault();
    const que = concepto.trim();
    if (!que || !monto.trim() || !nivel.escribe) return;
    void dinero("gasto", "casa.registrar_gasto", { area: areaId, concepto: que, monto: monto.trim(), motivo: MOTIVO }, () => {
      setConcepto("");
      setMonto("");
      return `Gasto «${que}» repartido`;
    });
  };
  // en una casa de una persona, «quién lo pidió» siempre es ella
  const conGente = datos.personas.length > 1;
  const pagos = (datos.saldos.por_moneda[datos.saldos.moneda_principal]?.pagos ?? []).filter((p) => p.de === datos.yo.persona || p.a === datos.yo.persona);

  return (
    <section className="casa-rapida" aria-label="Lo de hoy en casa">
      {datos.armar ? <ArmarCasa areaId={areaId} armado={datos.armar} personas={datos.personas} define={nivel.define} alCambiar={() => { resumen.recargar(); alCambiar(); }} /> : datos.para_empezar.length > 0 && <div className="hoja casa-bloque casa-empezar"><h2>Para empezar entre dos</h2><ul>{datos.para_empezar.map((paso) => <li key={paso}>{paso}</li>)}</ul></div>}
      {datos.te_toca.length > 0 && (
        <div className="hoja casa-bloque">
          <h2>Hacer ahora</h2>
          <ul className="casa-filas">
            {datos.te_toca.map((q) => (
              <li key={q.quehacer}>
                <span className={q.dias !== null && q.dias < 0 ? "casa-texto rojo" : "casa-texto"}>
                  {q.tarea}
                  {q.dias !== null && q.dias < 0 && <small>{`hace ${-q.dias} ${q.dias === -1 ? "día" : "días"}`}</small>}
                </span>
                {nivel.escribe && (
                  <button type="button" className="boton pri" disabled={ocupado !== null} onClick={() => void hecho(q)} aria-label={`Hecho: ${q.tarea}`}>
                    Hecho
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {datos.cuidados && <PagosCasa areaId={areaId} cuidados={datos.cuidados} hoy={hoyLocal()} escribe={nivel.escribe} conGente={conGente} alCambiar={() => { resumen.recargar(); alCambiar(); }} />}
      <Super areaId={areaId} datos={datos.super} escribe={nivel.escribe} conGente={conGente} alCambiar={() => { resumen.recargar(); alCambiar(); }} />
      <Despensa
        areaId={areaId}
        falta={datos.despensa.falta}
        todos={datos.despensa.todos ?? datos.despensa.falta}
        escribe={nivel.escribe}
        ocupado={ocupado !== null}
        alCambiar={() => { resumen.recargar(); alCambiar(); }}
        pasar={() => void hacer("despensa", async () => {
          const r = await accion<{ anadidos: string[]; ya_estaban: string[] }>("casa.pasar_a_super", { area: areaId, motivo: MOTIVO });
          return r.anadidos.length ? `${r.anadidos.length} ${r.anadidos.length === 1 ? "cosa pasó" : "cosas pasaron"} al súper` : "Ya estaba todo en la lista";
        })}
      />
      {datos.cuidados && <MantenimientoCasa areaId={areaId} filas={datos.cuidados.mantenimiento} hoy={hoyLocal()} escribe={nivel.escribe} alCambiar={() => { resumen.recargar(); alCambiar(); }} />}
      {datos.cuidados && <GarantiasCasa areaId={areaId} filas={datos.cuidados.garantias} hoy={hoyLocal()} puedeAnadir={datos.cuidados.con_garantias === true} escribe={nivel.escribe} alCambiar={() => { resumen.recargar(); alCambiar(); }} />}
      {(conGente || pagos.length > 0) && (
      <div className="hoja casa-bloque">
        <h2>
          Dinero <span className="gris">{pagos.length === 0 ? "a mano" : `${pagos.length} por saldar`}</span>
        </h2>
        {nivel.escribe && (
          <form className="casa-anadir casa-gasto" onSubmit={registrarGasto}>
            <Campo etiqueta="Gasto compartido" value={concepto} onChange={(e) => setConcepto(e.target.value)} placeholder="Súper del sábado" maxLength={200} />
            <Campo etiqueta="Monto" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="450.00" inputMode="decimal" />
            <button type="submit" className="boton pri" disabled={!concepto.trim() || !monto.trim() || ocupado !== null}>
              Repartir
            </button>
          </form>
        )}
        <ul className="casa-filas">
          {pagos.map((p) => {
            const debo = p.de === datos.yo.persona;
            return (
              <li key={`${p.de}-${p.a}`}>
                <span className="casa-texto">{debo ? `Le debes ${pesos(p.monto)} a ${p.a_nombre}` : `${p.de_nombre} te debe ${pesos(p.monto)}`}</span>
                {nivel.escribe && (
                  <button type="button" className="boton" disabled={ocupado !== null} onClick={() => void dinero("saldar", "casa.liquidar", debo ? { area: areaId, a: p.a, motivo: MOTIVO } : { area: areaId, de: p.de, a: p.a, motivo: MOTIVO }, () => "Saldado")}>
                    {debo ? "Saldar" : "Me pagó"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {porConfirmar && (
          <div className="casa-confirmar" role="alert">
            <p>{porConfirmar.texto}</p>
            <div className="casa-acciones">
              <button type="button" className="boton pri" disabled={ocupado !== null} onClick={() => void dinero("confirmar", porConfirmar.accion, { ...porConfirmar.entrada, confirmacion: porConfirmar.codigo }, () => "Hecho")}>
                Confirmar
              </button>
              <button type="button" className="boton" onClick={() => setPorConfirmar(null)}>
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>
      )}
      <div className="hoja casa-bloque casa-personas casa-compacta">
        <div className="casa-personas-titulo">
          <h3 className="casa-gente-titulo">Quién vive aquí</h3>
          {administras && <button type="button" className="boton" onClick={() => setInvitar(true)}>Invitar a alguien</button>}
        </div>
        <ul className="casa-gente">
          {datos.personas.map((p) => (
            <li key={p.persona}>
              <Avatar usuario={p.persona} nombre={p.nombre} />
              <span>{p.nombre}{p.persona === datos.yo.persona ? " (tú)" : p.estado === "invitada" ? " · aún no acepta" : ""}</span>
            </li>
          ))}
        </ul>
        {datos.personas.filter((p) => p.estado === "acceso").length === 1 && <p className="gris">Por ahora esta es una casa de una persona.{administras ? " Invita a alguien para compartir turnos y gastos." : ""}</p>}
        {datos.anotaciones_sin_cuenta > 0 && (
          <p className="casa-anotaciones" role="status">
            Hay {datos.anotaciones_sin_cuenta} {datos.anotaciones_sin_cuenta === 1 ? "persona anotada" : "personas anotadas"} sin cuenta: {datos.anotaciones_sin_cuenta === 1 ? "invítala o archívala" : "invítalas o archívalas"}. Mientras tanto no cuentan en turnos ni repartos.
          </p>
        )}
      </div>
      <DialogoCompartir areaId={areaId} abierto={invitar} onCerrar={() => setInvitar(false)} />
    </section>
  );
}

function Activar({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function activar() {
    setOcupado(true);
    try {
      const r = await accion<{ quehaceres: { sin_responsable: unknown[] } }>("casa.convertir_area", { area: areaId, motivo: "activar Casa compartida desde la web" });
      const sin = r.quehaceres.sin_responsable.length;
      avisar(sin ? `Casa compartida activada; ${sin} ${sin === 1 ? "quehacer queda" : "quehaceres quedan"} sin responsable` : "Casa compartida activada");
      alCambiar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo activar. Inténtalo otra vez.");
    } finally {
      setOcupado(false);
    }
  }
  return (
    <section className="casa-rapida" aria-label="Casa compartida">
      <div className="hoja casa-bloque">
        <h2>Casa compartida</h2>
        <p className="gris">Activa los turnos justos, los gastos con saldos y los avisos de lo que te toca. No se pierde nada de lo que ya tienes.</p>
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void activar()}>
          Activar
        </button>
      </div>
    </section>
  );
}
