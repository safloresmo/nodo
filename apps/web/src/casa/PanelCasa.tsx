import { type FormEvent, useEffect, useState } from "react";
import { Link } from "wouter";
import { agruparPorCuarto, hayVariosCuartos } from "@nodo/casa/cuartos";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { montoTexto, pesos as pesosCentavos } from "../lib/formato.ts";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { CasillaDeFinanzas, useFinanzas } from "../dinero/Casilla.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Avatar } from "../ui/Avatar.tsx";
import { useComparte } from "../compartir/comparte.ts";
import { DialogoCompartir } from "../compartir/Compartir.tsx";
import { ArmarCasa, type Armado } from "./Armar.tsx";
import { GarantiasCasa } from "./Garantias.tsx";
import { MantenimientoCasa } from "./Mantenimiento.tsx";
import { EnergiaDeCasa, type LecturaDeEnergia } from "./Energia.tsx";
import { PagosCasa, type Cuidados } from "./Pagos.tsx";
import { fechaCorta, hoyLocal } from "./fechas.ts";
import { Despensa, type Existencia } from "./Despensa.tsx";
import { MenuSemana } from "./Menu.tsx";
import { type DatosSuper, Super } from "./Super.tsx";
import { Casita, type NotaDeCuarto } from "./inventario/Casita.tsx";
import { PlantasDeCasa } from "./plantas/Bloque.tsx";
import { type FichaDePlanta, type ListaDePlantas, notaDePlantas } from "./plantas/datos.ts";
import "../ui/losa-areas.css";
import "./inventario/inventario.css";
import "./casa.css";

interface Resumen {
  yo: { persona: string };
  personas: { persona: string; nombre: string; estado: "acceso" | "invitada" }[];
  anotaciones_sin_cuenta: number;
  para_empezar: string[];
  armar?: Armado;
  cuidados?: Cuidados;
  energia?: LecturaDeEnergia;
  te_toca: { quehacer: string; version: number; tarea: string; dias: number | null }[];
  quehaceres: { quehacer: string; tarea: string; cada_dias: number | null; proxima: string | null; dias_desde: number | null; urgencia: number | null; cuarto?: string | null }[];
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
export function PanelCasa({ areaId, alCambiar, alFaltar }: { areaId: string; alCambiar: () => void; /** Avisa si el panel no se puede pintar (área de plantilla o lectura fallida): entonces los bloques del tablero no se esconden. */ alFaltar?: (falta: boolean) => void }) {
  const resumen = useAccion<Resumen>("casa.resumen_casa", { area: areaId, campos: ["personas", "anotaciones_sin_cuenta", "te_toca", "quehaceres", "super", "despensa", "saldos", "para_empezar", "armar", "cuidados", "energia"] });
  const plantas = useAccion<ListaDePlantas>("casa.ver_plantas", { area: areaId });
  const nivel = useNivel(areaId);
  const administras = useAreas().areas.find((a) => a.area === areaId)?.administras === true;
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [concepto, setConcepto] = useState("");
  const [monto, setMonto] = useState("");
  const f = useFinanzas({ area: areaId, clave: "gastos", concepto, monto });
  const [porConfirmar, setPorConfirmar] = useState<PorConfirmar | null>(null);
  const [invitar, setInvitar] = useState(false);
  const [cuarto, setCuarto] = useState<string | null>(null);
  const comparte = useComparte();

  const falla = !!resumen.error;
  useEffect(() => alFaltar?.(falla), [falla, alFaltar]);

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
    void dinero("gasto", "casa.registrar_gasto", { area: areaId, concepto: que, monto: monto.trim(), motivo: MOTIVO, ...f.campo() }, () => {
      setConcepto("");
      setMonto("");
      return `Gasto «${que}» repartido`;
    });
  };
  // en una casa de una persona, «quién lo pidió» siempre es ella
  const conGente = datos.personas.length > 1;
  const fichas = [datos.cuidados?.con_pagos, datos.despensa.todos?.length || datos.despensa.falta.length, true, datos.cuidados && (datos.cuidados.garantias.length || (nivel.escribe && datos.cuidados.con_garantias))].filter(Boolean).length;
  const c = datos.cuidados;
  const sinFichas = !c?.pagos?.length && !c?.mantenimiento.length && !c?.garantias.length && !datos.despensa.todos?.length && !datos.despensa.falta.length;
  // sin cuartos ni nada que listar, la casa y la frase caben en una sola tarjeta
  const enCalma = datos.te_toca.length === 0 && !datos.quehaceres.some((q) => q.cuarto || q.proxima);
  const pagos = (datos.saldos.por_moneda[datos.saldos.moneda_principal]?.pagos ?? []).filter((p) => p.de === datos.yo.persona || p.a === datos.yo.persona);

