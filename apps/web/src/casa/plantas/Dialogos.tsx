import { type FormEvent, useState } from "react";
import { ETIQUETA_DE_TIERRA, TIERRAS, type Tierra } from "@nodo/casa/plantas";
import { ErrorDeAccion, accion, useAccion } from "../../lib/api.ts";
import { hoyLocal } from "../../lib/formato.ts";
import { useAviso } from "../../ui/Aviso.tsx";
import { Campo, Selector } from "../../ui/Campo.tsx";
import { Dialogo } from "../../ui/Dialogo.tsx";
import { type FichaDePlanta, type ListaDePlantas, MOTIVO, type SalidaDePlantas, diaCorto, plantasTexto } from "./datos.ts";
import { PlantaDibujo } from "./Dibujo.tsx";

export const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");

const Acciones = ({ ocupado, enviar, cancelar }: { ocupado: boolean; enviar: string; cancelar: () => void }) => (
  <div className="acciones">
    <button type="button" className="boton" onClick={cancelar}>Cancelar</button>
    <button type="submit" className="boton pri" disabled={ocupado}>{ocupado ? "Guardando…" : enviar}</button>
  </div>
);

const AYUDA_TIERRA: Record<Tierra, string> = { seca: "Riégala más seguido", bien: "Todo igual", humeda: "Riégala menos seguido" };

