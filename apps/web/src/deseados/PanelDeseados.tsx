import { Frasco } from "./Frasco.tsx";
import { resolverMarca } from "@nodo/core";
import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { monedaTexto, montoTexto, pesos } from "../lib/formato.ts";
import { taparImportes } from "../lib/oculto.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { leerEnlace, textoDeError } from "../lib/enlace.ts";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { OfertaPlegable } from "../ui/OfertaPlegable.tsx";
import { type Fila, FilaDeseado, PRIORIDADES } from "./FilaDeseado.tsx";
import { HojaDeHoras, horasDe, horasTexto, useVerEnHoras } from "./HorasDeTrabajo.tsx";
import "./deseados.css";

interface Resumen {
  moneda_principal: string;
  pendientes: Record<string, { n: number; total: string }>;
  deseados: Fila[];
  bajadas: { deseado: string; cosa: string; pct: number }[];
  ahorro: Record<string, { falta: string }>;
}
interface Gasto {
  concepto: string;
  monto: string;
  moneda: string;
  fecha: string;
  huella: string;
}

type Agrupar = "prioridad" | "para" | "nada";
const AGRUPAR: [Agrupar, string][] = [["prioridad", "Prioridad"], ["para", "Para"], ["nada", "Sin grupos"]];
const MOTIVO = "desde «Por comprar»";
const AVISO_ERROR = "No se pudo. Inténtalo otra vez.";
const dinero = (monto: string, moneda: string) => montoTexto(monto, moneda);
const esEnlace = (t: string) => /^https?:\/\//i.test(t);
const RANGO: Record<string, number> = { Alta: 0, Media: 1, Baja: 2 };

/** Primero lo más querido y, a igual prioridad, lo que antes se quiere (sin fecha, al final); el resto conserva el orden del resumen. */
const ordenar = (l: Fila[]) => [...l].sort((a, b) => (RANGO[a.prioridad ?? ""] ?? 3) - (RANGO[b.prioridad ?? ""] ?? 3) || (a.cuando ?? "9999").localeCompare(b.cuando ?? "9999"));

function grupos(lista: Fila[], por: Agrupar): { titulo: string | null; filas: Fila[] }[] {
  if (por === "nada") return [{ titulo: null, filas: lista }];
  const mapa = new Map<string, Fila[]>();
  for (const d of lista) {
    const k = por === "prioridad" ? (d.prioridad ?? "Sin prioridad") : (d.para ?? "Sin «para»");
    mapa.set(k, [...(mapa.get(k) ?? []), d]);
  }
  const claves = [...mapa.keys()].sort((a, b) => (por === "prioridad" ? (RANGO[a] ?? 3) - (RANGO[b] ?? 3) : a.startsWith("Sin ") ? 1 : b.startsWith("Sin ") ? -1 : a.localeCompare(b, "es")));
  return claves.map((k) => ({ titulo: k, filas: mapa.get(k)! }));
}