  return (
    <section className="casa-rapida" aria-label="Lo de hoy en casa">
      {datos.armar ? <ArmarCasa areaId={areaId} armado={datos.armar} personas={datos.personas} define={nivel.define} alCambiar={() => { resumen.recargar(); alCambiar(); }} /> : datos.para_empezar.length > 0 && <div className="hoja casa-bloque casa-empezar"><h2>Para empezar entre dos</h2><ul>{datos.para_empezar.map((paso) => <li key={paso}>{paso}</li>)}</ul></div>}
      <div className="casa-hoy" data-calma={enCalma || undefined}>
        <MapaDeQuehaceres areaId={areaId} plantas={plantas.datos?.plantas ?? []} quehaceres={datos.quehaceres} teToca={datos.te_toca} elegido={cuarto} enCalma={enCalma} alElegir={(c) => setCuarto((x) => (x === c ? null : c))} />
        {!enCalma && <HacerAhora quehaceres={datos.quehaceres} teToca={datos.te_toca} escribe={nivel.escribe} ocupado={ocupado !== null} hecho={(q) => void hecho(q)} cuarto={cuarto} alQuitarCuarto={() => setCuarto(null)} />}
      </div>
      <div className="casa-fichas" data-n={fichas} data-vacias={sinFichas || undefined}>
      {datos.cuidados && <PagosCasa areaId={areaId} cuidados={datos.cuidados} hoy={hoyLocal()} escribe={nivel.escribe} conGente={conGente} alCambiar={() => { resumen.recargar(); alCambiar(); }} />}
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
      <div className="casa-pila">
  {datos.cuidados && <MantenimientoCasa areaId={areaId} filas={datos.cuidados.mantenimiento} hoy={hoyLocal()} escribe={nivel.escribe} alCambiar={() => { resumen.recargar(); alCambiar(); }} />}
        <PlantasDeCasa areaId={areaId} lectura={plantas} escribe={nivel.escribe} alCambiar={() => { resumen.recargar(); alCambiar(); }} />
        <div className="hoja casa-bloque casa-inventario">
          <div>
            <h2>Inventario</h2>
            <p className="gris">Lo que hay en tu casa, por cuarto, con su garantía y sus papeles.</p>
          </div>
          <Link className="boton" href={`/a/${areaId}/casa/inventario`}>Abrir el inventario</Link>
        </div>
      </div>
      {datos.cuidados && <GarantiasCasa areaId={areaId} filas={datos.cuidados.garantias} hoy={hoyLocal()} puedeAnadir={datos.cuidados.con_garantias === true} escribe={nivel.escribe} alCambiar={() => { resumen.recargar(); alCambiar(); }} />}
      </div>
      <EnergiaDeCasa energia={datos.energia} />
      <MenuSemana areaId={areaId} escribe={nivel.escribe} define={nivel.define} alCambiar={() => { resumen.recargar(); alCambiar(); }} />
      <Super areaId={areaId} datos={datos.super} escribe={nivel.escribe} define={nivel.define} conGente={conGente} alCambiar={() => { resumen.recargar(); alCambiar(); }} />
      {(conGente || pagos.length > 0) && (
      <div className="hoja casa-bloque">
        <h2>
          Dinero <span className="gris">{pagos.length === 0 ? "a mano" : `${pagos.length} por saldar`}</span>
        </h2>
        {nivel.escribe && (
          <form className="casa-anadir casa-gasto" onSubmit={registrarGasto}>
            <Campo etiqueta="Gasto compartido" value={concepto} onChange={(e) => setConcepto(e.target.value)} placeholder="Súper del sábado" maxLength={200} />
            <Campo etiqueta="Monto" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="450.00" inputMode="decimal" />
            {concepto.trim() && monto.trim() && <CasillaDeFinanzas f={f} area={areaId} />}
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

const dias = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;

type Quehacer = Resumen["quehaceres"][number];

/** Cómo va un quehacer con periodo: una barra que se llena con los días desde la última vez y la frase que lo dice. */
function Urgencia({ q, hoy }: { q: Quehacer; hoy: string }) {
  const frase = q.dias_desde === null ? `Sin hacer aún; ${q.proxima ? (q.proxima <= hoy ? "toca ya" : `toca el ${fechaCorta(q.proxima, hoy)}`) : `toca cada ${q.cada_dias}`}` : `${q.dias_desde === 0 ? "Hoy" : `Hace ${dias(q.dias_desde)}`}; toca cada ${q.cada_dias}`;
  const lleno = Math.round(Math.min(q.urgencia!, 1) * 100);
  return (
    <>
      <small>{frase}</small>
      <span className={`prisa${q.urgencia! >= 1 ? " ya" : ""}`} role="progressbar" aria-label={`Qué tanto urge: ${q.tarea}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={lleno} aria-valuetext={frase}>
        <i style={{ width: `${lleno}%` }} />
      </span>
    </>
  );
}

const CUARTO = "nodo.casa.cuarto";
const leerCuarto = () => {
  try {
    return localStorage.getItem(CUARTO) === "1";
  } catch {
    return false;
  }
};

/** Lo que te toca hoy, primero lo que más urge según su periodo; con dos o más cuartos, también agrupado por cuarto. */
function HacerAhora({ quehaceres, teToca, escribe, ocupado, hecho, cuarto, alQuitarCuarto }: { quehaceres: Quehacer[]; teToca: Resumen["te_toca"]; escribe: boolean; ocupado: boolean; hecho: (q: Resumen["te_toca"][number]) => void; cuarto: string | null; alQuitarCuarto: () => void }) {
  const hoy = hoyLocal();
  const [porCuarto, setPorCuarto] = useState(leerCuarto);
  const porId = new Map(quehaceres.map((q) => [q.quehacer, q]));
  const ahora = [...teToca].sort((a, b) => (porId.get(b.quehacer)?.urgencia ?? -1) - (porId.get(a.quehacer)?.urgencia ?? -1));
  const todas = ahora.map((q) => ({ q, cuarto: porId.get(q.quehacer)?.cuarto ?? null, urgencia: porId.get(q.quehacer)?.urgencia ?? null }));
  const conCuartos = hayVariosCuartos(todas);
  const filas = cuarto ? todas.filter((x) => x.cuarto === cuarto) : todas;
  const proximos = quehaceres.filter((q) => !teToca.some((t) => t.quehacer === q.quehacer) && (!cuarto || q.cuarto === cuarto)).sort((a, b) => (a.proxima ?? "9999").localeCompare(b.proxima ?? "9999")).slice(0, 4);
  const elegir = (nuevo: boolean) => {
    setPorCuarto(nuevo);
    try {
      if (nuevo) localStorage.setItem(CUARTO, "1");
      else localStorage.removeItem(CUARTO);
    } catch {
      // sin almacenamiento la vista sigue, solo no se recuerda
    }
  };
  const grupos = conCuartos && porCuarto ? agruparPorCuarto(filas) : [{ cuarto: null, items: filas }];
  const fila = (q: Resumen["te_toca"][number]) => {
    const u = porId.get(q.quehacer);
    return (
      <li key={q.quehacer}>
        <span className={q.dias !== null && q.dias < 0 ? "casa-texto rojo" : "casa-texto"}>
          {q.tarea}
          {!u?.urgencia && q.dias !== null && q.dias < 0 && <small>{`hace ${-q.dias} ${q.dias === -1 ? "día" : "días"}`}</small>}
          {u && u.urgencia !== null && <Urgencia q={u} hoy={hoy} />}
        </span>
        {escribe && (
          <button type="button" className="boton pri" disabled={ocupado} onClick={() => hecho(q)} aria-label={`Hecho: ${q.tarea}`}>
            Hecho
          </button>
        )}
      </li>
    );
  };
  return (
    <div className="hoja casa-bloque casa-ahora">
      <h2>Hacer ahora{cuarto ? <span className="gris"> · {cuarto}</span> : null}</h2>
      {ahora.length === 0 && !cuarto && <p className="gris">Nada te toca por ahora. La casa va al corriente.</p>}
      {cuarto && (
        <div className="casa-filtro">
          <span className="gris">{filas.length ? `Solo lo de ${cuarto}.` : `Nada pendiente en ${cuarto}.`}</span>
          <button type="button" className="boton" onClick={alQuitarCuarto}>
            Ver todos
          </button>
        </div>
      )}
      {conCuartos && !cuarto && (
        <div className="super-vista casa-vista-par">
          <button type="button" className={porCuarto ? "boton" : "boton pri"} aria-pressed={!porCuarto} onClick={() => elegir(false)}>
            Por urgencia
          </button>
          <button type="button" className={porCuarto ? "boton pri" : "boton"} aria-pressed={porCuarto} onClick={() => elegir(true)}>
            Por cuarto
          </button>
        </div>
      )}
      <div className={grupos.length > 1 ? "casa-cuartos" : undefined}>
        {grupos.map((g) => (
          <div key={g.cuarto ?? "sin"} className="casa-cuarto">
            {conCuartos && porCuarto && <h3>{g.cuarto ?? "Sin cuarto"}</h3>}
            <ul className="casa-filas casa-urgencia">{g.items.map((x) => fila(x.q))}</ul>
          </div>
        ))}
      </div>
      {proximos.length > 0 && (
        <>
          <h3 className="casa-sigue">Lo que sigue</h3>
          <ul className="casa-filas casa-proximos">
            {proximos.map((q) => (
              <li key={q.quehacer}>
                <span className="casa-texto">
                  {q.tarea}
                  <small>
                    {q.proxima ? `Toca el ${fechaCorta(q.proxima, hoy)}` : `Toca cada ${q.cada_dias} días`}
                    {q.cuarto ? ` · ${q.cuarto}` : ""}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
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
      <div className="hoja casa-bloque oferta-hoja">
        <h2>Casa compartida</h2>
        <p className="gris">Activa los turnos justos, los gastos con saldos y los avisos de lo que te toca. No se pierde nada de lo que ya tienes.</p>
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void activar()}>
          Activar
        </button>
      </div>
    </section>
  );
}

/** La casa dibujada con los quehaceres de cada cuarto: lo que toca ahora y una marca en el que va atrasado. Sin cuartos, la casa entera. */
function MapaDeQuehaceres({ areaId, plantas, quehaceres, teToca, elegido, enCalma, alElegir }: { areaId: string; plantas: FichaDePlanta[]; quehaceres: Quehacer[]; teToca: Resumen["te_toca"]; elegido: string | null; enCalma: boolean; alElegir: (c: string) => void }) {
  const porId = new Map(quehaceres.map((q) => [q.quehacer, q]));
  const usados = [...new Set([...quehaceres.map((q) => q.cuarto), ...plantas.map((p) => p.cuarto)].filter((c): c is string => !!c))];
  // una casa que eligió sus cuartos los ve todos, en su orden; «Toda la casa» y «Otro» solo si tienen quehaceres
  const elegidos = useAccion<{ configurado: boolean; cuartos: { nombre: string; tipo: string; fijo: boolean; lecturas?: { temperatura?: { valor: number }; humedad?: { valor: number } } }[]; energia_mes?: { kwh: number; dias: number } | null; solar_mes?: { kwh: number } | null }>("casa.ver_cuartos", { area: areaId }).datos;
  usados.push(...(elegidos?.cuartos ?? []).filter((c) => c.lecturas && !usados.includes(c.nombre)).map((c) => c.nombre));
  const lista = elegidos?.configurado ? elegidos.cuartos.filter((c) => !c.fijo || usados.includes(c.nombre)) : [];
  const nombres = lista.length ? lista.map((c) => c.nombre) : usados;
  const tipoDe = new Map(lista.map((c) => [c.nombre, c.tipo]));
  const lecturasDe = new Map((elegidos?.cuartos ?? []).filter((c) => c.lecturas).map((c) => [c.nombre, c.lecturas!]));
  const fmt = (v: number) => v.toLocaleString("es-MX", { maximumFractionDigits: 1 });
  const energia = elegidos?.energia_mes;
  const atrasado = (q: Resumen["te_toca"][number]) => (q.dias !== null && q.dias < 0) || (porId.get(q.quehacer)?.urgencia ?? 0) >= 1;
  const conCuartos = nombres.length > 0;
  const cuartos = (conCuartos ? nombres : ["Toda la casa"]).map((cuarto) => ({ cuarto, ...(tipoDe.has(cuarto) ? { tipo: tipoDe.get(cuarto)! } : {}), cosas: 0, total: "0", sin_precio: 0 }));
  const notas: Record<string, NotaDeCuarto> = {};
  for (const c of cuartos) {
    const mios = teToca.filter((q) => (conCuartos ? porId.get(q.quehacer)?.cuarto === c.cuarto : true));
    const tarde = mios.filter(atrasado).length;
    const suyas = plantas.filter((p) => (conCuartos ? p.cuarto === c.cuarto : true));
    const deQuehaceres = mios.length === 0 ? "Al corriente" : `${mios.length} por hacer${tarde ? `, ${tarde} atrasado${tarde === 1 ? "" : "s"}` : ""}`;
    const dePlantas = notaDePlantas(suyas);
    const medido = lecturasDe.get(c.cuarto);
    const medidas = [medido?.temperatura ? `${fmt(medido.temperatura.valor)} °C` : "", medido?.humedad ? `${fmt(medido.humedad.valor)} %` : ""].filter(Boolean).join(" · ");
    const texto = [deQuehaceres, dePlantas, medidas].filter(Boolean).join(" · ");
    notas[c.cuarto] = { texto, etiqueta: texto, atrasado: tarde > 0 || suyas.some((p) => p.cuando === "atrasada") };
  }
  return (
    <div className="hoja casa-bloque inventario-pagina casa-mapa">
      <h2>La casa hoy</h2>
      <Casita cuartos={cuartos} elegido={elegido} alElegir={conCuartos ? alElegir : undefined} notas={notas} />
      {energia && <p className="gris" data-energia-mes>Este mes la casa lleva {fmt(energia.kwh)} kWh{elegidos?.solar_mes ? ` y el inversor solar ${fmt(elegidos.solar_mes.kwh)} kWh` : ""}.</p>}
      {enCalma && <p className="casa-calma">{quehaceres.length ? "Nada te toca por ahora. La casa va al corriente." : "Todavía no hay quehaceres en tu casa."}</p>}
      <p className="gris">{conCuartos ? "Toca un cuarto para ver solo lo suyo." : "Cuando un quehacer tenga cuarto, cada cuarto dirá lo que le toca."}</p>
      <Link className="boton" href={`/a/${areaId}/casa/cuartos`}>Tus cuartos</Link>
    </div>
  );
}
