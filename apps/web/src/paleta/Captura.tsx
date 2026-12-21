import type { FieldDef } from "@nodo/core";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { CampoRelacion } from "../registros/Relacion.tsx";
import { rellenar, type Compartido } from "../recibir/rellenar.ts";
import { CAPTURAS, type TipoDeCaptura, esSalud } from "../salud/datos.ts";
import { dejarParaDespues } from "../sinconexion/motor.ts";
import { useSesion } from "../sesion/SesionProvider.tsx";
import { anotarUso, masUsados } from "./recientes.ts";
import "./paleta.css";

interface Descripcion {
  nombre: string;
  campos: Record<string, FieldDef>;
}
type Valores = Record<string, string | boolean>;

/** El valor que se manda de un campo escrito; null si está en blanco. */
function valorDe(def: FieldDef, v: string | boolean): unknown {
  if (def.tipo === "booleano") return v === true ? true : null;
  const texto = String(v).trim();
  if (texto === "") return null;
  if (def.tipo === "numero" || def.tipo === "entero") return Number(texto);
  if (def.tipo === "lista") return texto.split(",").map((t) => t.trim()).filter(Boolean);
  return texto;
}

const TIPO_DE_ENTRADA: Partial<Record<FieldDef["tipo"], string>> = { numero: "number", entero: "number", fecha: "date", enlace: "url", imagen: "url" };

/** Crear un registro desde donde se esté: campos según el esquema, motivo «captura rápida». */
export function Captura({ coleccion, inicial, alCerrar, alGuardar }: { coleccion: string; inicial?: Compartido | undefined; alCerrar: () => void; alGuardar: () => void }) {
  const descripcion = useAccion<Descripcion>("nucleo.describir_coleccion", { coleccion });
  const desc = descripcion.datos;
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={desc ? `Añadir a ${desc.nombre}` : "Añadir"} clase="captura">
      {descripcion.error ? (
        <div className="estado" role="alert">
          <p>{descripcion.error.message}</p>
          <button type="button" className="boton" onClick={alCerrar}>
            Cerrar
          </button>
        </div>
      ) : !desc ? (
        <p className="gris">Cargando los campos…</p>
      ) : (
        <Formulario coleccion={coleccion} desc={desc} inicial={inicial} alCerrar={alCerrar} alGuardar={alGuardar} />
      )}
    </Dialogo>
  );
}

