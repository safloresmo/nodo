import { normalizeConcept } from "@nodo/core";
import { useEffect, useState } from "react";
import { Link, Redirect } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { Atras } from "../ui/Atras.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { telefonoActual } from "../lib/telefono.ts";
import { useAreas } from "../marco/areas.tsx";
import { ASISTENTES, HERRAMIENTAS } from "./asistentes.ts";
import { CrearLlave, fechaHora } from "./Llaves.tsx";
import { Pagina } from "./Pagina.tsx";
import "../paginas/paginas.css";
import "./integraciones.css";
import "./conectar.css";

interface Integracion {
  id: string;
  nombre: string;
  tipo: "propia" | "conector";
  estado: "sin_configurar" | "activa" | "sin_conectar";
  llaves: number;
}

interface Renglon {
  a: string;
  nombre: string;
  frase: string;
  /** Solo cuando Nodo lo sabe de verdad (llaves, enlaces o conexiones vigentes). */
  estado?: string;
}

interface PorAprobar {
  solicitud: string;
  accion: string;
  descripcion: string;
  entrada: Record<string, unknown>;
  cambios: string[];
  llave: string | null;
  vence: string;
}

const verValor = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v));

/** Lo que un agente pidió y espera a que una persona lo apruebe: la aprobación solo se da desde aquí, nunca por el agente. */
function PorAprobar() {
  const lista = useAccion<{ pendientes: PorAprobar[] }>("nucleo.pendientes_de_aprobacion");
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const { recargar } = lista;
  useEffect(() => {
    const t = setInterval(recargar, 15_000);
    return () => clearInterval(t);
  }, [recargar]);
  const pendientes = lista.datos?.pendientes ?? [];
  if (pendientes.length === 0) return null;

  async function responder(p: PorAprobar, aprobar: boolean) {
    setOcupado(true);
    try {
      await accion("nucleo.aprobar_operacion", { solicitud: p.solicitud, aprobar });
      avisar(aprobar ? "Aprobada: el agente ya puede repetirla" : "Rechazada");
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo responder.");
    }
    recargar();
    setOcupado(false);
  }

  return (
    <section className="hoja" aria-labelledby="por-aprobar-titulo">
      <h2 id="por-aprobar-titulo">Por aprobar</h2>
      <p className="gris">Un agente tuyo pidió algo que cambia dinero o datos fuera de Nodo. No pasa hasta que lo apruebes aquí; vale una sola vez y por 3 días.</p>
      <ul className="filas">
        {pendientes.map((p) => (
          <li key={p.solicitud} className="fila fila-miembro">
            <div className="crece">
              <div>{p.descripcion}</div>
              <div className="gris detalle">
                {p.llave ?? "Un agente"} · <code>{p.accion}</code> · vence {fechaHora(p.vence)}
              </div>
              {p.cambios?.length > 0 && <p className="detalle">Cambió desde que se pidió: {p.cambios.join("; ")}.</p>}
              {/* lo que se aprueba es esta llamada exacta: si el agente cambia un solo dato, pide otra aprobación */}
              <ul className="detalle">
                {Object.entries(p.entrada ?? {}).map(([campo, valor]) => (
                  <li key={campo}>
                    <code>{campo}</code>: {verValor(valor)}
                  </li>
                ))}
              </ul>
            </div>
            <div className="acciones-fila">
              <button type="button" className="boton" disabled={ocupado} onClick={() => void responder(p, false)}>
                Rechazar
              </button>
              <button type="button" className="boton pri" disabled={ocupado} onClick={() => void responder(p, true)}>
                Aprobar
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

type Grupo = "asistentes" | "programacion" | "aplicaciones";
const GRUPOS: Record<Grupo, { titulo: string; frase: string }> = {
  asistentes: { titulo: "Asistentes", frase: "Claude, ChatGPT, Muse, Grok y más" },
  programacion: { titulo: "Programación", frase: "Agentes de terminal y editores" },
  aplicaciones: { titulo: "Aplicaciones", frase: "Widgets, enlaces, webhooks, APIs y más" },
};

/** Los renglones de cada grupo. Un estado solo aparece cuando Nodo lo sabe de verdad (enlaces o conexiones vigentes). */
function renglonesDe(lista: Integracion[]): Record<Grupo, Renglon[]> {
  const widgets = lista.find((x) => x.id === "widgets");
  const conectados = lista.filter((x) => x.tipo === "conector" && x.estado === "activa").length;
  return {
    asistentes: ASISTENTES.map((a) => ({ a: `/integraciones/asistentes/${a.id}`, nombre: a.nombre, frase: a.sesion.split(":")[0]! })),
    programacion: HERRAMIENTAS.map((h) => ({ a: `/integraciones/programacion/${h.id}`, nombre: h.nombre, frase: h.boton ? "Con un botón" : h.comandos ? "Con un comando" : "A mano" })),
    aplicaciones: [
      { a: "/integraciones/widgets", nombre: "Widgets", frase: "Un bloque en la pantalla de tu teléfono", estado: widgets?.estado === "activa" ? plural(widgets.llaves, "enlace", "enlaces") : undefined },
      { a: "/integraciones/enlaces", nombre: "Enlaces públicos", frase: "Un tablero de solo lectura para quien no tiene cuenta" },
      { a: "/integraciones/homeassistant", nombre: "Home Assistant", frase: "Temperatura, energía y avisos de tu casa" },
      { a: "/integraciones/webhooks", nombre: "Webhooks", frase: "Que Nodo avise a otro servicio cuando algo cambie" },
      { a: "/integraciones/extensiones", nombre: "Extensiones", frase: "Plantillas y áreas armadas desde un archivo" },
      { a: "/integraciones/servicios", nombre: "Librería de APIs", frase: "Conecta servicios externos con su llave o su cuenta", estado: conectados > 0 ? plural(conectados, "conectado", "conectados") : undefined },
      { a: "/integraciones/api", nombre: "API y servidor", frase: "Las mismas acciones por HTTP y la dirección del servidor MCP" },
    ],
  };
}

function Fila({ r }: { r: Renglon }) {
  return (
    <li>
      <Link href={r.a} className="renglon-enlace">
        <span>
          {r.nombre}
          {r.estado && <span className="etiqueta">{r.estado}</span>}
          <small className="gris">{r.frase}</small>
        </span>
        <span aria-hidden="true">›</span>
      </Link>
    </li>
  );
}

/** Un grupo entero, para quien no sabe el nombre: cada integración con su página. */
export function PaginaGrupo({ grupo }: { grupo: Grupo }) {
  const lista = useAccion<{ integraciones: Integracion[] }>("nucleo.listar_integraciones");
  return (
    <Pagina titulo={GRUPOS[grupo].titulo}>
      <ul className="lista-int">
        {renglonesDe(lista.datos?.integraciones ?? [])[grupo].map((r) => (
          <Fila key={r.a} r={r} />
        ))}
      </ul>
    </Pagina>
  );
}

function Que({ lista }: { lista: Integracion[] }) {
  const [q, setQ] = useState("");
  const todos = renglonesDe(lista);
  const finanzas = useAreas().areas.filter((a) => a.modulo === "finanzas" && a.nivel !== "leer");
  const telefono = telefonoActual();
  const servicio = telefono === "android" ? "Google Pay" : "Apple Pay";
  const pagos: Renglon[] = !telefono ? [] : finanzas.map((a) => ({ a: `/a/${a.area}/finanzas/telefono`, nombre: finanzas.length > 1 ? `${servicio} en «${a.nombre}»` : servicio, frase: telefono === "android" ? "Tus pagos con el teléfono se anotan solos" : "Un atajo para que tus pagos se anoten solos" }));
  const buscado = normalizeConcept(q);
  const encontrados = [...pagos, ...Object.values(todos).flat()].filter((r) => normalizeConcept(`${r.nombre} ${pagos.includes(r) ? r.frase : ""}`).includes(buscado));
  return (
    <section className="grupo-int" aria-labelledby="que-conectar">
      <h2 id="que-conectar" className="titulo-grupo">
        ¿Qué quieres conectar?
      </h2>
      <Campo etiqueta="Buscar por nombre" type="search" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      {buscado ? (
        encontrados.length === 0 ? (
          <p className="gris" role="status">
            Ninguna integración se llama así.
          </p>
        ) : (
          <ul className="lista-int" aria-label="Resultados">
            {encontrados.map((r) => (
              <Fila key={r.a} r={r} />
            ))}
          </ul>
        )
      ) : (
        <ul className="lista-int">
          {pagos.map((r) => (
            <Fila key={r.a} r={r} />
          ))}
          {(["asistentes", "programacion"] as Grupo[]).map((g) => (
            <Fila key={g} r={{ a: `/integraciones/${g}`, nombre: GRUPOS[g].titulo, frase: GRUPOS[g].frase }} />
          ))}
          {/* widgets, enlaces y demás se buscan por su nombre: van a la vista, no detrás de otro toque */}
          {todos.aplicaciones.map((r) => (
            <Fila key={r.a} r={r} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** El índice de Integraciones: las llaves a la vista y cada integración en su propia página. */
export function Integraciones() {
  const lista = useAccion<{ integraciones: Integracion[] }>("nucleo.listar_integraciones");
  // las direcciones de antes: el retorno de OAuth (con su aviso) y el ancla de las llaves
  const { search, hash } = window.location;
  if (new URLSearchParams(search).has("conexion")) return <Redirect to={`/integraciones/servicios${search}`} replace />;
  if (hash === "#avanzado") return <Redirect to="/integraciones/llaves" replace />;
  const integraciones = lista.datos?.integraciones ?? [];
  const llaves = integraciones.find((x) => x.id === "mcp")?.llaves;
  return (
    <div className="pagina">
      <Atras a="/yo" nombre="Yo" />
      <h1 className="titulo-pagina">Integraciones</h1>
      <PorAprobar />
      <section className="hoja" aria-labelledby="tus-llaves">
        <h2 id="tus-llaves" className="solo-lector">
          Tus llaves
        </h2>
        <p className="gris">Una llave deja que una app o un asistente entre a las áreas que tú elijas.</p>
        <div className="botones-llaves">
          <CrearLlave alTerminar={lista.recargar} siguiente={<p>Pégala en la app o el asistente que la pide. Si no sabes dónde, busca su nombre aquí en Integraciones.</p>} />
          <Link href="/integraciones/llaves" className="boton enlace-boton">
            Mis llaves{llaves === undefined ? "" : ` (${llaves})`}
          </Link>
        </div>
      </section>
      <Cargable lectura={lista} que="las integraciones">
        {() => null}
      </Cargable>
      <Que lista={integraciones} />
    </div>
  );
}
