import { PASILLOS, pasilloDe } from "@nodo/casa/pasillo";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { montoTexto, pesos as pesosCentavos } from "../lib/formato.ts";
import { useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { montoInicial } from "./fechas.ts";
import { Miniatura } from "./Miniatura.tsx";
import { Canasta } from "./dibujos.tsx";
import { LUGARES, agruparPorLugar, analizarLista, siguienteLugar } from "./lista.ts";

export interface FilaSuper {
  registro: string;
  version: number;
  cosa: string;
  cantidad: string | null;
  nota?: string | null;
  lugar: string | null;
  precio?: string | null;
  foto?: boolean;
  foto_buscada?: boolean;
  pidio?: string;
}
export interface DatosSuper {
  pendientes: FilaSuper[];
  comprados: FilaSuper[];
  frecuentes: string[];
  /** El área ya guarda precios (las anteriores se ponen al día desde su menú). */
  con_precio?: boolean;
  con_foto?: boolean;
  total_estimado?: string;
  sin_precio?: number;
  total_comprado?: string;
  ultimos_precios?: { cosa: string; precio: string }[];
}

const MOTIVO = "desde Casa";
const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
const clave = (t: string) => t.trim().toLowerCase();
const CUENTA = "nodo.casa.cuenta";
const PASILLO = "nodo.casa.pasillo";
const leerPasillo = () => {
  try {
    return localStorage.getItem(PASILLO) === "1";
  } catch {
    return false;
  }
};

/** La lista del súper: añadir con texto libre, marcar tachando, lo comprado plegado, vaciarlo y, si la persona quiere, registrar el gasto. */
export function Super({ areaId, datos, escribe, conGente, alCambiar }: { areaId: string; datos: DatosSuper; escribe: boolean; conGente: boolean; alCambiar: () => void }) {
  const avisar = useAviso();
  const finanzas = useAreas().areas.filter((a) => a.modulo === "finanzas" && a.nivel !== "leer");
  const [texto, setTexto] = useState("");
  const [anadiendo, setAnadiendo] = useState(false);
  // lo recién marcado se queda tachado en su lugar un instante, para que la lista no salte
  const [tachados, setTachados] = useState<Map<string, { fila: FilaSuper; indice: number }>>(new Map());
  const [gasto, setGasto] = useState(false);
  const [poniendoPrecio, setPoniendoPrecio] = useState<string | null>(null);
  const [precioTexto, setPrecioTexto] = useState("");
  const [fotoMenu, setFotoMenu] = useState<string | null>(null);
  const [porPasillo, setPorPasillo] = useState(leerPasillo);
  const cambiarVista = () => {
    const nuevo = !porPasillo;
    setPorPasillo(nuevo);
    try {
      if (nuevo) localStorage.setItem(PASILLO, "1");
      else localStorage.removeItem(PASILLO);
    } catch {
      // sin almacenamiento la vista sigue, solo no se recuerda
    }
  };

  const lugarDe = new Map([...datos.pendientes, ...datos.comprados].filter((f) => f.lugar).map((f) => [clave(f.cosa), f.lugar!]));
  const conPrecio = datos.con_precio === true;
  const ultimoPrecio = new Map((datos.ultimos_precios ?? []).map((u) => [clave(u.cosa), u.precio]));
  const visibles = datos.pendientes.slice();
  for (const [registro, { fila, indice }] of tachados) if (!visibles.some((f) => f.registro === registro)) visibles.splice(Math.min(indice, visibles.length), 0, fila);

  const refrescar = () => alCambiar();

  // lo que se quedó sin buscar (límite o servicio caído) se intenta una vez al abrir la lista: hasta 3 renglones, sin repetir
  const reintento = useRef(false);
  useEffect(() => {
    if (reintento.current || !escribe || !datos.con_foto) return;
    reintento.current = true;
    const faltan = datos.pendientes.filter((f) => !f.foto && !f.foto_buscada).slice(0, 3);
    if (!faltan.length) return;
    void (async () => {
      for (const f of faltan) await accion("casa.buscar_foto", { area: areaId, producto: f.registro, motivo: MOTIVO }).catch(() => undefined);
      refrescar();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datos.con_foto]);

  async function poner(cosas: { cosa: string; cantidad: string | null }[]) {
    if (!cosas.length) return;
    setAnadiendo(true);
    try {
      let nuevas = 0;
      for (const c of cosas) {
        const r = await accion<{ repetido: boolean; registro: string }>("casa.anadir_al_super", { area: areaId, cosa: c.cosa, ...(c.cantidad ? { cantidad: c.cantidad } : {}), ...(lugarDe.get(clave(c.cosa)) ? { lugar: lugarDe.get(clave(c.cosa)) } : {}), ...(conPrecio && ultimoPrecio.get(clave(c.cosa)) ? { precio: ultimoPrecio.get(clave(c.cosa)) } : {}), motivo: MOTIVO });
        if (!r.repetido) {
          nuevas++;
          // la foto se busca aparte y sin esperar: el renglón ya quedó en la lista, salga o no
          if (datos.con_foto) void accion("casa.buscar_foto", { area: areaId, producto: r.registro, motivo: MOTIVO }).then(refrescar, () => undefined);
        }
      }
      setTexto("");
      avisar(nuevas === 0 ? (cosas.length === 1 ? `«${cosas[0]!.cosa}» ya estaba en la lista` : "Ya estaba todo en la lista") : nuevas === 1 ? `«${cosas[0]!.cosa}» añadido al súper` : `${nuevas} cosas añadidas`);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setAnadiendo(false);
      refrescar();
    }
  }
  const anadir = (ev: FormEvent) => {
    ev.preventDefault();
    void poner(analizarLista(texto));
  };

  async function marcar(f: FilaSuper, indice: number) {
    setTachados((m) => new Map(m).set(f.registro, { fila: f, indice }));
    const soltar = () => window.setTimeout(() => setTachados((m) => { const n = new Map(m); n.delete(f.registro); return n; }), 1200);
    try {
      const r = await accion<{ ya_estaba: boolean; despensa: { producto: string; suma: number; cantidad: number; registrado: boolean } | null }>("casa.marcar_comprado", { area: areaId, producto: f.registro, motivo: MOTIVO });
      // si el área no guarda lo sumado, el aviso de deshacer lo resta a mano; si lo guarda, lo resta la acción
      const sumo = r.despensa && !r.despensa.registrado ? r.despensa : null;
      avisar(r.ya_estaba ? `«${f.cosa}» ya estaba comprado` : `«${f.cosa}» comprado${r.despensa ? ` · en la despensa hay ${r.despensa.cantidad}` : ""}`, () => void devolver(f, false, sumo));
    } catch (e) {
      setTachados((m) => { const n = new Map(m); n.delete(f.registro); return n; });
      avisar(mensajeDe(e));
    } finally {
      soltar();
      refrescar();
    }
  }
  async function devolver(f: FilaSuper, aviso = true, sumo?: { producto: string; suma: number } | null) {
    setTachados((m) => { const n = new Map(m); n.delete(f.registro); return n; });
    try {
      const r = await accion<{ despensa: { suma: number; cantidad: number } | null }>("casa.marcar_comprado", { area: areaId, producto: f.registro, comprado: false, motivo: MOTIVO });
      // si al comprarlo se sumó a la despensa, deshacer lo resta
      if (sumo) await accion("casa.ajustar_despensa", { area: areaId, producto: sumo.producto, cambio: -sumo.suma, motivo: MOTIVO });
      if (aviso) avisar(`«${f.cosa}» vuelve a la lista${r.despensa ? ` · en la despensa hay ${r.despensa.cantidad}` : ""}`);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      refrescar();
    }
  }
  async function cambiarRenglon(f: FilaSuper, cambio: { lugar?: string | null; precio?: string | null; foto?: null }) {
    try {
      await accion("casa.cambiar_renglon", { area: areaId, producto: f.registro, ...cambio, motivo: MOTIVO });
      if (cambio.lugar !== undefined) avisar(cambio.lugar ? `«${f.cosa}»: ${cambio.lugar}` : `«${f.cosa}» sin lugar`);
      setPoniendoPrecio(null);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      refrescar();
    }
  }
  async function otraFoto(f: FilaSuper) {
    try {
      const r = await accion<{ foto: string }>("casa.buscar_foto", { area: areaId, producto: f.registro, otra: true, motivo: MOTIVO });
      avisar(r.foto === "marca" ? "Foto cambiada" : r.foto === "espera" ? "Hay muchas búsquedas ahora; prueba en un minuto" : "No hay otra foto para esto");
      setFotoMenu(null);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      refrescar();
    }
  }
  async function vaciar() {
    try {
      const r = await accion<{ quitados: number; lote: string | null }>("casa.vaciar_comprados", { area: areaId, motivo: MOTIVO });
      avisar(`${r.quitados} ${r.quitados === 1 ? "comprado quitado" : "comprados quitados"}`, r.lote ? () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshecho desde Casa" }).then(refrescar).catch((e) => avisar(mensajeDe(e))) : undefined);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setGasto(false);
      refrescar();
    }
  }

  const grupos: { lugar: string | null; filas: FilaSuper[] }[] = porPasillo
    ? PASILLOS.map((p) => ({ lugar: p as string, filas: visibles.filter((f) => pasilloDe(f.cosa) === p) })).filter((g) => g.filas.length)
    : agruparPorLugar(visibles);
  const pendientes = datos.pendientes.length;
  return (
    <div className="hoja casa-bloque casa-super">
      <h2>
        Súper <span className="gris">{pendientes === 0 ? "nada pendiente" : `${pendientes} por comprar`}</span>
      </h2>
      <div className="casa-resumen">
        <Canasta marcadas={datos.comprados.length} total={datos.comprados.length + pendientes} />
        <div>
          <strong>{datos.comprados.length + pendientes === 0 ? "La lista está vacía" : `${datos.comprados.length} de ${datos.comprados.length + pendientes} en la canasta`}</strong>
          <span className="gris">{pendientes === 0 ? "No falta nada por comprar." : `Faltan ${pendientes}.`}</span>
          {conPrecio && datos.total_estimado && Number(datos.total_estimado) > 0 && (
            <p className="super-total">
              <strong>Total estimado {montoTexto(datos.total_estimado)}</strong>
              {!!datos.sin_precio && <span className="gris"> · sin contar {datos.sin_precio} sin precio</span>}
            </p>
          )}
        </div>
      </div>
      {escribe && (
        <form className="casa-anadir" onSubmit={anadir}>
          <Campo etiqueta="Añadir al súper" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="2 leches, pan" maxLength={400} />
          <button type="submit" className="boton pri" disabled={!texto.trim() || anadiendo}>
            Añadir
          </button>
        </form>
      )}
      {escribe && datos.frecuentes.length > 0 && (
        <div className="super-sugeridos" role="group" aria-label="Lo que compras seguido">
          {datos.frecuentes.map((c) => (
            <button key={c} type="button" className="boton super-sugerido" disabled={anadiendo} onClick={() => void poner([{ cosa: c, cantidad: null }])} aria-label={`Añadir ${c}`}>
              + {c}
              {conPrecio && ultimoPrecio.has(clave(c)) && <small> {montoTexto(ultimoPrecio.get(clave(c))!)}</small>}
            </button>
          ))}
        </div>
      )}
      {visibles.length > 0 && (
        <div className="super-vista">
          <button type="button" className={porPasillo ? "boton pri" : "boton"} aria-pressed={porPasillo} onClick={cambiarVista}>
            Por pasillo
          </button>
        </div>
      )}
      {grupos.map((g) => (
        <div key={g.lugar ?? "sin"} className="super-grupo">
          {(grupos.length > 1 || g.lugar) && <h3>{g.lugar ?? "Sin lugar"}</h3>}
          <ul className="casa-filas">
            {g.filas.map((f) => {
              const hecha = tachados.has(f.registro);
              return (
                <li key={f.registro} className={hecha ? "super-fila hecha" : "super-fila"}>
                  <button type="button" className="super-marca" role="checkbox" aria-checked={hecha} aria-label={`Comprado: ${f.cosa}`} disabled={!escribe || hecha} onClick={() => void marcar(f, visibles.indexOf(f))}>
                    <span className="super-casilla" aria-hidden="true" />
                    <span className="casa-texto">
                      <span className="super-nombre">{f.cosa}</span>
                      <small>{[f.cantidad, conGente ? f.pidio : null, f.nota].filter(Boolean).join(" · ")}</small>
                    </span>
                  </button>
                  {f.foto && (
                    <Miniatura registro={f.registro} version={f.version ?? 0} etiqueta={`Foto de ${f.cosa}: ver opciones`} abierto={fotoMenu === f.registro} desactivado={!escribe || hecha} alTocar={() => setFotoMenu(fotoMenu === f.registro ? null : f.registro)} />
                  )}
                  {escribe && !hecha && (
                    <span className="super-extras">
                      {conPrecio && (
                        <button type="button" className="boton super-extra" aria-label={f.precio ? `Precio de ${f.cosa}: ${montoTexto(f.precio)}. Cambiar` : `Poner precio a ${f.cosa}`} onClick={() => { setPoniendoPrecio(poniendoPrecio === f.registro ? null : f.registro); setPrecioTexto(montoInicial(f.precio)); }}>
                          {f.precio ? montoTexto(f.precio) : "Precio"}
                        </button>
                      )}
                      <button type="button" className="boton super-extra" aria-label={`Lugar de ${f.cosa}: ${f.lugar ?? "sin lugar"}. Cambiar`} onClick={() => void cambiarRenglon(f, { lugar: siguienteLugar(f.lugar) })}>
                        {f.lugar ?? "Lugar"}
                      </button>
                    </span>
                  )}
                  {fotoMenu === f.registro && (
                    <div className="super-fotomenu" role="group" aria-label={`Foto de ${f.cosa}`}>
                      <button type="button" className="boton" onClick={() => void otraFoto(f)}>Buscar otra</button>
                      <button type="button" className="boton" onClick={() => { setFotoMenu(null); void cambiarRenglon(f, { foto: null }); }}>Quitar foto</button>
                    </div>
                  )}
                  {poniendoPrecio === f.registro && (
                    <form className="super-precio" onSubmit={(ev) => { ev.preventDefault(); void cambiarRenglon(f, { precio: precioTexto.trim() || null }); }}>
                      <Campo etiqueta={`Precio de «${f.cosa}» (todo el renglón)`} value={precioTexto} onChange={(e) => setPrecioTexto(e.target.value)} placeholder="45.00" inputMode="decimal" />
                      <button type="submit" className="boton pri">Guardar</button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <DeSiempre areaId={areaId} escribe={escribe} lista={datos.pendientes.map((f) => f.registro).join()} alCambiar={refrescar} />
      {datos.comprados.length > 0 && (
        <details className="super-comprados">
          <summary>Comprado ({datos.comprados.length})</summary>
          <ul className="casa-filas">
            {datos.comprados.map((f) => (
              <li key={f.registro} className="super-fila hecha">
                <button type="button" className="super-marca" role="checkbox" aria-checked="true" aria-label={`Devolver: ${f.cosa}`} disabled={!escribe} onClick={() => void devolver(f)}>
                  <span className="super-casilla" aria-hidden="true" />
                  <span className="casa-texto">
                    <span className="super-nombre">{f.cosa}</span>
                    <small>{f.cantidad}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {escribe && !gasto && (
            <div className="casa-acciones">
              <button type="button" className="boton" onClick={() => void vaciar()}>
                Vaciar comprados
              </button>
              {finanzas.length > 0 && (
                <button type="button" className="boton" onClick={() => setGasto(true)}>
                  Registrar el gasto
                </button>
              )}
            </div>
          )}
          {escribe && gasto && finanzas.length > 0 && <GastoDelSuper propuesto={conPrecio && Number(datos.total_comprado) > 0 ? datos.total_comprado! : ""} finanzas={finanzas} alCerrar={() => setGasto(false)} alTerminar={vaciar} />}
        </details>
      )}
      {[...datos.pendientes, ...datos.comprados].some((f) => f.foto) && (
        <p className="super-creditos gris">
          Fotos: <a href="https://www.themealdb.com" target="_blank" rel="noreferrer">TheMealDB</a> y <a href="https://world.openfoodfacts.org" target="_blank" rel="noreferrer">Open Food Facts</a> (<a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA</a>)
        </p>
      )}
    </div>
  );
}

interface Sugerencia {
  cosa: string;
  cantidad: string | null;
  lugar: string | null;
  dias_desde: number;
  cada_dias: number;
}
const dias = (n: number) => (n === 1 ? "1 día" : `${n} días`);

/** Lo que la casa compra seguido y ya toca: se lee al abrir el bloque y cuando cambia la lista, sin frenarla. */
function DeSiempre({ areaId, escribe, lista, alCambiar }: { areaId: string; escribe: boolean; lista: string; alCambiar: () => void }) {
  const avisar = useAviso();
  const lectura = useAccion<{ sugerencias: Sugerencia[] }>("casa.lo_de_siempre", { area: areaId });
  const recargar = lectura.recargar;
  const primera = useRef(true);
  useEffect(() => {
    if (primera.current) primera.current = false;
    else recargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lista]);
  const [ocupado, setOcupado] = useState(false);
  const [puestas, setPuestas] = useState<Set<string>>(new Set());
  const sugerencias = (lectura.datos?.sugerencias ?? []).filter((s) => !puestas.has(clave(s.cosa)));
  if (!sugerencias.length) return null;

  async function agregar(cuales: Sugerencia[]) {
    setOcupado(true);
    const lote = crypto.randomUUID();
    let nuevas = 0;
    try {
      for (const s of cuales) {
        const r = await accion<{ repetido: boolean }>("casa.anadir_al_super", { area: areaId, cosa: s.cosa, ...(s.cantidad ? { cantidad: s.cantidad } : {}), ...(s.lugar ? { lugar: s.lugar } : {}), lote, motivo: MOTIVO });
        if (!r.repetido) nuevas++;
        setPuestas((p) => new Set(p).add(clave(s.cosa)));
      }
      avisar(nuevas === 0 ? "Ya estaba en la lista" : nuevas === 1 ? `«${cuales[0]!.cosa}» añadido al súper` : `${nuevas} cosas añadidas`, nuevas > 0 ? () => void accion("nucleo.deshacer_carga", { lote, motivo: "deshecho desde Casa" }).then(() => { setPuestas(new Set()); recargar(); alCambiar(); }).catch((e) => avisar(mensajeDe(e))) : undefined);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      alCambiar();
    }
  }
  return (
    <details className="super-comprados super-siempre">
      <summary>Lo de siempre ({sugerencias.length})</summary>
      {escribe && sugerencias.length > 1 && (
        <div className="casa-acciones">
          <button type="button" className="boton" disabled={ocupado} onClick={() => void agregar(sugerencias)}>
            Agregar todo
          </button>
        </div>
      )}
      <ul className="casa-filas">
        {sugerencias.map((s) => (
          <li key={s.cosa} className="super-fila">
            <span className="casa-texto">
              {s.cosa} <span className="gris">· cada {s.cada_dias === 1 ? "día" : dias(s.cada_dias)}, hace {dias(s.dias_desde)}</span>
            </span>
            {escribe && (
              <button type="button" className="boton" disabled={ocupado} aria-label={`Agregar ${s.cosa}`} onClick={() => void agregar([s])}>
                Agregar
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** El gasto de la compra, en Finanzas: la persona pone el monto y la cuenta, y lo confirma; Casa no lo registra sola. */
function GastoDelSuper({ propuesto, finanzas, alCerrar, alTerminar }: { propuesto: string; finanzas: { area: string; nombre: string }[]; alCerrar: () => void; alTerminar: () => Promise<void> }) {
  const avisar = useAviso();
  const [destino, setDestino] = useState(finanzas[0]!.area);
  // mientras no lo escribas, sigue al total de lo comprado; al confirmar queda fijo
  const [escrito, setMonto] = useState<string | null>(null);
  const monto = escrito ?? montoInicial(propuesto);
  const [cuenta, setCuenta] = useState(() => localStorage.getItem(CUENTA) ?? "");
  const [confirmando, setConfirmando] = useState(false);
  const [codigo, setCodigo] = useState<{ texto: string; codigo: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function registrar(confirmacion?: string) {
    setOcupado(true);
    try {
      await accion("finanzas.registrar_movimiento", { area: destino, cuenta: cuenta.trim(), monto: monto.trim(), concepto: "Súper", clase: "gasto", motivo: "compra del súper, desde Casa", ...(confirmacion ? { confirmacion } : {}) });
      localStorage.setItem(CUENTA, cuenta.trim());
      avisar("Gasto registrado en Finanzas");
      await alTerminar();
    } catch (e) {
      const detalle = e instanceof ErrorDeAccion ? (e.detalle as { confirmacion?: string; monto?: number } | undefined) : undefined;
      if (detalle?.confirmacion) setCodigo({ texto: `Esto mueve ${pesosCentavos(detalle.monto ?? 0)}. ¿Lo confirmas?`, codigo: detalle.confirmacion });
      else {
        avisar(mensajeDe(e));
        setConfirmando(false);
      }
    } finally {
      setOcupado(false);
    }
  }
  const cambia = () => { setConfirmando(false); setCodigo(null); };
  return (
    <div className="casa-confirmar" role="region" aria-label="Registrar el gasto en Finanzas">
      <p className="gris">Es opcional: Casa y Finanzas no se enlazan solas.{propuesto && " El monto es la suma de lo comprado con precio; cámbialo si no coincide."}</p>
      <div className="casa-gasto-campos">
        {finanzas.length > 1 && (
          <Selector etiqueta="Área de Finanzas" value={destino} onChange={(e) => { setDestino(e.target.value); cambia(); }}>
            {finanzas.map((a) => <option key={a.area} value={a.area}>{a.nombre}</option>)}
          </Selector>
        )}
        <Campo etiqueta="Cuánto fue" value={monto} onChange={(e) => { setMonto(e.target.value); cambia(); }} placeholder="450.00" inputMode="decimal" />
        <Campo etiqueta="Cuenta" value={cuenta} onChange={(e) => { setCuenta(e.target.value); cambia(); }} placeholder="Efectivo" />
      </div>
      {confirmando ? (
        <div role="alert">
          <p>{codigo ? codigo.texto : `Se registrará un gasto de ${montoTexto(monto.trim())} en «${cuenta.trim()}». ¿Lo confirmas?`}</p>
          <div className="casa-acciones">
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void registrar(codigo?.codigo)}>
              Confirmar
            </button>
            <button type="button" className="boton" onClick={cambia}>
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div className="casa-acciones">
          <button type="button" className="boton pri" disabled={!monto.trim() || !cuenta.trim()} onClick={() => { setMonto(monto); setConfirmando(true); }}>
            Registrar y vaciar
          </button>
          <button type="button" className="boton" onClick={() => void alTerminar()}>
            Solo vaciar
          </button>
          <button type="button" className="boton" onClick={alCerrar}>
            Atrás
          </button>
        </div>
      )}
    </div>
  );
}