/** Al tocar «Regar»: ¿cómo estaba la tierra? Con eso se ajusta el siguiente riego de esa planta. */
export function DialogoDeRiego({ areaId, planta, alCerrar, alTerminar }: { areaId: string; planta: FichaDePlanta; alCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState<Tierra | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function regar(tierra: Tierra) {
    setOcupado(tierra);
    setError(null);
    try {
      const r = await accion<{ ya_regada: boolean; frase: string; proximo_riego: string | null }>("casa.regar_planta", { area: areaId, planta: planta.planta, tierra, version: planta.version, motivo: MOTIVO });
      avisar(r.ya_regada ? `${planta.nombre} ya estaba regada hoy` : `${planta.nombre}: ${r.frase.charAt(0).toLowerCase()}${r.frase.slice(1)}${r.proximo_riego ? `. Toca el ${diaCorto(r.proximo_riego)}` : ""}`);
      alTerminar();
    } catch (e) {
      setError(mensajeDe(e));
      setOcupado(null);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={`Regar: ${planta.nombre}`} area="casa" clase="pl-ficha">
      <div className="pl-riego">
        <PlantaDibujo tipo={planta.tipo} postura={planta.postura} clase="pl-riego-dibujo" />
        <p className="pl-pregunta">¿Cómo estaba la tierra?</p>
        <div className="pl-tierras" role="group" aria-label="Cómo estaba la tierra">
          {TIERRAS.map((t) => (
            <button key={t} type="button" className={`boton pl-tierra-boton${t === "bien" ? " pri" : ""}`} disabled={ocupado !== null} aria-busy={ocupado === t} onClick={() => void regar(t)}>
              <b>{ETIQUETA_DE_TIERRA[t]}</b>
              <small>{AYUDA_TIERRA[t]}</small>
            </button>
          ))}
        </div>
        <p className="gris chica">Hoy se riega cada {planta.cada_dias === 1 ? "día" : `${planta.cada_dias} días`}{planta.es_sugerencia ? ", la sugerencia para este tipo" : ""}. Con lo que digas, Nodo ajusta el siguiente riego de esta planta.</p>
        {error && <p role="alert" className="inv-error">{error}</p>}
        <div className="acciones"><button type="button" className="boton" onClick={alCerrar}>Cancelar</button></div>
      </div>
    </Dialogo>
  );
}

/** Añadir una planta (nombre, tipo y cuarto; los días de riego son una sugerencia que se edita) o cambiar sus datos. */
export function DialogoDePlanta({ areaId, lista, cuartos, planta, cuartoInicial, alCerrar, alTerminar }: { areaId: string; lista: ListaDePlantas; cuartos: { nombre: string }[]; planta?: FichaDePlanta | undefined; cuartoInicial?: string | null | undefined; alCerrar: () => void; alTerminar: (id: string | null) => void }) {
  const avisar = useAviso();
  const editar = planta !== undefined;
  const [nombre, setNombre] = useState(planta?.nombre ?? "");
  const [tipo, setTipo] = useState(planta?.tipo ?? "hoja_grande");
  const [cuarto, setCuarto] = useState(planta?.cuarto ?? cuartoInicial ?? cuartos[0]?.nombre ?? "");
  const sugerido = lista.tipos.find((t) => t.tipo === tipo)?.dias ?? 7;
  const [dias, setDias] = useState(planta ? String(planta.cada_dias) : "");
  const [ultimo, setUltimo] = useState(hoyLocal());
  const [abono, setAbono] = useState(planta?.abono.cada_dias ? String(planta.abono.cada_dias) : "");
  const [nota, setNota] = useState(planta?.nota ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!nombre.trim()) return setError("Ponle un nombre a la planta.");
    if (!cuarto) return setError("Elige en qué cuarto está.");
    const d = dias.trim() ? Number(dias) : null;
    if (d !== null && (!Number.isInteger(d) || d < 1 || d > 90)) return setError("Los días de riego van de 1 a 90.");
    const a = abono.trim() ? Number(abono) : null;
    if (a !== null && (!Number.isInteger(a) || a < 7 || a > 365)) return setError("El abono va de 7 a 365 días, o déjalo vacío.");
    setOcupado(true);
    setError(null);
    try {
      let id = planta?.planta ?? null;
      if (!editar) {
        const r = await accion<{ planta: string }>("casa.anadir_planta", { area: areaId, nombre: nombre.trim(), tipo, cuarto, ...(d !== null ? { cada_dias: d } : {}), ...(ultimo ? { ultimo_riego: ultimo } : {}), ...(a !== null ? { abono_cada_dias: a } : {}), ...(nota.trim() ? { nota: nota.trim() } : {}), motivo: MOTIVO });
        id = r.planta;
      } else {
        const cambios: Record<string, unknown> = {};
        if (nombre.trim() !== planta.nombre) cambios.nombre = nombre.trim();
        if (tipo !== planta.tipo) cambios.tipo = tipo;
        if (cuarto !== planta.cuarto) cambios.cuarto = cuarto;
        if (d !== null && d !== planta.cada_dias) cambios.cada_dias = d;
        if (a !== (planta.abono.cada_dias ?? null)) cambios.abono_cada_dias = a;
        if (nota.trim() !== (planta.nota ?? "")) cambios.nota = nota.trim() || null;
        if (Object.keys(cambios).length) await accion("casa.cambiar_planta", { area: areaId, planta: planta.planta, version: planta.version, ...cambios, motivo: MOTIVO });
      }
      avisar(editar ? "Cambios guardados" : `«${nombre.trim()}» ya está en tus plantas`);
      alTerminar(id);
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={editar ? "Cambiar datos de la planta" : "Añadir una planta"} area="casa" clase="pl-ficha">
      <form onSubmit={(ev) => void guardar(ev)}>
        <div className="pl-vista"><PlantaDibujo tipo={tipo} clase="pl-vista-dibujo" /></div>
        <Campo etiqueta="Cómo se llama" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Pothos de la ventana" maxLength={60} autoFocus={!editar} />
        <Selector etiqueta="De qué tipo es (para su dibujo)" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {lista.tipos.map((t) => <option key={t.tipo} value={t.tipo}>{t.dibujo}</option>)}
        </Selector>
        <Selector etiqueta="Cuarto" value={cuarto} onChange={(e) => setCuarto(e.target.value)}>
          <option value="" disabled>Elige un cuarto</option>
          {cuartos.map((c) => <option key={c.nombre} value={c.nombre}>{c.nombre}</option>)}
        </Selector>
        <Campo etiqueta="Se riega cada (días)" type="number" inputMode="numeric" min={1} max={90} value={dias} onChange={(e) => setDias(e.target.value)} placeholder={String(editar ? planta.cada_dias : sugerido)} ayuda={editar ? "Si lo cambias, Nodo vuelve a contar desde su último riego." : `Si lo dejas vacío empieza con ${sugerido}: es solo una sugerencia para este tipo, no un consejo. Cámbialo si sabes más; se ajusta solo con lo que digas de la tierra.`} />
        {!editar && <Campo etiqueta="La última vez que la regaste" type="date" value={ultimo} max={hoyLocal()} onChange={(e) => setUltimo(e.target.value)} />}
        <Campo etiqueta="Abonar cada (días, si quieres un aviso)" type="number" inputMode="numeric" min={7} max={365} value={abono} onChange={(e) => setAbono(e.target.value)} placeholder="Sin aviso" />
        <Campo etiqueta="Nota (si quieres)" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={500} />
        {error && <p role="alert" className="inv-error">{error}</p>}
        <Acciones ocupado={ocupado} enviar={editar ? "Guardar" : "Añadir"} cancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}

/** «Voy a salir»: hasta cuándo y quién riega; al guardar dice qué le toca regar mientras. */
export function DialogoDeSalida({ areaId, alCerrar, alTerminar }: { areaId: string; alCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const gente = useAccion<{ yo: { persona: string }; personas: { persona: string; nombre: string; estado: "acceso" | "invitada" }[] }>("casa.resumen_casa", { area: areaId, campos: ["personas"] }).datos;
  const otras = gente?.personas.filter((p) => p.estado === "acceso" && p.persona !== gente.yo.persona) ?? [];
  const [riega, setRiega] = useState("");
  const [hasta, setHasta] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<SalidaDePlantas | null>(null);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    const quien = riega || otras[0]?.persona;
    if (!hasta) return setError("Di hasta cuándo no estás.");
    if (!quien) return setError("Para dejar quién riega, otra persona de la casa tiene que tener acceso a ella.");
    setOcupado(true);
    setError(null);
    try {
      setHecho(await accion<SalidaDePlantas>("casa.voy_a_salir", { area: areaId, hasta, riega: quien, motivo: MOTIVO }));
      avisar("Salida anotada");
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  if (hecho) {
    return (
      <Dialogo abierto onCerrar={() => { alCerrar(); alTerminar(); }} titulo="Todo listo para salir" area="casa" clase="pl-ficha">
        <p>{hecho.riega_nombre} riega hasta el {diaCorto(hecho.hasta)}. Mientras tanto toca:</p>
        {hecho.toca.length ? (
          <ul className="pl-sale">{hecho.toca.map((t) => <li key={t.planta}><b>{t.nombre}</b><small>{t.cuarto ?? "Sin cuarto"}, {t.riegos === 1 ? "1 riego" : `${t.riegos} riegos`}, desde el {diaCorto(t.proximo_riego)}</small></li>)}</ul>
        ) : (
          <p className="gris">Ninguna planta necesita agua antes de que vuelvas.</p>
        )}
        <div className="acciones"><button type="button" className="boton pri" onClick={() => { alCerrar(); alTerminar(); }}>Listo</button></div>
      </Dialogo>
    );
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Voy a salir" area="casa" clase="pl-ficha">
      <form onSubmit={(ev) => void guardar(ev)}>
        <Campo etiqueta="No estaré hasta el" type="date" value={hasta} min={hoyLocal()} onChange={(e) => setHasta(e.target.value)} />
        <Selector etiqueta="Quién riega mientras tanto" value={riega || otras[0]?.persona || ""} onChange={(e) => setRiega(e.target.value)} ayuda={otras.length ? "Le llega el aviso de regar a ella o a él, y no a ti." : "Aún no hay otra persona con acceso a esta casa."}>
          {otras.length === 0 && <option value="">Nadie más tiene acceso</option>}
          {otras.map((p) => <option key={p.persona} value={p.persona}>{p.nombre}</option>)}
        </Selector>
        {error && <p role="alert" className="inv-error">{error}</p>}
        <Acciones ocupado={ocupado} enviar="Anotar salida" cancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}

export { plantasTexto };