/** Lo que se hace con un toque desde el teléfono: desear algo (pegando su enlace), poner la prioridad, anotar el precio de hoy, marcar lo comprado y descartar. */
export function PanelDeseados({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const resumen = useAccion<Resumen>("deseados.resumen_deseados", { area: areaId, campos: ["deseados", "bajadas", "pendientes", "ahorro"] });
  const nivel = useNivel(areaId);
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [entrada, setEntrada] = useState("");
  // el enlace que espera su nombre: la tienda no dejó leer la página
  const [enlace, setEnlace] = useState("");
  const [precio, setPrecio] = useState("");
  const [moneda, setMoneda] = useState("MXN");
  const [foto, setFoto] = useState("");
  const [tiendaNueva, setTiendaNueva] = useState("");
  const [paraNuevo, setParaNuevo] = useState("");
  const [prioNueva, setPrioNueva] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const [nota, setNota] = useState<{ texto: string; error: boolean } | null>(null);
  const [agrupar, setAgrupar] = useState<Agrupar>("prioridad");
  const [editando, setEditando] = useState<string | null>(null);
  const [precioHoy, setPrecioHoy] = useState("");
  const [objetivoNuevo, setObjetivoNuevo] = useState("");
  const [objetivoAlta, setObjetivoAlta] = useState("");
  const [tienda, setTienda] = useState("");
  const [oferta, setOferta] = useState<Gasto | null>(null);
  const enHoras = useVerEnHoras(areaId);
  const [hoja, setHoja] = useState<{ deseo: Fila | null } | null>(null);

  // un área de «Por comprar» de la plantilla genérica todavía no es del módulo: quien la administra la activa
  if (resumen.error) return nivel.define && resumen.error.codigo === "invalido" ? <Activar areaId={areaId} alCambiar={() => { resumen.recargar(); alCambiar(); }} /> : null;
  const datos = resumen.datos;
  if (!datos) return null;

  async function hacer(clave: string, f: () => Promise<string>) {
    setOcupado(clave);
    try {
      avisar(await f());
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(null);
      resumen.recargar();
      alCambiar();
    }
  }

  const limpiar = () => {
    setEntrada("");
    setEnlace("");
    setPrecio("");
    setMoneda("MXN");
    setFoto("");
    setTiendaNueva("");
    setParaNuevo("");
    setPrioNueva("");
    setObjetivoAlta("");
    setNota(null);
  };

  /** Un enlace pegado: se lee la página y, si trae el nombre, se añade de una vez; si no, se pide el nombre y el enlace se queda. */
  async function desear(ev: FormEvent) {
    ev.preventDefault();
    const texto = entrada.trim();
    if (!texto || !nivel.escribe || leyendo) return;
    let cosa = esEnlace(texto) ? "" : texto;
    let url = esEnlace(texto) ? texto : enlace;
    let precioFinal = precio.trim();
    let monedaFinal = moneda;
    let fotoFinal = foto.trim();
    let tiendaFinal = tiendaNueva.trim();
    if (esEnlace(texto)) {
      setLeyendo(true);
      setNota(null);
      try {
        const lectura = await leerEnlace(areaId, texto);
        if (lectura.ya_guardado) {
          setNota({ texto: `Ya lo tienes guardado${lectura.ya_guardado.nombre ? `: «${lectura.ya_guardado.nombre}»` : ""}.`, error: false });
          return;
        }
        const p = lectura.propuesta;
        const sitio = resolverMarca(null, p.sitio)?.nombre ?? p.sitio;
        if (!tiendaFinal && p.sitio) tiendaFinal = sitio;
        if (!lectura.bloqueado) {
          cosa = p.titulo ?? "";
          if (!fotoFinal && p.imagen) fotoFinal = p.imagen;
          if (!precioFinal && p.precio && (p.precio.moneda === "MXN" || p.precio.moneda === "USD")) (precioFinal = p.precio.monto, monedaFinal = p.precio.moneda);
        }
        if (!cosa) {
          // sin nombre no se añade: el enlace espera y la tienda queda lista
          setEnlace(texto);
          setTiendaNueva(tiendaFinal);
          setEntrada("");
          setNota({ texto: `${lectura.bloqueado ? `${sitio} no dejó leer la página.` : "La página no dice cómo se llama."} Escribe el nombre y toca Añadir.`, error: false });
          return;
        }
      } catch (e) {
        // una dirección mal escrita se corrige; si el sitio no respondió, el enlace espera su nombre
        if (!(e instanceof ErrorDeAccion) || e.codigo === "invalido") setNota({ texto: textoDeError(e), error: true });
        else {
          setEnlace(texto);
          setEntrada("");
          setNota({ texto: `${textoDeError(e)} Escribe el nombre y toca Añadir.`, error: true });
        }
        return;
      } finally {
        setLeyendo(false);
      }
    }
    await hacer("desear", async () => {
      const opcionales = Object.fromEntries(Object.entries({ tienda: tiendaFinal, enlace: url, foto: fotoFinal, para: paraNuevo, prioridad: prioNueva, objetivo: objetivoAlta }).map(([k, v]) => [k, v.trim()] as const).filter(([, v]) => v));
      const r = await accion<{ repetido: boolean }>("deseados.desear", { area: areaId, cosa, ...(precioFinal ? { precio: precioFinal, moneda: monedaFinal } : {}), ...opcionales, motivo: MOTIVO });
      limpiar();
      if (r.repetido) return `«${cosa}» ya estaba en la lista`;
      return fotoFinal || !url ? `«${cosa}» añadido` : `«${cosa}» añadido; falta su foto`;
    });
  }

  const cambiar = (d: Fila, cambio: Record<string, unknown>, mensaje: string) =>
    hacer(d.deseado, async () => {
      await accion("deseados.cambiar_deseado", { area: areaId, deseado: d.deseado, ...cambio, motivo: MOTIVO });
      return mensaje;
    });

  const ponerFoto = async (d: Fila, url: string): Promise<boolean> => {
    let bien = false;
    await hacer(d.deseado, async () => {
      await accion("deseados.cambiar_deseado", { area: areaId, deseado: d.deseado, foto: url, motivo: MOTIVO });
      bien = true;
      return "Foto guardada; se está descargando";
    });
    return bien;
  };

  const anotarPrecio = (d: Fila, confirmar: boolean) =>
    hacer(d.deseado, async () => {
      const r = await accion<{ baja: { pct: number } | null; minimo_historico: boolean; ya_estaba: boolean }>("deseados.anotar_precio", { area: areaId, deseado: d.deseado, ...(confirmar ? {} : { precio: precioHoy.trim() }), ...(tienda.trim() ? { tienda: tienda.trim() } : {}), motivo: MOTIVO });
      setEditando(null);
      setPrecioHoy("");
      setTienda("");
      if (r.ya_estaba) return "Ya estaba anotado";
      return r.baja ? `Anotado; bajó ${r.baja.pct} %${r.minimo_historico ? ", el más bajo que has visto" : ""}` : "Precio anotado";
    });

  const comprado = (d: Fila) =>
    hacer(d.deseado, async () => {
      const r = await accion<{ gasto_sugerido: Gasto | null }>("deseados.comprado", { area: areaId, deseado: d.deseado, motivo: MOTIVO });
      // «Por comprar» no escribe en Finanzas: solo ofrece el gasto, y la persona decide dónde registrarlo
      setOferta(r.gasto_sugerido);
      return `«${d.cosa}» comprado`;
    });

  const descartar = (d: Fila) =>
    hacer(d.deseado, async () => {
      await accion("deseados.descartar", { area: areaId, deseado: d.deseado, motivo: MOTIVO });
      return `«${d.cosa}» descartado`;
    });

  const m = datos.moneda_principal;
  const total = datos.pendientes[m];
  const falta = datos.ahorro[m]?.falta;
  const lista = ordenar(datos.deseados);
  const primero = lista[0];
  const bajo = datos.bajadas.length;

  return (
    <section className="des-rapido" aria-label="Lo de hoy en Por comprar">
      <div className="hoja des-bloque">
        <h2>
          Por comprar <span className="gris">{lista.length === 0 ? "nada pendiente" : `${lista.length} ${lista.length === 1 ? "cosa" : "cosas"}`}</span>
        </h2>
        {lista.length > 0 && (
          <div className="des-cabecera">
          <div className="des-frasco-caja">
            <Frasco parte={total && Number(total.total) > 0 && falta !== undefined ? (Number(total.total) - Number(falta)) / Number(total.total) : 0} />
            <p className="gris">{falta !== undefined && total && falta !== total.total ? `Apartado ${taparImportes(dinero(String(Math.max(0, Number(total.total) - Number(falta)).toFixed(2)), m))} de ${taparImportes(dinero(total.total, m))}` : "Nada apartado todavía"}</p>
          </div>
          <dl className="des-resumen" aria-label="Resumen">
            <div>
              <dt>Suman</dt>
              <dd>{taparImportes(dinero(total?.total ?? "0", m))}</dd>
            </div>
            <div>
              <dt>Bajaron</dt>
              <dd>{bajo === 0 ? "ninguno" : `${bajo} de precio`}</dd>
            </div>
            {/* sin nada apartado, «te falta» es lo mismo que «suman» */}
            {falta !== undefined && falta !== total?.total && (
              <div>
                <dt>Te falta</dt>
                <dd>{taparImportes(dinero(falta, m))}</dd>
              </div>
            )}
            <div>
              <dt>Lo primero</dt>
              <dd>{primero?.prioridad ? primero.cosa : "Ponles prioridad"}</dd>
            </div>
          </dl>
          </div>
        )}
        {nivel.escribe && (
          <form className="des-anadir" onSubmit={(ev) => void desear(ev)}>
            <Campo
              etiqueta={enlace ? "Cómo se llama" : "Enlace o nombre"}
              value={entrada}
              onChange={(e) => setEntrada(e.target.value)}
              placeholder={enlace ? "Lavadora" : "Enlace o lo que quieres"}
              maxLength={2000}
              inputMode={enlace ? "text" : "url"}
              autoCapitalize={enlace ? "sentences" : "none"}
              ayuda={enlace ? "El enlace ya está guardado en la tienda." : "Con un enlace se llenan solos el nombre, el precio, la tienda y la foto."}
            />
            <button type="submit" className="boton pri" disabled={!entrada.trim() || ocupado !== null || leyendo} aria-busy={leyendo}>
              {leyendo ? "Leyendo…" : "Añadir"}
            </button>
            <p className={`des-ancho des-nota-enlace${nota?.error ? " des-error" : ""}`} role="status">
              {nota ? taparImportes(nota.texto) : null}
            </p>
            <details className="des-ancho des-mas">
              <summary>Más datos</summary>
              <div className="des-mas-campos">
                <Campo etiqueta="Precio" value={precio} onChange={(e) => setPrecio(e.target.value)} placeholder="2000.00" inputMode="decimal" />
                <Selector etiqueta="Moneda" value={moneda} onChange={(e) => setMoneda(e.target.value)}>
                  <option value="MXN">MXN</option>
                  <option value="USD">USD</option>
                </Selector>
                <Campo etiqueta="Tienda" value={tiendaNueva} onChange={(e) => setTiendaNueva(e.target.value)} placeholder="Tienda A" maxLength={200} />
                <Campo etiqueta="Para" value={paraNuevo} onChange={(e) => setParaNuevo(e.target.value)} placeholder="Casa nueva" maxLength={200} />
                <Selector etiqueta="Prioridad" value={prioNueva} onChange={(e) => setPrioNueva(e.target.value)}>
                  <option value="">Sin prioridad</option>
                  {PRIORIDADES.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </Selector>
                <Campo etiqueta="Avísame si baja a" value={objetivoAlta} onChange={(e) => setObjetivoAlta(e.target.value)} placeholder="1800.00" inputMode="decimal" ayuda="Tú anotas los precios; Nodo no revisa las tiendas." />
                <Campo etiqueta="Foto" type="url" inputMode="url" autoCapitalize="none" value={foto} onChange={(e) => setFoto(e.target.value)} placeholder="https://…/foto.jpg" maxLength={2000} ayuda="La dirección de la imagen misma." />
              </div>
            </details>
          </form>
        )}
        {lista.length > 1 && (
          <div className="des-agrupar" role="group" aria-label="Agrupar la lista">
            {AGRUPAR.map(([k, t]) => (
              <button key={k} type="button" className="boton" aria-pressed={agrupar === k} onClick={() => setAgrupar(k)}>
                {t}
              </button>
            ))}
          </div>
        )}
        {grupos(lista, agrupar).map((g) => (
          <div key={g.titulo ?? "todo"} className="des-grupo">
            {g.titulo && (
              <h3>
                {g.titulo} <span className="gris">{g.filas.length}</span>
              </h3>
            )}
            <ul className="des-filas">
              {g.filas.map((d) => (
                <FilaDeseado
                  key={d.deseado}
                  d={d}
                  bajo={datos.bajadas.find((b) => b.deseado === d.deseado)?.pct ?? null}
                  escribe={nivel.escribe}
                  ocupado={ocupado !== null}
                  editando={editando === d.deseado}
                  alPrioridad={(p) => void cambiar(d, { prioridad: p }, p ? `«${d.cosa}»: prioridad ${p.toLowerCase()}` : `«${d.cosa}» sin prioridad`)}
                  alFoto={(url) => ponerFoto(d, url)}
                  alComprado={() => void comprado(d)}
                  alDescartar={() => void descartar(d)}
                  horas={enHoras.activo && horasDe(d, enHoras.datos?.valores) !== null ? { texto: horasTexto(horasDe(d, enHoras.datos?.valores)!), abrir: () => setHoja({ deseo: d }) } : null}
                  alPrecio={() => (setEditando(editando === d.deseado ? null : d.deseado), setObjetivoNuevo(""))}
                  precio={
                    <>
                    <form
                      className="des-editor"
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        if (precioHoy.trim()) void anotarPrecio(d, false);
                      }}
                    >
                      <Campo etiqueta="Precio hoy" value={precioHoy} onChange={(e) => setPrecioHoy(e.target.value)} placeholder={d.precio ?? "0.00"} inputMode="decimal" />
                      <Campo etiqueta="Tienda" value={tienda} onChange={(e) => setTienda(e.target.value)} maxLength={200} />
                      <div className="des-acciones">
                        <button type="submit" className="boton pri" disabled={!precioHoy.trim() || ocupado !== null}>
                          Anotar
                        </button>
                        {d.precio !== null && (
                          <button type="button" className="boton" disabled={ocupado !== null} onClick={() => void anotarPrecio(d, true)}>
                            Sigue igual
                          </button>
                        )}
                      </div>
                    </form>
                    <form
                      className="des-editor"
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        if (!objetivoNuevo.trim()) return;
                        void cambiar(d, { objetivo: objetivoNuevo.trim() }, `«${d.cosa}»: te aviso si baja a ${dinero(objetivoNuevo.trim(), d.moneda)}`).then(() => setObjetivoNuevo(""));
                      }}
                    >
                      <Campo etiqueta="Avísame si baja a" value={objetivoNuevo} onChange={(e) => setObjetivoNuevo(e.target.value)} placeholder={d.objetivo ?? "0.00"} inputMode="decimal" ayuda="Tú anotas los precios; Nodo no revisa las tiendas. El aviso sale cuando el precio anotado llega a este." />
                      <div className="des-acciones">
                        <button type="submit" className="boton pri" disabled={!objetivoNuevo.trim() || ocupado !== null}>
                          Guardar aviso
                        </button>
                        {d.objetivo && (
                          <button type="button" className="boton" disabled={ocupado !== null} onClick={() => void cambiar(d, { objetivo: null }, `«${d.cosa}»: sin aviso de precio`)}>
                            Quitar aviso
                          </button>
                        )}
                      </div>
                    </form>
                    </>
                  }
                />
              ))}
            </ul>
          </div>
        ))}
        <PieDeHoras enHoras={enHoras} moneda={m} abrir={() => setHoja({ deseo: null })} />
        {hoja && <HojaDeHoras datos={enHoras.datos} deseo={hoja.deseo} activo={enHoras.activo} alCambiar={enHoras.cambiar} alCerrar={() => setHoja(null)} />}
        {oferta && <OfertaDeFinanzas gasto={oferta} alTerminar={() => setOferta(null)} />}
      </div>
    </section>
  );
}

