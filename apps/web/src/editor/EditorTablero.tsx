import type { BlockData, DashboardDef } from "@nodo/blocks";
import { type CSSProperties, type FormEvent, useRef, useState } from "react";
import { Bloque } from "../bloques/Bloque.tsx";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { useMarcarEdicion } from "./enEdicion.ts";
import { Campo } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { problemasDe } from "../extensiones/plantilla.ts";
import { ANCHO_INICIAL, type ColeccionDelArea, FormularioBloque, NOMBRES, type Opts, faltas, inicial, limpiar } from "./FormularioBloque.tsx";
import "./editor.css";

type Def = DashboardDef["bloques"][number];
export interface VistaTablero {
  tablero: string;
  nombre: string;
  version: number;
  definicion: DashboardDef;
  datos: Record<string, BlockData>;
}

const tituloDe = (b: Def) => (b.opciones.titulo as string | undefined) ?? NOMBRES[b.tipo] ?? b.tipo;
const ATAJOS: [string, number][] = [
  ["Tercio", 4],
  ["Mitad", 6],
  ["Dos tercios", 8],
  ["Todo", 12],
];

interface Cambios {
  /** Devuelve el motivo del rechazo, o null si se guardó. */
  cambiar: (op: Record<string, unknown>, aviso: string, motivo: string) => Promise<string | null>;
  ocupado: boolean;
}

/** Un cambio por llamada, siempre con la versión más nueva que se conoce; después, el tablero se vuelve a leer. */
function useCambios(tablero: string, version: number, recargar: () => void, alSinPermiso: () => void): Cambios {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const vigente = useRef(version);
  vigente.current = Math.max(vigente.current, version);

  async function cambiar(op: Record<string, unknown>, texto: string, motivo: string) {
    setOcupado(true);
    try {
      const r = await accion<{ version: number }>("nucleo.cambiar_tablero", { ...op, tablero, version: vigente.current, motivo });
      vigente.current = r.version;
      recargar();
      avisar(texto);
      return null;
    } catch (e) {
      if (!(e instanceof ErrorDeAccion)) return "No se pudo guardar el cambio.";
      if (e.codigo === "sin_permiso") {
        alSinPermiso();
        return e.message;
      }
      if (e.codigo === "conflicto") {
        recargar();
        avisar("Alguien cambió este tablero antes que tú. Ya se actualizó: vuelve a hacer tu cambio.");
        return "El tablero cambió mientras lo editabas. Ya se actualizó: vuelve a intentarlo.";
      }
      return e.message;
    } finally {
      setOcupado(false);
    }
  }
  return { cambiar, ocupado };
}

type Dlg = null | { modo: "nuevo" } | { modo: "editar"; id: string } | { modo: "nombre" } | { modo: "movil" };

