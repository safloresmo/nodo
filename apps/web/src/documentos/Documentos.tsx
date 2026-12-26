import { type CSSProperties, useState } from "react";
import { Link, useLocation } from "wouter";
import type { PasoDeLista } from "@nodo/core";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PUNTOS } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { useYo } from "../sesion/SesionProvider.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { DibujoDeDocumento, pinturaDe } from "./Dibujo.tsx";
import { DialogoDeRenovar, EditorDeDocumento } from "./Editor.tsx";
import { ListaDeRenovar } from "./Lista.tsx";
import { ARTICULO, type DeAuto, type Documento, ETAPA_TEXTO, type Lectura, OPCIONES_DE_AVISO, anio, cuandoAvisa, diaMes, diaMesCorto, fechaCorta, venceTexto, yaLoRenove } from "./datos.ts";
import "./documentos.css";

const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? (e.codigo === "no_disponible" ? "Sin conexión: esto necesita señal." : e.message) : "No se pudo. Inténtalo otra vez.");
const oculta = (oculto: boolean, t: string | null | undefined) => (oculto ? PUNTOS : (t ?? ""));

/** Lo que se pide al abrir: los documentos de la persona. Vive aquí para que la lista y la ficha lean lo mismo. */
function useDocumentos() {
  const lectura = useAccion<Lectura>("nucleo.leer_documentos", {});
  const yo = useYo();
  return { lectura, persona: yo.nombre };
}

export function PaginaDeDocumentos() {
  const { lectura, persona } = useDocumentos();
  const [editando, setEditando] = useState(false);
  const vacia = lectura.datos !== undefined && lectura.datos.documentos.length === 0 && lectura.datos.de_auto.length === 0;
  return (
    <div className="pagina documentos-pagina" data-area="documentos">
      <Atras a="/yo" nombre="Yo" />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Documentos</h1>
        {/* vacía, la propia página ya ofrece «Añadir documento»: dos iguales a la vez sobran */}
        {!vacia && (
          <div className="botones">
            <button type="button" className="boton pri" onClick={() => setEditando(true)} disabled={lectura.datos === undefined}>
              Añadir documento
            </button>
          </div>
        )}
      </div>
      <Cargable lectura={lectura} que="tus documentos">
        {(l) => (
          <>
            <Portada l={l} persona={persona} alAnadir={() => setEditando(true)} alCambiar={lectura.recargar} />
            {editando && <EditorDeDocumento doc={null} persona={persona} hoy={l.hoy} seguroEnAuto={l.de_auto.length > 0} alCerrar={() => setEditando(false)} alGuardar={() => (setEditando(false), lectura.recargar())} />}
          </>
        )}
      </Cargable>
    </div>
  );
}

