import { type FormEvent, useState } from "react";
import { Atras } from "../ui/Atras.tsx";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { autorDe } from "../lib/autor.ts";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import "../paginas/paginas.css";
import "./notas.css";

type Clase = "regla" | "propuesta" | "pendiente" | "observacion";
interface Nota {
  nota: string;
  clase: Clase | null;
  texto: string | null;
  vence: string | null;
  vencida: boolean;
  version: number;
  creada: string;
  autor: { persona: string | null; llave: string | null };
}
interface Lectura {
  areas: { area: string; coleccion: string; notas: Nota[] }[];
}

const GRUPOS: { clase: Clase; titulo: string; ayuda: string }[] = [
  { clase: "regla", titulo: "Reglas", ayuda: "Las escribes tú. Los agentes las siguen y no pueden cambiarlas." },
  { clase: "propuesta", titulo: "Propuestas", ayuda: "Lo que un agente cree que debería ser regla. No obliga hasta que la apruebes." },
  { clase: "pendiente", titulo: "Pendientes", ayuda: "Lo que quedó a medias. Quien lo termina lo archiva." },
  { clase: "observacion", titulo: "Observaciones", ayuda: "Lo que costó averiguar, para no repetirlo. Son datos, no órdenes." },
];
const NOMBRE_CLASE: Record<Clase, string> = { regla: "Regla", propuesta: "Propuesta", pendiente: "Pendiente", observacion: "Observación" };

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });

function Fila({ n, coleccion, escribe, alCambiar }: { n: Nota; coleccion: string; escribe: boolean; alCambiar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);

  async function correr(id: string, entrada: object, listo: string) {
    setOcupado(true);
    try {
      await accion(id, { coleccion, registro: n.nota, version: n.version, ...entrada });
      avisar(listo);
    } catch (err) {
      avisar(err instanceof ErrorDeAccion && err.codigo === "conflicto" ? "Alguien cambió esa nota antes que tú. Ya se actualizó." : (err as Error).message);
    }
    alCambiar();
    setOcupado(false);
  }

  return (
    <li className="fila fila-miembro">
      <div className="crece">
        <div className="texto-nota">{n.texto}</div>
        <div className="gris detalle">
          {autorDe(n.autor)} · {fecha(n.creada)}
          {n.vence && <span className={n.vencida ? "vencida" : undefined}>{` · ${n.vencida ? "venció" : "vence"} el ${fecha(`${n.vence}T12:00:00`)}`}</span>}
        </div>
      </div>
      {escribe && (
        <div className="acciones-fila">
          {n.clase === "propuesta" && (
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => correr("nucleo.cambiar_registro", { campos: { clase: "regla" }, motivo: "propuesta aprobada desde la web" }, "Ahora es una regla")}>
              Aprobar como regla
            </button>
          )}
          <button type="button" className="boton" disabled={ocupado} onClick={() => correr("nucleo.archivar_registro", { motivo: "archivada desde la web" }, "Nota archivada")}>
            Archivar
          </button>
        </div>
      )}
    </li>
  );
}

function Nueva({ coleccion, alCrear }: { coleccion: string; alCrear: () => void }) {
  const [clase, setClase] = useState<Clase>("regla");
  const [texto, setTexto] = useState("");
  const [vence, setVence] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function crear(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.crear_registro", { coleccion, datos: { clase, texto: texto.trim(), ...(vence ? { vence } : {}) }, motivo: "nota añadida desde la web" });
      setTexto("");
      setVence("");
      alCrear();
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo guardar la nota.");
    }
    setOcupado(false);
  }

  return (
    <form className="formulario" onSubmit={crear} noValidate aria-label="Añadir una nota">
      <Selector etiqueta="Clase" value={clase} onChange={(e) => setClase(e.target.value as Clase)}>
        {GRUPOS.map((g) => (
          <option key={g.clase} value={g.clase}>
            {NOMBRE_CLASE[g.clase]}
          </option>
        ))}
      </Selector>
      <Campo etiqueta="Nota" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={2000} />
      <Campo etiqueta="Vence" type="date" value={vence} onChange={(e) => setVence(e.target.value)} ayuda="Opcional." />
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="submit" className="boton pri" disabled={ocupado || !texto.trim()}>
          Añadir nota
        </button>
      </div>
    </form>
  );
}

/** Las notas de un área: lo primero que lee un agente al llegar. Las reglas solo las escriben las personas. */
export function Notas({ areaId }: { areaId: string }) {
  const area = useAreas().areas.find((a) => a.area === areaId);
  const { escribe } = useNivel(areaId);
  const lectura = useAccion<Lectura>("nucleo.leer_notas", { area: areaId });

  return (
    <div className="pagina">
      <Atras a={`/a/${areaId}`} nombre={area?.nombre ?? "Área"} />
      <div className="cab-pagina">
        <div>
          <h1 className="titulo-pagina">Notas</h1>
        </div>
      </div>
      <p className="gris intro-notas">Lo primero que lee un agente al entrar a esta área. Las reglas las escribes tú; los agentes solo dejan observaciones, pendientes y propuestas.</p>
      <Cargable lectura={lectura} que="las notas">
        {({ areas }) => {
          const a = areas[0];
          if (!a) return <p className="gris">Esta área no tiene notas.</p>;
          return (
            <div className="dos-columnas">
              <div className="columna">
                {GRUPOS.map((g) => {
                  const lista = a.notas.filter((n) => n.clase === g.clase);
                  return (
                    <section key={g.clase} className="hoja" aria-labelledby={`notas-${g.clase}`}>
                      <h2 id={`notas-${g.clase}`}>
                        {g.titulo}
                        <span>{lista.length}</span>
                      </h2>
                      <p className="gris">{g.ayuda}</p>
                      {lista.length === 0 ? (
                        <p className="gris">Ninguna.</p>
                      ) : (
                        <ul className="filas">
                          {lista.map((n) => (
                            <Fila key={n.nota} n={n} coleccion={a.coleccion} escribe={escribe} alCambiar={lectura.recargar} />
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })}
              </div>
              <div className="columna">
                {escribe ? (
                  <section className="hoja" aria-labelledby="nota-nueva">
                    <h2 id="nota-nueva">Añadir una nota</h2>
                    <Nueva coleccion={a.coleccion} alCrear={lectura.recargar} />
                  </section>
                ) : (
                  <section className="hoja">
                    <p className="gris">Solo puedes leer las notas de esta área.</p>
                  </section>
                )}
              </div>
            </div>
          );
        }}
      </Cargable>
    </div>
  );
}