function Formulario({ coleccion, desc, inicial, alCerrar, alGuardar }: { coleccion: string; desc: Descripcion; inicial?: Compartido | undefined; alCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const visibles = Object.entries(desc.campos).filter(([, d]) => !d.oculto);
  const [valores, setValores] = useState<Valores>(() => ({ ...Object.fromEntries(visibles.map(([k, d]) => [k, d.tipo === "booleano" ? false : ""])), ...rellenar(visibles, inicial) }));
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const forma = useRef<HTMLFormElement>(null);
  // un toque repetido o un reintento sin conexión no duplica el registro: la huella viaja con el formulario
  const huella = useRef(`web|${crypto.randomUUID()}`);

  useEffect(() => {
    if (Object.keys(errores).length || general) forma.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [errores, general]);

  const poner = (k: string, v: string | boolean) => setValores((p) => ({ ...p, [k]: v }));

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    const datos: Record<string, unknown> = {};
    for (const [k, d] of visibles) {
      const v = valorDe(d, valores[k] ?? "");
      if (v !== null) datos[k] = v;
    }
    setEnviando(true);
    setErrores({});
    setGeneral(null);
    const entrada = { coleccion, datos, motivo: "captura rápida", unidad: "pesos", huella: huella.current };
    try {
      const r = await accion<{ renglon: string | null }>("nucleo.crear_registro", entrada);
      alCerrar();
      alGuardar();
      const renglon = r.renglon;
      avisar(
        `Añadido a ${desc.nombre}`,
        renglon
          ? async () => {
              try {
                await accion("nucleo.deshacer", { renglon, motivo: "deshecho desde la web" });
                alGuardar();
                avisar("Cambio deshecho");
              } catch (e) {
                avisar((e as Error).message);
              }
            }
          : undefined,
      );
    } catch (e) {
      setEnviando(false);
      if (!(e instanceof ErrorDeAccion)) return setGeneral("No se pudo guardar.");
      // sin conexión: queda por enviar y sale solo al volver la señal
      if (e.codigo === "no_disponible") {
        try {
          const titulo = Object.values(datos).find((v) => typeof v === "string") as string | undefined;
          await dejarParaDespues("nucleo.crear_registro", entrada, { titulo: titulo ?? desc.nombre, detalle: `Añadir a ${desc.nombre}` });
          alCerrar();
          return avisar("Sin conexión: se enviará cuando vuelva la señal");
        } catch (x) {
          return setGeneral((x as Error).message);
        }
      }
      const detalle = Array.isArray(e.detalle) ? (e.detalle as { key?: string; message?: string }[]) : [];
      const porCampo: Record<string, string> = {};
      const sueltos: string[] = [];
      for (const d of detalle) {
        if (d.key && Object.hasOwn(desc.campos, d.key) && d.message) porCampo[d.key] ??= d.message;
        else if (d.message) sueltos.push(d.message);
      }
      setErrores(porCampo);
      setGeneral(Object.keys(porCampo).length && !sueltos.length ? "Revisa los campos marcados." : (sueltos[0] ?? e.message));
    }
  }

  return (
    <form ref={forma} onSubmit={guardar} noValidate>
      {general && (
        <p className="error-formulario" role="alert">
          {general}
        </p>
      )}
      {visibles.map(([k, d]) => {
        const etiqueta = d.etiqueta ?? k;
        const error = errores[k];
        if (d.tipo === "booleano")
          return (
            <label key={k} className="captura-casilla">
              <input type="checkbox" checked={valores[k] === true} onChange={(e) => poner(k, e.target.checked)} />
              <span>{etiqueta}</span>
            </label>
          );
        if (d.tipo === "relacion") return <CampoRelacion key={k} etiqueta={etiqueta} coleccionActual={coleccion} apunta={d.coleccion ?? ""} valor={String(valores[k] ?? "")} error={error} pide={d.requerido || d.alta} alCambiar={(v) => poner(k, v)} />;
        const comun = { etiqueta, error, "aria-required": d.requerido || d.alta || undefined };
        if (d.opciones?.length)
          return (
            <Selector key={k} {...comun} value={String(valores[k] ?? "")} onChange={(e) => poner(k, e.target.value)}>
              <option value="">{d.requerido || d.alta ? "Elige una opción" : "Sin registrar"}</option>
              {d.opciones.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </Selector>
          );
        return (
          <Campo
            key={k}
            {...comun}
            type={TIPO_DE_ENTRADA[d.tipo] ?? "text"}
            inputMode={d.tipo === "dinero" ? "decimal" : undefined}
            step={d.tipo === "numero" ? "any" : undefined}
            ayuda={d.tipo === "lista" ? "Sepáralos con comas." : undefined}
            value={String(valores[k] ?? "")}
            onChange={(e) => poner(k, e.target.value)}
          />
        );
      })}
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={enviando}>
          {enviando ? "Guardando…" : "Añadir"}
        </button>
      </div>
    </form>
  );
}

/** La lista de colecciones donde se puede añadir, para el «+» del teléfono. */
export function ElegirColeccion({ abierto, areas, alElegir, alGasto, alSalud, alCerrar }: { abierto: boolean; areas: { area: string; nombre: string; modulo?: string; nivel?: string; colecciones: { coleccion: string; clave?: string; nombre: string }[] }[]; alElegir: (coleccion: string) => void; alGasto?: (area: string) => void; alSalud?: (area: string, tipo: TipoDeCaptura) => void; alCerrar: () => void }) {
  const conColecciones = areas.filter((a) => a.colecciones.length);
  const { sesion } = useSesion();
  const usuario = sesion.estado === "dentro" ? sesion.yo.usuario : "";
  // cada destino con su clave de uso, su nombre y lo que hace al elegirlo; los usos se cuentan por usuario
  const destinos = new Map<string, { texto: string; ir: () => void }>();
  const fin = areas.filter((a) => a.modulo === "finanzas");
  if (alGasto) for (const a of fin) destinos.set(`gasto:${a.area}`, { texto: fin.length > 1 ? `Gasto en ${a.nombre}` : "Gasto", ir: () => alGasto(a.area) });
  if (alSalud) for (const a of areas.filter((x) => esSalud(x) && x.nivel !== "leer")) for (const c of CAPTURAS) destinos.set(`salud:${a.area}:${c.tipo}`, { texto: c.nombre, ir: () => alSalud(a.area, c.tipo) });
  for (const a of conColecciones) for (const c of a.colecciones) destinos.set(`col:${c.coleccion}`, { texto: c.nombre, ir: () => alElegir(c.coleccion) });
  const elegir = (clave: string) => {
    if (usuario) anotarUso(usuario, clave);
    destinos.get(clave)?.ir();
  };
  const frecuentes = abierto && usuario ? masUsados(usuario).filter((k) => destinos.has(k)) : [];
  // lo que ya sale en «Lo más usado» no se repite abajo
  const abajo = (k: string) => !frecuentes.includes(k);
  const finAbajo = fin.filter((a) => abajo(`gasto:${a.area}`));
  return (
    <Dialogo abierto={abierto} onCerrar={alCerrar} titulo="Añadir a…" clase="captura">
      {conColecciones.length === 0 && <p>Todavía no hay colecciones. Crea una desde el área.</p>}
      {frecuentes.length > 0 && (
        <section className="elige-area">
          <h3>Lo más usado</h3>
          <ul>
            {frecuentes.map((k) => (
              <li key={k}>
                <button type="button" onClick={() => elegir(k)}>
                  {destinos.get(k)!.texto}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {alGasto && finAbajo.length > 0 && (
        <section className="elige-area">
          <h3>Dinero</h3>
          <ul>
            {finAbajo.map((a) => (
              <li key={a.area}>
                <button type="button" onClick={() => elegir(`gasto:${a.area}`)}>
                  {areas.filter((x) => x.modulo === "finanzas").length > 1 ? `Gasto en ${a.nombre}` : "Gasto"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {alSalud && areas.filter((a) => esSalud(a) && a.nivel !== "leer" && CAPTURAS.some((c) => abajo(`salud:${a.area}:${c.tipo}`))).map((a) => (
        <section key={`s-${a.area}`} className="elige-area" data-area="salud">
          <h3>Salud{areas.filter((x) => esSalud(x)).length > 1 ? ` · ${a.nombre}` : ""}</h3>
          <ul>
            {CAPTURAS.filter((c) => abajo(`salud:${a.area}:${c.tipo}`)).map((c) => (
              <li key={c.tipo}>
                <button type="button" onClick={() => elegir(`salud:${a.area}:${c.tipo}`)}>
                  {c.nombre}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {conColecciones.filter((a) => a.colecciones.some((c) => abajo(`col:${c.coleccion}`))).map((a) => (
        <section key={a.area} className="elige-area">
          <h3>{a.nombre}</h3>
          <ul>
            {a.colecciones.filter((c) => abajo(`col:${c.coleccion}`)).map((c) => (
              <li key={c.coleccion}>
                <button type="button" onClick={() => elegir(`col:${c.coleccion}`)}>
                  {c.nombre}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cancelar
        </button>
      </div>
    </Dialogo>
  );
}
