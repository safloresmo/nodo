import type { FieldDef, FieldType } from "@nodo/core";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { CamposPropios } from "./CamposPropios.tsx";
import { type Coleccion, TIPOS, claveDe, etiquetaDe, nombreDeTipo } from "./campos.ts";

interface Fila {
  uid: number;
  /** La clave guardada; null mientras el campo es nuevo y su clave sale de la etiqueta. */
  clave: string | null;
  def: FieldDef;
  /** Las opciones de un texto, una por renglón, tal como se están escribiendo. */
  opciones: string;
}

interface Propiedades {
  areaId: string;
  /** Null para crear una colección nueva. */
  coleccionId: string | null;
  /** Claves de las colecciones del área, para no repetir la de una nueva. */
  clavesUsadas: string[];
  alGuardar: (c: Coleccion, nueva: boolean) => void;
  alVolver: () => void;
}

export function EditorColeccion({ coleccionId, ...resto }: Propiedades) {
  const lectura = useAccion<Coleccion>(coleccionId ? "nucleo.describir_coleccion" : null, { coleccion: coleccionId });
  if (!coleccionId) return <Formulario inicial={null} recargar={() => {}} {...resto} />;
  return <Cargable lectura={lectura} que="la colección">{(c) => (c.modulo ? <CamposPropios key={c.version} inicial={c} recargar={lectura.recargar} alVolver={resto.alVolver} /> : <Formulario key={c.version} inicial={c} recargar={lectura.recargar} {...resto} />)}</Cargable>;
}

let contador = 0;
const filaDe = (clave: string | null, def: FieldDef): Fila => ({ uid: ++contador, clave, def, opciones: def.opciones?.join("\n") ?? "" });

