import { type FormEvent, useState } from "react";
import { cuentaDe } from "./texto.ts";
import { useReautenticacion } from "../cuenta/reautenticar.tsx";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { PermisoCrearAreas, useEspaciosAdmin } from "../extensiones/PermisoCrearAreas.tsx";
import { AreasConNivel, type Nivel, elegidas } from "./AreasConNivel.tsx";
import type { Llave } from "./Llaves.tsx";
import "./integraciones.css";

const ORDEN: Nivel[] = ["leer", "datos", "definicion"];
const TEXTO: Record<Nivel, string> = { leer: "solo ver", datos: "ver y anotar", definicion: "cambiar también la estructura" };
type Caducidad = "igual" | "nunca" | "dias";

interface Conexion {
  conexion: string;
  nombre: string;
  servicio: string;
}

/** Cambiar una llave o conexión de agente sin crear otra: dice qué cambia antes de guardar. El secreto no se toca. */
export function EditarLlave({ llave, alGuardar }: { llave: Llave; alGuardar: () => void }) {
  const { areas } = useAreas();
  const admin = useEspaciosAdmin();
  const conexiones = useAccion<{ conexiones: Conexion[] }>("nucleo.listar_conexiones");
  const avisar = useAviso();
  const { asegurar, dialogo } = useReautenticacion();
  const [nombre, setNombre] = useState(llave.nombre);
  const [niveles, setNiveles] = useState<Record<string, Nivel | "">>(() => Object.fromEntries(llave.areas.map((a) => [a.area, a.nivel])));
  const [crear, setCrear] = useState<string[]>(() => llave.crear_areas.map((c) => c.espacio));
  const [permitidas, setPermitidas] = useState<string[]>(() => llave.conexiones.map((c) => c.conexion));
  const [caducidad, setCaducidad] = useState<Caducidad>("igual");
  const [dias, setDias] = useState("30");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  // lo que la llave tiene y la persona ya no ve (un área o un espacio que perdió) se conserva tal cual: no se puede decidir sobre lo que no se ve
  const ocultas = llave.areas.filter((a) => !areas.some((x) => x.area === a.area));
  const ajenos = llave.crear_areas.filter((c) => !admin.some((e) => e.espacio === c.espacio));
  const nombreDeArea = (id: string) => areas.find((a) => a.area === id)?.nombre ?? llave.areas.find((a) => a.area === id)?.nombre ?? "un área que ya no ves";
  const nombreDeEspacio = (id: string) => admin.find((e) => e.espacio === id)?.nombre ?? llave.crear_areas.find((c) => c.espacio === id)?.nombre ?? "un espacio que ya no ves";
  const lista = conexiones.datos?.conexiones ?? [];

  const quiero = [...elegidas(niveles).filter(([a]) => !ocultas.some((o) => o.area === a)), ...ocultas.map((o) => [o.area, o.nivel] as [string, Nivel])];
  const hoy = new Map(llave.areas.map((a) => [a.area, a.nivel]));
  const cambios: string[] = [];
  let sube = false;
  if (nombre.trim() !== llave.nombre) cambios.push(`Nombre: «${llave.nombre}» pasa a «${nombre.trim()}»`);
  for (const [area, nivel] of quiero) {
    const antes = hoy.get(area);
    if (!antes) {
      cambios.push(`Da acceso a «${nombreDeArea(area)}»: ${TEXTO[nivel]}`);
      sube = true;
    } else if (antes !== nivel) {
      cambios.push(`«${nombreDeArea(area)}»: de ${TEXTO[antes]} a ${TEXTO[nivel]}`);
      if (ORDEN.indexOf(nivel) > ORDEN.indexOf(antes)) sube = true;
    }
  }
  for (const a of llave.areas) if (!quiero.some(([x]) => x === a.area)) cambios.push(`Quita «${nombreDeArea(a.area)}»: se borran sus topes y ya no la ve`);
  const crearFinal = [...crear, ...ajenos.map((c) => c.espacio)];
  const crearHoy = llave.crear_areas.map((c) => c.espacio);
  for (const e of crearFinal) {
    if (crearHoy.includes(e)) continue;
    cambios.push(`Podrá crear áreas en «${nombreDeEspacio(e)}»`);
    sube = true;
  }
  for (const e of crearHoy) if (!crearFinal.includes(e)) cambios.push(`Ya no podrá crear áreas en «${nombreDeEspacio(e)}»`);
  const hoyConexiones = llave.conexiones.map((c) => c.conexion);
  for (const c of permitidas) {
    if (hoyConexiones.includes(c)) continue;
    cambios.push(`Podrá usar la conexión «${lista.find((x) => x.conexion === c)?.nombre ?? "una conexión"}»`);
    sube = true;
  }
  for (const c of hoyConexiones) if (!permitidas.includes(c)) cambios.push(`Ya no podrá usar la conexión «${llave.conexiones.find((x) => x.conexion === c)?.nombre ?? "una conexión"}»`);
  const diasValidos = Number.isInteger(Number(dias)) && Number(dias) >= 1 && Number(dias) <= 3650;
  if (caducidad === "nunca" && llave.caduca) cambios.push("Ya no caduca");
  if (caducidad === "dias" && diasValidos) cambios.push(`Caducará en ${cuentaDe(Number(dias), "día", "días")} desde hoy`);

  const motivoApagado = ocupado ? null : !nombre.trim() ? "Escribe un nombre." : quiero.length === 0 ? "Deja al menos un área." : caducidad === "dias" && !diasValidos ? "Los días deben ser un número entero de 1 a 3650." : cambios.length === 0 ? "Aún no has cambiado nada." : null;

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (motivoApagado || ocupado) return;
    setOcupado(true);
    setError(null);
    const entrada = {
      llave: llave.llave,
      ...(nombre.trim() !== llave.nombre ? { nombre: nombre.trim() } : {}),
      areas: quiero.map(([area, nivel]) => ({ area, nivel })),
      crear_areas: crearFinal,
      conexiones: permitidas,
      ...(caducidad === "nunca" ? { dias: null } : caducidad === "dias" ? { dias: Number(dias) } : {}),
    };
    try {
      await asegurar(() => accion("nucleo.editar_llave", entrada));
      avisar("Cambios guardados: valen desde su siguiente petición");
      setCaducidad("igual");
      alGuardar();
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo guardar.");
    }
    setOcupado(false);
  }

  return (
    <>
      <section className="hoja" aria-labelledby="editar-llave-titulo">
        <h2 id="editar-llave-titulo">Modificar</h2>
        <form className="formulario editar-llave" onSubmit={guardar} noValidate>
          <p className="gris">{llave.tipo === "llave" ? "El secreto de la llave no cambia: sigue sirviendo donde ya la pusiste. Para cambiarlo, usa «Rotar»." : "Es una conexión que inició sesión: no tiene secreto propio."}</p>
          <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} />
          <AreasConNivel niveles={niveles} alCambiar={setNiveles} />
          {ocultas.length > 0 && <p className="gris">También tiene {cuentaDe(ocultas.length, "área", "áreas")} que ya no ves: se conservan como están.</p>}
          <details className="mas-opciones">
            <summary>Más opciones</summary>
          <PermisoCrearAreas elegidos={crear} alCambiar={setCrear} />
          {ajenos.length > 0 && <p className="gris">También puede crear áreas en un espacio que no administras; solo quien lo administra puede quitárselo.</p>}
          <fieldset>
            <legend>Conexiones con servicios que puede usar</legend>
            {lista.length === 0 ? (
              <p className="gris">No tienes conexiones con servicios. Se crean en la librería de APIs.</p>
            ) : (
              lista.map((c) => (
                <label key={c.conexion} className="casilla">
                  <input type="checkbox" checked={permitidas.includes(c.conexion)} onChange={(e) => setPermitidas(e.target.checked ? [...permitidas, c.conexion] : permitidas.filter((x) => x !== c.conexion))} />
                  <span>
                    {c.nombre}
                    {c.servicio !== c.nombre && <small className="gris"> · {c.servicio}</small>}
                  </span>
                </label>
              ))
            )}
            <small className="gris">Solo puede usarlas si tiene permiso de «datos» en alguna área. Por omisión, ninguna.</small>
          </fieldset>
          <Selector etiqueta="Caducidad" value={caducidad} onChange={(e) => setCaducidad(e.target.value as Caducidad)} ayuda={llave.caduca ? `Hoy caduca el ${new Date(llave.caduca).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" })}.` : "Hoy no caduca."}>
            <option value="igual">Dejarla como está</option>
            <option value="dias">Que caduque dentro de…</option>
            <option value="nunca">Que no caduque</option>
          </Selector>
          {caducidad === "dias" && <Campo etiqueta="Días desde hoy" type="number" inputMode="numeric" min={1} max={3650} value={dias} onChange={(e) => setDias(e.target.value)} />}
          </details>
          <section className="que-cambia" aria-live="polite">
            <h3>Qué cambia al guardar</h3>
            {cambios.length === 0 ? (
              <p className="gris">Nada todavía.</p>
            ) : (
              <ul>
                {cambios.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
            {cambios.length > 0 && <p className="gris">Vale desde la siguiente petición de esta {llave.tipo === "llave" ? "llave" : "conexión"}, y queda en el libro.{sube ? " Dar más permiso pide haber entrado hace pocos minutos." : ""}</p>}
          </section>
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            {motivoApagado && (
              <p className="porque" id="porque-editar">
                {motivoApagado}
              </p>
            )}
            <button type="submit" className="boton pri" disabled={ocupado || motivoApagado !== null} aria-describedby={motivoApagado ? "porque-editar" : undefined}>
              Guardar
            </button>
          </div>
        </form>
      </section>
      {dialogo}
    </>
  );
}