/** Debajo de la lista: lo que vale una hora de tu trabajo y cómo se calcula, o cómo volver a ver los deseos en horas. */
function PieDeHoras({ enHoras, moneda, abrir }: { enHoras: ReturnType<typeof useVerEnHoras>; moneda: string; abrir: () => void }) {
  const v = enHoras.datos?.valores.find((x) => x.moneda === moneda);
  if (!enHoras.datos || enHoras.datos.sin_trabajo) return null;
  if (!enHoras.activo)
    return (
      <p className="des-pie">
        <button type="button" className="enlace-texto" onClick={() => enHoras.cambiar(true)}>
          Ver mis deseos en horas
        </button>
      </p>
    );
  return (
    <p className="des-pie">
      {v ? (
        <>
          Una hora de tu trabajo te deja <Mascara texto={montoTexto(v.por_hora, moneda)} />, ya con descuentos.{" "}
        </>
      ) : (
        "Aún no puedo decirte cuánto vale tu hora. "
      )}
      <button type="button" className="enlace-texto" onClick={abrir}>
        Cómo se calcula
      </button>
    </p>
  );
}

/**
 * Después de «Lo compré»: ofrece registrar el gasto en un área de Finanzas que la persona elige, con la acción pública de Finanzas y su
 * confirmación (desde 5,000 pesos). Nada se registra solo, y la huella evita que se repita.
 */