function Formulario({ inicial, areaId, clavesUsadas, alGuardar, alVolver, recargar }: Omit<Propiedades, "coleccionId"> & { inicial: Coleccion | null; recargar: () => void }) {
  const avisar = useAviso();
  const [nombre, setNombre] = useState(inicial?.nombre ?? "");
  const [filas, setFilas] = useState<Fila[]>(() => (inicial ? Object.entries(inicial.campos).map(([k, d]) => filaDe(k, d)) : [filaDe(null, { tipo: "texto", etiqueta: "" })]));
  const [errores, setErrores] = useState<Record<number, string>>({});
  const [errorNombre, setErrorNombre] = useState<string | null>(null);
  const [general, setGeneral] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const forma = useRef<HTMLFormElement>(null);
  const esNueva = !inicial;

  // la clave de un campo nuevo sale de su etiqueta y no choca con las que ya hay
  const claves = useMemo(() => {
    const usadas = new Set(filas.flatMap((f) => (f.clave ? [f.clave] : [])));
    return filas.map((f) => {
      if (f.clave) return f.clave;
      const k = claveDe(f.def.etiqueta ?? "", usadas);
      if (k) usadas.add(k);
      return k;
    });
  }, [filas]);
  const claveColeccion = inicial?.clave ?? claveDe(nombre, new Set(clavesUsadas));

  const activas = filas.filter((f) => !f.def.oculto);
  const retiradas = filas.filter((f) => f.def.oculto);
  const cambiar = (uid: number, parche: (f: Fila) => Fila) => {
    setFilas((p) => p.map((f) => (f.uid === uid ? parche(f) : f)));
    setErrores((p) => {
      const { [uid]: _, ...otros } = p;
      return otros;
    });
  };
  const cambiarDef = (uid: number, def: Partial<FieldDef>) => cambiar(uid, (f) => ({ ...f, def: { ...f.def, ...def } }));
  const [arrastrando, setArrastrando] = useState<number | null>(null);
  const [anuncio, setAnuncio] = useState("");
  const enfocar = useRef<string | null>(null);
  useEffect(() => {
    if (!enfocar.current) return;
    const [uid] = enfocar.current.split("-");
    const par = [...(forma.current?.querySelectorAll<HTMLButtonElement>(`[data-mover^="${uid}-"]`) ?? [])];
    // al llegar a un extremo ese botón se apaga: el foco pasa al otro
    (par.find((b) => b.dataset.mover === enfocar.current && !b.disabled) ?? par.find((b) => !b.disabled))?.focus();
    enfocar.current = null;
  }, [filas]);
  // mover entre campos activos: los retirados no se ven, así que no cuentan como lugar
  const reordenar = (uid: number, hacia: number | "antes" | "despues") => {
    const de = filas.findIndex((f) => f.uid === uid);
    let a = hacia;
    if (typeof a === "string") {
      const paso = a === "antes" ? -1 : 1;
      a = de + paso;
      while (filas[a]?.def.oculto) a += paso;
    }
    if (a === de || a < 0 || a >= filas.length) return;
    const copia = [...filas];
    copia.splice(a, 0, ...copia.splice(de, 1));
    setFilas(copia);
    const lugar = copia.filter((f) => !f.def.oculto).findIndex((f) => f.uid === uid) + 1;
    setAnuncio(`«${etiquetaDe(copia[a]!.clave ?? "", copia[a]!.def) || "Campo nuevo"}» pasó al lugar ${lugar}.`);
  };
  const quitar = (f: Fila) => (f.clave === null ? setFilas((p) => p.filter((x) => x.uid !== f.uid)) : cambiarDef(f.uid, { oculto: true }));

  function aCampos(): Record<string, FieldDef> | null {
    const malos: Record<number, string> = {};
    const campos: Record<string, FieldDef> = {};
    filas.forEach((f, i) => {
      const clave = claves[i]!;
      const { opciones: _o, moneda, ...def } = f.def;
      if (!f.def.oculto && !(f.def.etiqueta ?? "").trim()) malos[f.uid] = "Ponle un nombre al campo.";
      else if (!clave) malos[f.uid] = "Con ese nombre no se puede formar una clave. Usa letras o números.";
      const opciones = f.def.tipo === "texto" ? f.opciones.split("\n").map((t) => t.trim()).filter(Boolean) : [];
      campos[clave || `x${f.uid}`] = {
        ...def,
        ...(def.etiqueta ? { etiqueta: def.etiqueta.trim() } : {}),
        ...(opciones.length ? { opciones } : {}),
        ...(f.def.tipo === "dinero" && !f.def.moneda_en ? { moneda: moneda ?? "MXN" } : {}),
      };
    });
    setErrores(malos);
    if (!nombre.trim()) {
      setErrorNombre("Escribe el nombre de la colección.");
      return null;
    }
    setErrorNombre(null);
    if (!activas.length) {
      setGeneral("Una colección necesita al menos un campo.");
      return null;
    }
    return Object.keys(malos).length ? null : campos;
  }

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setGeneral(null);
    const campos = aCampos();
    if (!campos) return void setTimeout(() => forma.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
    setOcupado(true);
    try {
      const c = inicial
        ? await accion<Coleccion>("nucleo.cambiar_coleccion", { coleccion: inicial.coleccion, nombre: nombre.trim(), campos, orden: Object.keys(campos), version: inicial.version, motivo: "cambiada desde la web" })
        : await accion<Coleccion>("nucleo.crear_coleccion", { area: areaId, clave: claveColeccion, nombre: nombre.trim(), campos, motivo: "creada desde la web" });
      avisar(inicial ? `Se guardó «${c.nombre}».` : `Se creó «${c.nombre}».`);
      alGuardar(c, !inicial);
    } catch (e) {
      setOcupado(false);
      if (!(e instanceof ErrorDeAccion)) return setGeneral("No se pudo guardar.");
      if (e.codigo === "conflicto") {
        avisar("Alguien cambió esta colección antes que tú. Se cargó la versión nueva: vuelve a hacer tu cambio.");
        return recargar();
      }
      // el servidor nombra la clave del campo entre « »: así el error cae junto a su campo
      const i = claves.findIndex((k) => k && e.message.includes(`«${k}»`));
      if (i >= 0) setErrores({ [filas[i]!.uid]: e.message });
      else setGeneral(e.message);
    }
  }

  return (
    <form ref={forma} className="editor-coleccion" onSubmit={guardar} noValidate>
      <div className="hoja editor-nombre">
        <Campo etiqueta="Nombre de la colección" ayuda="Por ejemplo, «Súper» o «Gastos»." value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} autoComplete="off" error={errorNombre} />
        <p className="clave">
          Clave: <code>{claveColeccion || "—"}</code> {esNueva ? "· Sale del nombre y ya no cambia después." : "· No cambia."}
        </p>
      </div>

      <h2 className="subtitulo">Campos</h2>
      <ul className="campos-editor">
        {activas.map((f) => {
          const i = filas.indexOf(f);
          const nuevoEnExistente = !esNueva && f.clave === null;
          return (
            <li
              key={f.uid}
              className={`hoja campo-editor${arrastrando === f.uid ? " arrastrado" : ""}`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (arrastrando !== null) reordenar(arrastrando, i);
                setArrastrando(null);
              }}
            >
              <div className="campo-editor-fila">
                <Campo etiqueta="Etiqueta" ayuda="Lo que se ve en pantalla." value={f.def.etiqueta ?? ""} onChange={(e) => cambiarDef(f.uid, { etiqueta: e.target.value })} maxLength={60} autoComplete="off" error={errores[f.uid]} />
                <Selector
                  etiqueta="Tipo"
                  ayuda={f.clave ? "El tipo no se puede cambiar: los registros que ya existen dependen de él." : undefined}
                  value={f.def.tipo}
                  disabled={f.clave !== null}
                  onChange={(e) => cambiar(f.uid, (x) => ({ ...x, def: { tipo: e.target.value as FieldType, etiqueta: x.def.etiqueta, requerido: x.def.requerido, alta: x.def.alta } }))}
                >
                  {TIPOS.map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </Selector>
              </div>
              <p className="clave">
                Clave: <code>{claves[i] || "—"}</code> {f.clave ? "· Ya está guardada y no se puede cambiar." : "· Se forma sola con la etiqueta; una vez guardado el campo, ya no cambia."}
              </p>
              {f.def.tipo === "texto" && (
                <label className="campo">
                  <span>Valores permitidos (opcional)</span>
                  <textarea rows={3} value={f.opciones} onChange={(e) => cambiar(f.uid, (x) => ({ ...x, opciones: e.target.value }))} />
                  <small>Uno por renglón. Si lo llenas, solo se podrá elegir uno de ellos.</small>
                </label>
              )}
              {f.def.tipo === "dinero" && (
                <Selector etiqueta="Moneda" value={f.def.moneda ?? "MXN"} onChange={(e) => cambiarDef(f.uid, { moneda: e.target.value as "MXN" | "USD" })}>
                  <option value="MXN">Pesos mexicanos (MXN)</option>
                  <option value="USD">Dólares (USD)</option>
                </Selector>
              )}
              <div className="campo-editor-pie">
                <div className="casillas">
                  {(esNueva || f.def.requerido) && (
                    <label className="casilla">
                      <input type="checkbox" checked={!!f.def.requerido} onChange={(e) => cambiarDef(f.uid, { requerido: e.target.checked })} />
                      {esNueva ? "Obligatorio" : "Obligatorio siempre"}
                    </label>
                  )}
                  {!esNueva && (
                    <label className="casilla">
                      <input type="checkbox" checked={!!f.def.alta} onChange={(e) => cambiarDef(f.uid, { alta: e.target.checked })} />
                      Obligatorio al crear
                    </label>
                  )}
                </div>
                <div className="orden-campo">
                  <button
                    type="button"
                    className="boton"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setDragImage(e.currentTarget.closest("li")!, 0, 0);
                      // cambiar el DOM dentro de dragstart cancela el arrastre en Chrome
                      setTimeout(() => setArrastrando(f.uid));
                    }}
                    onDragEnd={() => setArrastrando(null)}
                    aria-label={`Arrastrar ${etiquetaDe(claves[i] ?? "", f.def) || "el campo"}`}
                  >
                    Arrastrar
                  </button>
                  <button type="button" className="boton" data-mover={`${f.uid}-antes`} disabled={!activas.length || activas[0] === f} onClick={() => { enfocar.current = `${f.uid}-antes`; reordenar(f.uid, "antes"); }} aria-label={`Subir ${etiquetaDe(claves[i] ?? "", f.def) || "el campo"}`}>
                    Subir
                  </button>
                  <button type="button" className="boton" data-mover={`${f.uid}-despues`} disabled={activas[activas.length - 1] === f} onClick={() => { enfocar.current = `${f.uid}-despues`; reordenar(f.uid, "despues"); }} aria-label={`Bajar ${etiquetaDe(claves[i] ?? "", f.def) || "el campo"}`}>
                    Bajar
                  </button>
                </div>
                <button type="button" className="boton" onClick={() => quitar(f)}>
                  Quitar
                </button>
              </div>
              {nuevoEnExistente && <p className="pie">Un campo nuevo no puede ser obligatorio siempre: los registros que ya existen no lo tienen.</p>}
            </li>
          );
        })}
      </ul>
      <p className="solo-lectores" role="status">
        {anuncio}
      </p>
      <div>
        <button type="button" className="boton" onClick={() => setFilas((p) => [...p, filaDe(null, { tipo: "texto", etiqueta: "" })])}>
          Añadir campo
        </button>
      </div>

      {retiradas.length > 0 && (
        <section aria-labelledby="retirados">
          <h2 className="subtitulo" id="retirados">
            Campos retirados
          </h2>
          <p className="gris">Ya no se piden ni se muestran, pero sus datos siguen guardados. Puedes recuperarlos.</p>
          <ul className="campos-retirados">
            {retiradas.map((f) => (
              <li key={f.uid} className="hoja">
                <span className="crece">
                  {etiquetaDe(f.clave ?? "", f.def)} <span className="gris">· {nombreDeTipo(f.def.tipo)}</span>
                </span>
                <button type="button" className="boton" onClick={() => cambiarDef(f.uid, { oculto: false })}>
                  Recuperar
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {general && (
        <p className="error-formulario" role="alert">
          {general}
        </p>
      )}
      <div className="acciones-editor">
        <button type="button" className="boton" onClick={alVolver}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado}>
          {ocupado ? "Guardando…" : esNueva ? "Crear colección" : "Guardar cambios"}
        </button>
      </div>
    </form>
  );
}