export function EditorTablero({ areaId, vista, colecciones, recargar, alSalir, alSinPermiso, abrirAnadir }: { areaId: string; vista: VistaTablero; colecciones: ColeccionDelArea[]; recargar: () => void; alSalir: () => void; alSinPermiso: () => void; abrirAnadir?: boolean }) {
  useMarcarEdicion();
  const { cambiar, ocupado } = useCambios(vista.tablero, vista.version, recargar, alSinPermiso);
  const [dlg, setDlg] = useState<Dlg>(abrirAnadir ? { modo: "nuevo" } : null);
  const [quitando, setQuitando] = useState<Def | null>(null);
  const { bloques, orden_movil: orden = [] } = vista.definicion;
  const cierra = () => setDlg(null);
  const editado = dlg?.modo === "editar" ? bloques.find((b) => b.id === dlg.id) : undefined;

  return (
    <>
      <div className="barra-tablero" role="toolbar" aria-label="Edición del tablero">
        <button type="button" className="boton pri" onClick={() => setDlg({ modo: "nuevo" })}>
          Añadir bloque
        </button>
        <button type="button" className="boton" onClick={() => setDlg({ modo: "nombre" })}>
          Renombrar tablero
        </button>
        <button type="button" className="boton" onClick={() => setDlg({ modo: "movil" })} disabled={bloques.length < 2}>
          Orden en el teléfono
        </button>
        <button type="button" className="boton listo" onClick={alSalir}>
          Listo
        </button>
      </div>

      {bloques.length === 0 ? (
        <div className="estado vacio-area">
          <p className="vacio-titulo">Este tablero aún no tiene bloques.</p>
          <p>Los bloques son las piezas que lo llenan: cifras, listas, gráficas y un calendario.</p>
          <button type="button" className="boton pri" onClick={() => setDlg({ modo: "nuevo" })}>
            Añadir el primer bloque
          </button>
        </div>
      ) : (
        <div className="rejilla rejilla-area rejilla-edicion">
          {bloques.map((b, i) => {
            const lugar = orden.indexOf(b.id);
            const datos = vista.datos[b.id] ?? { estado: "error" as const, mensaje: "El servidor no devolvió datos para este bloque." };
            const estilo = { "--ancho": b.ancho, "--orden-movil": lugar >= 0 ? lugar : orden.length + i } as CSSProperties;
            const nombre = tituloDe(b);
            const mover = (a: number) => cambiar({ operacion: "mover", bloque: b.id, posicion: a }, `«${nombre}» pasó al lugar ${a + 1}.`, "movido desde la web");
            return (
              <div key={b.id} className="bloque-edicion" style={estilo}>
                <div className="barra-bloque" role="group" aria-label={`Editar ${nombre}`}>
                  <div className="barra-bloque-fila">
                    <span className="barra-nombre">{nombre}</span>
                    <button type="button" className="boton" disabled={ocupado || i === 0} onClick={() => mover(i - 1)} aria-label={`Mover ${nombre} antes`}>
                      Antes
                    </button>
                    <button type="button" className="boton" disabled={ocupado || i === bloques.length - 1} onClick={() => mover(i + 1)} aria-label={`Mover ${nombre} después`}>
                      Después
                    </button>
                    <button type="button" className="boton" onClick={() => setDlg({ modo: "editar", id: b.id })} aria-label={`Configurar ${nombre}`}>
                      Configurar
                    </button>
                    <button type="button" className="boton" disabled={ocupado} onClick={() => setQuitando(b)} aria-label={`Quitar ${nombre}`}>
                      Quitar
                    </button>
                  </div>
                  <div className="barra-bloque-fila">
                    <label className="ancho-selector">
                      <span>Ancho</span>
                      <select
                        value={b.ancho}
                        disabled={ocupado}
                        onChange={(e) => void cambiar({ operacion: "configurar", bloque: b.id, ancho: Number(e.target.value) }, `«${nombre}» ahora ocupa ${e.target.value} columnas.`, "ancho cambiado desde la web")}
                      >
                        {Array.from({ length: 10 }, (_, k) => k + 3).map((n) => (
                          <option key={n} value={n}>
                            {n} de 12 columnas
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="segmentos atajos-ancho" role="group" aria-label="Anchos comunes">
                      {ATAJOS.map(([t, n]) => (
                        <button key={n} type="button" aria-pressed={b.ancho === n} disabled={ocupado} onClick={() => void cambiar({ operacion: "configurar", bloque: b.id, ancho: n }, `«${nombre}» ahora ocupa ${n} columnas.`, "ancho cambiado desde la web")}>
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="vista-bloque" inert>
                  <Bloque def={b} datos={datos} indice={i} ordenMovil={0} selector="visible" tablero={{ defs: bloques, datos: vista.datos }} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      <DialogoBloque areaId={areaId} abierto={dlg?.modo === "nuevo" || dlg?.modo === "editar"} bloque={editado} bloques={bloques} colecciones={colecciones} cambiar={cambiar} onCerrar={cierra} />
      <DialogoNombre abierto={dlg?.modo === "nombre"} actual={vista.nombre} cambiar={cambiar} onCerrar={cierra} />
      <DialogoMovil abierto={dlg?.modo === "movil"} definicion={vista.definicion} cambiar={cambiar} onCerrar={cierra} />
      <Confirmar
        abierto={quitando !== null}
        titulo="¿Quitar este bloque?"
        texto={`«${quitando ? tituloDe(quitando) : ""}» sale del tablero. Los registros de la colección no se tocan.`}
        accion="Quitar bloque"
        ocupado={ocupado}
        onCerrar={() => setQuitando(null)}
        onConfirmar={async () => {
          if (!quitando) return;
          const error = await cambiar({ operacion: "quitar", bloque: quitando.id }, `Se quitó «${tituloDe(quitando)}».`, "quitado desde la web");
          if (!error) setQuitando(null);
        }}
      />
    </>
  );
}

function Falla({ texto }: { texto: string | null }) {
  return texto ? (
    <p className="error-formulario" role="alert">
      {texto}
    </p>
  ) : null;
}

function DialogoBloque({ areaId, abierto, bloque, bloques, colecciones, cambiar, onCerrar }: { areaId: string; abierto: boolean; bloque: Def | undefined; bloques: Def[]; colecciones: ColeccionDelArea[]; cambiar: Cambios["cambiar"]; onCerrar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={bloque ? `Configurar ${tituloDe(bloque)}` : "Añadir bloque"}>
      <Contenido areaId={areaId} bloque={bloque} bloques={bloques} colecciones={colecciones} cambiar={cambiar} onCerrar={onCerrar} />
    </Dialogo>
  );
}

function Contenido({ areaId, bloque, bloques, colecciones, cambiar, onCerrar }: { areaId: string; bloque: Def | undefined; bloques: Def[]; colecciones: ColeccionDelArea[]; cambiar: Cambios["cambiar"]; onCerrar: () => void }) {
  const catalogo = useAccion<{ bloques: { tipo: string; descripcion: string }[] }>(bloque ? null : "nucleo.catalogo");
  const [tipo, setTipo] = useState<string | null>(bloque?.tipo ?? null);
  const [valor, setValor] = useState<Opts>(() => (bloque ? structuredClone(bloque.opciones) : {}));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [previa, setPrevia] = useState<Def | null>(null);

  if (!tipo) {
    return (
      <div className="paso-tipo">
        <p>Elige qué quieres mostrar. En el siguiente paso lo configuras.</p>
        {catalogo.error ? (
          <div className="estado" role="alert">
            <p>{catalogo.error.message}</p>
            <button type="button" className="boton" onClick={catalogo.recargar}>
              Reintentar
            </button>
          </div>
        ) : !catalogo.datos ? (
          <p className="gris">Cargando los tipos de bloque…</p>
        ) : (
          <ul className="tipos-bloque">
            {catalogo.datos.bloques.map((t) => (
              <li key={t.tipo}>
                <button
                  type="button"
                  onClick={() => {
                    setTipo(t.tipo);
                    setValor(inicial(t.tipo, colecciones[0]?.coleccion));
                  }}
                >
                  <strong>{NOMBRES[t.tipo] ?? t.tipo}</strong>
                  <span>{t.descripcion}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
        </div>
      </div>
    );
  }

  /** El bloque tal como quedaría, para pintarlo con los datos reales sin guardar nada. */
  function ver() {
    const falta = faltas(tipo!, valor);
    if (falta) return setError(falta);
    const nuevas = limpiar(tipo!, valor);
    if (bloque) {
      const guardadas = Object.fromEntries(Object.entries(bloque.opciones).filter(([k]) => ["frase", "estilo", "vence", "persona"].includes(k)));
      setPrevia({ ...bloque, opciones: { ...nuevas, ...guardadas } });
    } else setPrevia({ id: `${tipo}-vista`, tipo, ancho: ANCHO_INICIAL[tipo!] ?? 6, opciones: nuevas } as Def);
    setError(null);
  }

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    const falta = faltas(tipo!, valor);
    if (falta) return setError(falta);
    const nuevas = limpiar(tipo!, valor);
    setOcupado(true);
    setError(null);
    let r: string | null;
    if (bloque) {
      // el servidor mezcla las opciones: lo que ya no está se quita con null
      const parche: Opts = { ...nuevas };
      // la frase, el estilo y la persona de una lista no tienen campo en el formulario: se conservan
      for (const k of Object.keys(bloque.opciones)) if (!(k in nuevas) && !["frase", "estilo", "vence", "persona"].includes(k)) parche[k] = null;
      r = await cambiar({ operacion: "configurar", bloque: bloque.id, opciones: parche }, `Se guardó «${nuevas.titulo ?? NOMBRES[tipo!]}».`, "configurado desde la web");
    } else {
      let n = 1;
      while (bloques.some((b) => b.id === `${tipo}-${n}`)) n++;
      r = await cambiar({ operacion: "poner", bloque: { id: `${tipo}-${n}`, tipo, ancho: ANCHO_INICIAL[tipo!] ?? 6, opciones: nuevas } }, `Se añadió «${nuevas.titulo ?? NOMBRES[tipo!]}».`, "bloque añadido desde la web");
    }
    setOcupado(false);
    if (r) setError(r);
    else onCerrar();
  }

  return (
    <form className="form-bloque" onSubmit={guardar} noValidate>
      <p className="gris">{bloque ? NOMBRES[tipo] : `Bloque: ${NOMBRES[tipo]}`}</p>
      <FormularioBloque tipo={tipo} valor={valor} onChange={(v) => (setValor(v), setError(null), setPrevia(null))} colecciones={colecciones} />
      <Falla texto={error} />
      {previa && <VistaPreviaBloque key={JSON.stringify(previa)} areaId={areaId} bloque={previa} />}
      <div className="acciones">
        {!bloque && (
          <button type="button" className="boton" onClick={() => setTipo(null)}>
            Cambiar de tipo
          </button>
        )}
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="button" className="boton" onClick={ver}>
          Vista previa
        </button>
        <button type="submit" className="boton pri" disabled={ocupado}>
          {ocupado ? "Guardando…" : bloque ? "Guardar" : "Añadir"}
        </button>
      </div>
    </form>
  );
}

/** Pinta el bloque con los datos de verdad vía «ver_tablero» con definición sin guardar; si no vale, dice todos sus problemas. */
function VistaPreviaBloque({ areaId, bloque }: { areaId: string; bloque: Def }) {
  const lectura = useAccion<{ datos: Record<string, BlockData> }>("nucleo.ver_tablero", { area: areaId, definicion: { bloques: [bloque] } });
  const todos = problemasDe(lectura.error);
  return (
    <section className="vista-previa-tablero" aria-label="Vista previa del bloque">
      <p className="gris">Así se vería, con tus datos. Aún no se guardó nada.</p>
      {todos ? (
        <div className="estado" role="alert">
          <p>El bloque no es válido{todos.total > 1 ? ` (${todos.total} problemas)` : ""}.</p>
          <ul>
            {todos.problemas.map((p, i) => (
              <li key={i}>
                {p.mensaje}
                {p.arreglo ? ` ${p.arreglo}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <Cargable lectura={lectura} que="la vista previa">
          {({ datos }) => (
            <div className="vista-bloque" inert>
              <Bloque def={bloque} datos={datos[bloque.id] ?? { estado: "error" as const, mensaje: "El servidor no devolvió datos para este bloque." }} indice={0} ordenMovil={0} selector="visible" tablero={{ defs: [bloque], datos }} />
            </div>
          )}
        </Cargable>
      )}
    </section>
  );
}

function DialogoNombre({ abierto, actual, cambiar, onCerrar }: { abierto: boolean; actual: string; cambiar: Cambios["cambiar"]; onCerrar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Renombrar el tablero">
      <FormNombre actual={actual} cambiar={cambiar} onCerrar={onCerrar} />
    </Dialogo>
  );
}

function FormNombre({ actual, cambiar, onCerrar }: { actual: string; cambiar: Cambios["cambiar"]; onCerrar: () => void }) {
  const [nombre, setNombre] = useState(actual);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    if (!nombre.trim()) return setError("Escribe un nombre.");
    setOcupado(true);
    const r = await cambiar({ operacion: "renombrar", nombre: nombre.trim() }, `El tablero ahora se llama «${nombre.trim()}».`, "renombrado desde la web");
    setOcupado(false);
    if (r) setError(r);
    else onCerrar();
  }
  return (
    <form onSubmit={enviar} noValidate>
      <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} autoComplete="off" autoFocus error={error} />
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado}>
          Guardar
        </button>
      </div>
    </form>
  );
}

function DialogoMovil({ abierto, definicion, cambiar, onCerrar }: { abierto: boolean; definicion: DashboardDef; cambiar: Cambios["cambiar"]; onCerrar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Orden en el teléfono">
      <FormMovil definicion={definicion} cambiar={cambiar} onCerrar={onCerrar} />
    </Dialogo>
  );
}

function FormMovil({ definicion, cambiar, onCerrar }: { definicion: DashboardDef; cambiar: Cambios["cambiar"]; onCerrar: () => void }) {
  const ids = definicion.bloques.map((b) => b.id);
  const [lista, setLista] = useState(() => {
    const propio = (definicion.orden_movil ?? []).filter((x) => ids.includes(x));
    return [...propio, ...ids.filter((x) => !propio.includes(x))];
  });
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const nombre = (id: string) => tituloDe(definicion.bloques.find((b) => b.id === id)!);
  const mover = (i: number, d: number) =>
    setLista((p) => {
      const n = [...p];
      n.splice(i + d, 0, ...n.splice(i, 1));
      return n;
    });
  async function guardar() {
    setOcupado(true);
    const r = await cambiar({ operacion: "reemplazar", definicion: { bloques: definicion.bloques, orden_movil: lista } }, "Se guardó el orden del teléfono.", "orden del teléfono cambiado desde la web");
    setOcupado(false);
    if (r) setError(r);
    else onCerrar();
  }
  return (
    <div>
      <p>Así se verán los bloques en el teléfono, de arriba abajo. En la computadora la posición la da la rejilla.</p>
      <ol className="orden-movil">
        {lista.map((id, i) => (
          <li key={id}>
            <span className="crece">{nombre(id)}</span>
            <button type="button" className="boton" disabled={i === 0} onClick={() => mover(i, -1)} aria-label={`Subir ${nombre(id)}`}>
              Subir
            </button>
            <button type="button" className="boton" disabled={i === lista.length - 1} onClick={() => mover(i, 1)} aria-label={`Bajar ${nombre(id)}`}>
              Bajar
            </button>
          </li>
        ))}
      </ol>
      <Falla texto={error} />
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" disabled={ocupado} onClick={guardar}>
          Guardar orden
        </button>
      </div>
    </div>
  );
}