function Portada({ l, persona, alAnadir, alCambiar }: { l: Lectura; persona: string; alAnadir: () => void; alCambiar: () => void }) {
  const oculto = useOculto();
  if (l.documentos.length === 0 && l.de_auto.length === 0) {
    return (
      <Vacio titulo="Aún no tienes documentos">
        <p>Anota cuándo vencen tu licencia, tu INE, tu pasaporte y lo demás, y Nodo te avisa a tiempo. Solo guarda los últimos 4 dígitos, nunca el número completo, y nadie más los ve.</p>
        <button type="button" className="boton pri" onClick={alAnadir}>
          Añadir documento
        </button>
      </Vacio>
    );
  }
  const total = l.documentos.length + l.de_auto.length;
  const conLista = l.documentos.find((d) => d.lista.length > 0);
  // los próximos avisos: la primera etapa que aún no llega de cada documento, en orden
  const proximos = l.documentos
    .flatMap((d) => d.avisos.filter((e) => !e.ya && e.etapa !== "dia").slice(0, 1).map((e) => ({ d, e })))
    .sort((a, b) => a.e.fecha.localeCompare(b.e.fecha))
    .slice(0, 6);
  return (
    <>
      <div className="doc-tarjetas" data-n={total}>
        {l.documentos.map((d) => (
          <TarjetaDeDocumento key={d.id} d={d} hoy={l.hoy} persona={persona} />
        ))}
        {l.de_auto.map((s) => (
          <TarjetaDeAuto key={s.tramite} s={s} persona={persona} hoy={l.hoy} />
        ))}
      </div>
      {(proximos.length > 0 || conLista) && (
        <div className="doce">
          {proximos.length > 0 && (
            <section className="hoja" style={{ "--n": conLista ? 7 : 12 } as CSSProperties} aria-labelledby="doc-proximos">
              <h2 id="doc-proximos">Los próximos avisos</h2>
              <ul className="renglones">
                {proximos.map(({ d, e }) => (
                  <li key={`${d.id}-${e.etapa}`}>
                    <span className="crece">
                      <b>{d.tipo === "otro" ? <Mascara texto={oculta(oculto, d.nombre)} /> : d.nombre}</b>
                      <small>{e.etapa === "segundo" ? `Segundo aviso, si no ${ARTICULO[d.tipo].startsWith("la ") ? "la" : "lo"} has renovado` : d.tipo === "pasaporte" ? "Hay países que piden 6 meses de vigencia para entrar" : d.detalle ? <Mascara texto={oculta(oculto, d.detalle)} /> : "Primer aviso"}</small>
                    </span>
                    <span className="der">
                      {diaMes(e.fecha)}
                      <small>{ETAPA_TEXTO[e.etapa](e.antes)}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {conLista && <ListaDeLaPortada key={conLista.id} d={conLista} conAvisos={proximos.length > 0} alCambiar={alCambiar} />}
        </div>
      )}
      <p className="pie-pagina">Los dibujos son genéricos. Aquí no van fotos ni números completos: con el tipo y la fecha basta.</p>
    </>
  );
}

function ListaDeLaPortada({ d, conAvisos, alCambiar }: { d: Documento; conAvisos: boolean; alCambiar: () => void }) {
  const { lista, ocupado, cambiar } = useLista(d, alCambiar);
  const hechos = lista.filter((p) => p.hecho).length;
  return (
    <section className="hoja" style={{ "--n": conAvisos ? 5 : 12 } as CSSProperties} aria-labelledby="doc-renovar">
      <h2 id="doc-renovar">
        Para renovar {ARTICULO[d.tipo]}
        <span>
          {hechos} de {lista.length}
        </span>
      </h2>
      <ListaDeRenovar lista={lista} editable completa={false} ocupado={ocupado} alCambiar={cambiar} />
    </section>
  );
}

/** La lista de un documento con su cambio al instante: se guarda entera y, si falla, vuelve a como estaba. */
function useLista(d: Documento, alGuardar: () => void) {
  const avisar = useAviso();
  const [local, setLocal] = useState<{ version: number; lista: PasoDeLista[] } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // lo guardado manda hasta que llega la recarga: si no, el siguiente cambio saldría con la versión vieja y se perdería
  const vigente = local && local.version >= d.version ? local : d;
  const { lista, version } = vigente;
  async function cambiar(nueva: PasoDeLista[]) {
    if (ocupado) return;
    setLocal({ version, lista: nueva.map((p, i) => ({ ...p, id: p.id || `nuevo-${i}` })) });
    setOcupado(true);
    try {
      const r = await accion<{ documento: Documento }>("nucleo.cambiar_lista_de_documento", { documento: d.id, version, lista: nueva.map((p) => ({ ...(p.id ? { id: p.id } : {}), texto: p.texto, detalle: p.detalle ?? null, hecho: p.hecho })) });
      setLocal({ version: r.documento.version, lista: r.documento.lista });
      alGuardar();
    } catch (e) {
      setLocal(null);
      avisar(mensajeDe(e));
      alGuardar();
    }
    setOcupado(false);
  }
  return { lista, version, ocupado, cambiar };
}

function TarjetaDeDocumento({ d, hoy, persona }: { d: Documento; hoy: string; persona: string }) {
  const oculto = useOculto();
  return (
    <Link href={`/documentos/${d.id}`} className="hoja doc-tarjeta" style={{ "--pintura": pinturaDe(d.tipo) } as CSSProperties} aria-label={`${d.tipo === "otro" && oculto ? "Documento" : d.nombre}, ${d.falta === "Vencido" ? "vencido" : `vence en ${d.falta}`}`}>
      <div className="doc-escena">
        <DibujoDeDocumento doc={d} nombre={persona} />
      </div>
      <div className="doc-cuerpo">
        <div className="doc-linea">
          <div>
            <h2>
              <Mascara texto={d.tipo === "otro" ? oculta(oculto, d.nombre) : d.nombre} />
            </h2>
            {d.detalle && (
              <p>
                <Mascara texto={oculta(oculto, d.detalle)} />
              </p>
            )}
          </div>
          <p className="doc-falta">
            <b className={d.dias < 0 ? "vencido" : undefined}>{d.falta}</b>
            <span>{d.dias < 0 ? `venció el ${diaMesCorto(d.vence)}` : d.dias <= 99 ? diaMes(d.vence) : fechaCorta(d.vence)}</span>
          </p>
        </div>
        <p className="doc-pie">
          Avisa {OPCIONES_DE_AVISO.find((o) => o.dias === d.avisar_dias)?.texto ?? `${d.avisar_dias} días`} antes<span>{cuandoAvisa(d, hoy)}</span>
        </p>
      </div>
    </Link>
  );
}

/** El seguro que ya lleva Auto: se ve igual, pero se cambia allá. */
function TarjetaDeAuto({ s, persona, hoy }: { s: DeAuto; persona: string; hoy: string }) {
  const oculto = useOculto();
  return (
    <Link href={`/a/${s.area}`} className="hoja doc-tarjeta" style={{ "--pintura": pinturaDe("seguro") } as CSSProperties} aria-label={`Seguro del auto, viene de Auto: ${s.falta}`}>
      <div className="doc-escena">
        <DibujoDeDocumento doc={{ tipo: "seguro", detalle: s.quien, ultimos: null, vence: s.vence }} nombre={persona} />
      </div>
      <div className="doc-cuerpo">
        <div className="doc-linea">
          <div>
            <h2>Seguro del auto</h2>
            <p>
              <Mascara texto={oculta(oculto, s.quien ?? s.auto)} />
            </p>
          </div>
          <p className="doc-falta">
            <b className={s.dias < 0 ? "vencido" : undefined}>{s.falta}</b>
            <span>{s.dias <= 99 ? diaMes(s.vence) : fechaCorta(s.vence)}</span>
          </p>
        </div>
        <p className="doc-pie">
          Viene de Auto: ahí se cambia<span>{s.dias < 0 ? "venció" : hoy <= s.vence ? "ver en Auto" : ""}</span>
        </p>
      </div>
    </Link>
  );
}

export function FichaDeDocumento({ id }: { id: string }) {
  const { lectura, persona } = useDocumentos();
  return (
    <div className="pagina documentos-pagina" data-area="documentos">
      <Atras a="/documentos" nombre="Documentos" />
      <Cargable lectura={lectura} que="tu documento">
        {(l) => {
          const d = l.documentos.find((x) => x.id === id);
          return d ? <Ficha d={d} l={l} persona={persona} recargar={lectura.recargar} /> : (
            <Vacio titulo="Ese documento ya no está">
              <p>Puede que lo hayas quitado. Los que tienes están en la lista.</p>
              <Link href="/documentos" className="boton enlace-boton">
                Ver mis documentos
              </Link>
            </Vacio>
          );
        }}
      </Cargable>
    </div>
  );
}

function Ficha({ d, l, persona, recargar }: { d: Documento; l: Lectura; persona: string; recargar: () => Promise<void> | void }) {
  const oculto = useOculto();
  const avisar = useAviso();
  const [, ir] = useLocation();
  const [dialogo, setDialogo] = useState<"renovar" | "editar" | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const { lista, version, ocupado: ocupadaLista, cambiar } = useLista(d, recargar);
  const hechos = lista.filter((p) => p.hecho).length;
  const titulo = d.tipo === "otro" ? oculta(oculto, d.nombre) : d.nombre;

  async function cambiarAviso(cambio: { avisar_dias?: number; agenda?: boolean }) {
    setOcupado(true);
    try {
      await accion("nucleo.guardar_documento", { documento: d.id, version, ...cambio });
      await recargar();
    } catch (e) {
      avisar(mensajeDe(e));
      await recargar();
    }
    setOcupado(false);
  }
  async function quitar() {
    setOcupado(true);
    try {
      const r = await accion<{ version: number }>("nucleo.archivar_documento", { documento: d.id, version: d.version });
      ir("/documentos");
      avisar("Documento quitado", async () => {
        try {
          await accion("nucleo.archivar_documento", { documento: d.id, version: r.version, archivado: false });
          avisar("Documento de vuelta");
        } catch (e) {
          avisar(mensajeDe(e));
        }
      });
    } catch (e) {
      avisar(mensajeDe(e));
      setOcupado(false);
    }
  }

  return (
    <>
      <section className="hoja doc-hero" style={{ "--pintura": pinturaDe(d.tipo) } as CSSProperties} aria-labelledby="doc-titulo">
        <div className="doc-escena">
          <DibujoDeDocumento doc={d} nombre={persona} />
        </div>
        <div className="doc-datos">
          <div>
            <h1 id="doc-titulo">
              <Mascara texto={titulo} />
            </h1>
            {(d.detalle || d.ultimos) && (
              <p className="gris">
                {d.detalle && <Mascara texto={oculta(oculto, d.detalle)} />}
                {d.detalle && d.ultimos ? ", " : ""}
                {d.ultimos && (
                  <>
                    termina en <Mascara texto={oculta(oculto, d.ultimos)} />
                  </>
                )}
              </p>
            )}
          </div>
          <div>
            <p className="cifra">
              <span className={d.dias < 0 ? "vencido" : undefined}>{d.dias < 0 ? "Vencido" : d.falta}</span> <small>{venceTexto(d)}</small>
            </p>
            {d.avance !== null && d.expedido && (
              <>
                <div className="vigencia" role="img" aria-label={`Vigencia del ${diaMes(d.expedido)} de ${anio(d.expedido)} al ${diaMes(d.vence)} de ${anio(d.vence)}. Ya pasó el ${d.avance} por ciento.`}>
                  <i style={{ width: `${d.avance}%` }} />
                </div>
                <p className="eje">
                  <span>{fechaCorta(d.expedido)}</span>
                  <span>{fechaCorta(d.vence)}</span>
                </p>
              </>
            )}
            {d.nota && <p className="chica nota-doc">{d.nota}</p>}
          </div>
          <div className="botones">
            <button type="button" className="boton pri" onClick={() => setDialogo("renovar")}>
              {yaLoRenove(d.tipo)}
            </button>
            <button type="button" className="boton" onClick={() => setDialogo("editar")}>
              Cambiar datos
            </button>
          </div>
        </div>
      </section>
      <div className="doce">
        <section className="hoja" style={{ "--n": 7 } as CSSProperties} aria-labelledby="doc-falta">
          <h2 id="doc-falta">
            Qué hace falta para renovar
            <span>
              {hechos} de {lista.length}
            </span>
          </h2>
          <ListaDeRenovar lista={lista} editable ocupado={ocupadaLista} alCambiar={cambiar} />
          <p className="chica">Esta lista la escribes tú. Se guarda para la próxima renovación.</p>
        </section>
        <section className="hoja" style={{ "--n": 5 } as CSSProperties} aria-labelledby="doc-avisa">
          <h2 id="doc-avisa">Cuándo te avisa</h2>
          <ul className="renglones avisos">
            {d.avisos.map((e) => (
              <li key={e.etapa}>
                <span className="crece">
                  <b>{ETAPA_TEXTO[e.etapa](e.antes)}</b>
                  <small>{diaMes(e.fecha)}</small>
                </span>
                <span className="der">{e.ya ? <span className="ya">Ya avisó</span> : "Pendiente"}</span>
              </li>
            ))}
          </ul>
          <fieldset className="primer-aviso">
            <legend>Primer aviso</legend>
            <div className="segmentos ancho" role="group" aria-label="Primer aviso">
              {OPCIONES_DE_AVISO.map((o) => (
                <button key={o.dias} type="button" aria-pressed={d.avisar_dias === o.dias} disabled={ocupado || ocupadaLista} onClick={() => d.avisar_dias !== o.dias && void cambiarAviso({ avisar_dias: o.dias })}>
                  {o.texto}
                </button>
              ))}
            </div>
          </fieldset>
          <button type="button" className="interruptor" aria-pressed={d.agenda} disabled={ocupado || ocupadaLista} onClick={() => void cambiarAviso({ agenda: !d.agenda })}>
            <span>
              Ponerlo en mi agenda
              <small>Sale en el resumen de Inicio</small>
            </span>
            <i aria-hidden="true" />
          </button>
        </section>
      </div>
      {d.renovaciones.length > 0 && (
        <section className="hoja" aria-labelledby="doc-historial">
          <h2 id="doc-historial">Renovaciones anteriores</h2>
          <ul className="renglones">
            {[...d.renovaciones].reverse().map((r) => (
              <li key={`${r.vencia}-${r.renovado}`}>
                <span className="crece">
                  <b>Vencía el {fechaCorta(r.vencia)}</b>
                </span>
                <span className="der">Renovado el {fechaCorta(r.renovado)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {dialogo === "renovar" && <DialogoDeRenovar doc={d} hoy={l.hoy} alCerrar={() => setDialogo(null)} alRenovar={() => (setDialogo(null), void recargar(), avisar("Renovado: la fecha anterior quedó en el historial"))} />}
      {dialogo === "editar" && <EditorDeDocumento doc={d} persona={persona} hoy={l.hoy} seguroEnAuto={l.de_auto.length > 0} alCerrar={() => setDialogo(null)} alGuardar={() => (setDialogo(null), void recargar())} alQuitar={() => (setDialogo(null), void quitar())} />}
    </>
  );
}