function OfertaDeFinanzas({ gasto, alTerminar }: { gasto: Gasto; alTerminar: () => void }) {
  const { areas } = useAreas();
  const avisar = useAviso();
  const finanzas = areas.filter((a) => a.modulo === "finanzas" && (a.nivel === "datos" || a.nivel === "definicion"));
  const [areaFin, setAreaFin] = useState("");
  const [cuenta, setCuenta] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [confirmar, setConfirmar] = useState<{ codigo: string; monto: number } | null>(null);
  const cuentas = useAccion<{ cuentas: { cuenta: string; nombre: string; moneda: string }[] }>(areaFin ? "finanzas.resumen" : null, { area: areaFin, campos: ["cuentas"] });
  const posibles = (cuentas.datos?.cuentas ?? []).filter((c) => c.moneda === gasto.moneda);

  async function registrar(codigo?: string) {
    setOcupado(true);
    try {
      await accion("finanzas.registrar_movimiento", { area: areaFin, cuenta, monto: gasto.monto, concepto: gasto.concepto, clase: "gasto", fecha: gasto.fecha, huella: gasto.huella, motivo: "compré algo de mi lista «Por comprar»", ...(codigo ? { confirmacion: codigo } : {}) });
      avisar("Gasto registrado en Finanzas");
      alTerminar();
    } catch (e) {
      const detalle = e instanceof ErrorDeAccion ? (e.detalle as { confirmacion?: string; monto?: number } | undefined) : undefined;
      if (detalle?.confirmacion) setConfirmar({ codigo: detalle.confirmacion, monto: detalle.monto ?? 0 });
      else avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="des-oferta" role="group" aria-label="Registrar el gasto en Finanzas">
      <p>{`¿Registrar el gasto de ${dinero(gasto.monto, gasto.moneda)} en Finanzas?`}</p>
      {finanzas.length === 0 ? (
        <p className="gris">No tienes un área de Finanzas donde escribir.</p>
      ) : (
        <>
          <Selector etiqueta="Área de Finanzas" value={areaFin} onChange={(e) => { setAreaFin(e.target.value); setCuenta(""); setConfirmar(null); }}>
            <option value="">Elige una</option>
            {finanzas.map((a) => (
              <option key={a.area} value={a.area}>
                {a.nombre}
              </option>
            ))}
          </Selector>
          {areaFin && (
            <Selector etiqueta="Cuenta" value={cuenta} onChange={(e) => { setCuenta(e.target.value); setConfirmar(null); }}>
              <option value="">{cuentas.cargando ? "Cargando…" : posibles.length ? "Elige una" : `Sin cuentas en ${gasto.moneda}`}</option>
              {posibles.map((c) => (
                <option key={c.cuenta} value={c.cuenta}>
                  {c.nombre}
                </option>
              ))}
            </Selector>
          )}
        </>
      )}
      {confirmar && <p role="alert">{`Esto mueve ${gasto.moneda === "MXN" ? pesos(confirmar.monto) : monedaTexto(confirmar.monto, gasto.moneda)}. ¿Lo confirmas?`}</p>}
      <div className="des-acciones">
        <button type="button" className="boton pri" disabled={!areaFin || !cuenta || ocupado} onClick={() => void registrar(confirmar?.codigo)}>
          {confirmar ? "Confirmar" : "Registrar gasto"}
        </button>
        <button type="button" className="boton" onClick={alTerminar}>
          No registrar
        </button>
      </div>
    </div>
  );
}

function Activar({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function activar() {
    setOcupado(true);
    try {
      const r = await accion<{ por_revisar: unknown[] }>("deseados.convertir_deseados", { area: areaId, motivo: "activar «Por comprar» desde la web" });
      avisar(r.por_revisar.length ? `«Por comprar» activado; ${r.por_revisar.length} registros por revisar` : "«Por comprar» activado");
      alCambiar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo activar. Inténtalo otra vez.");
    } finally {
      setOcupado(false);
    }
  }
  return (
    <OfertaPlegable clave={`deseados.${areaId}`} titulo="Por comprar, con seguimiento de precio">
      {(ahoraNo) => (
    <section className="des-rapido" aria-label="Activar «Por comprar»">
      <div className="hoja des-bloque oferta-hoja">
        <h2>Por comprar, con seguimiento de precio</h2>
        <p className="gris">Activa el historial de precios, lo que bajó, cuánto falta ahorrar contra tu presupuesto y los avisos. No se pierde nada de lo que ya tienes.</p>
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void activar()}>
          Activar
        </button>{" "}
        {ahoraNo}
      </div>
    </section>
      )}
    </OfertaPlegable>
  );
}
