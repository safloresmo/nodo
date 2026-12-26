import { type FormEvent, useState } from "react";
import { accion, useAccion } from "../lib/api.ts";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { EliminarFuerte } from "./Eliminar.tsx";
import { Pagina } from "./Pagina.tsx";
import { AvisoDeRetorno, BannerReautorizar, BotonDeAplicacion, ConectarConOauth, ESTADO, FaltaAplicacion, SinAreaDeSalud, credencialDe, mensajeDe, mensajeDeDesconexion, textoDeDesconexion, useDestino } from "./ConectarOauth.tsx";
import "./biblioteca.css";

export interface Servicio {
  id: string;
  nombre: string;
  descripcion: string;
  aviso: string | null;
  en_uso: "instancia" | "propia" | "ambas" | null;
  sitio: string | null;
  donde_conseguirla: string | null;
  credencial: "cabecera" | "consulta" | "basica" | "oauth2" | "oauth1" | null;
  autorizacion: "llave" | "oauth" | "ambas";
  estado: "listo" | "falta_aplicacion";
  oauth: {
    configurada: boolean;
    client_id: string | null;
    terminacion: string | null;
    retorno: string | null;
    alcances: string[];
    pasos: string[];
    nota: string | null;
    aviso: string | null;
  } | null;
  verificacion: string | null;
  dominios: string[];
  ajustes: { properties?: Record<string, { title?: string; description?: string; default?: unknown }>; required?: string[] } | null;
  sincroniza: boolean;
  operaciones: { operacion: string; descripcion: string; efecto: "lee" | "escribe" }[];
  conexiones: number;
}
export interface Conexion {
  conexion: string;
  conector: string;
  servicio: string;
  nombre: string;
  estado: "activa" | "con_error" | "reautorizar" | "desconectada";
  credencial: "llave" | "oauth2" | "oauth1";
  cuenta: string | null;
  terminacion: string | null;
  area_nombre: string | null;
  sincroniza: boolean;
  ultima_sync: string | null;
  ultimo_error: string | null;
  ultima_corrida: { creados: number; cambiados: number; archivados: number; adoptados: number; saltados: number; reparados?: number; revisar?: number; motivos: string[] } | null;
  probada: { ok: boolean; cuando: string } | null;
  agentes: { llave: string; nombre: string }[];
}
interface LlaveVigente {
  llave: string;
  nombre: string;
  estado: "vigente" | "caducada" | "revocada";
}
interface Uso {
  cuando: string;
  operacion: string;
  efecto: "lee" | "escribe";
  ok: boolean;
  estado: number | null;
  error: string | null;
  llave: string | null;
}

/** «3 nuevos, 12 que ya estaban, 1 no entró (…)»: lo que pasó en la última corrida. */
export function resumenDeCorrida(u: NonNullable<Conexion["ultima_corrida"]>): string {
  const partes = [`${u.creados} nuevos`, ...(u.adoptados ? [`${u.adoptados} que ya estaban`] : []), ...(u.reparados ? [`${u.reparados} duplicados reparados`] : []), ...(u.revisar ? [`${u.revisar} para revisar`] : []), ...(u.saltados ? [`${u.saltados} no entraron`] : []), ...(u.motivos.length ? [`(${u.motivos.join("; ")})`] : [])];
  return `Última corrida: ${partes.join(", ")}`;
}

const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const EN_USO: Record<NonNullable<Servicio["en_uso"]>, string> = {
  instancia: "Disponible por la instalación.",
  propia: "Disponible por tu conexión.",
  ambas: "Disponible por la instalación y por tu conexión.",
};

/** Pegar la llave, probarla y ver el resultado. La llave sale del estado en cuanto se envía: no se vuelve a mostrar. */
export function Conectar({ servicio, onCerrar, alConectar, areaInicial }: { servicio: Servicio | null; onCerrar: () => void; alConectar: () => void; areaInicial?: string }) {
  const { destinos, destino, setArea } = useDestino(servicio, areaInicial);
  const [nombre, setNombre] = useState("");
  const [secreto, setSecreto] = useState("");
  const [ajustes, setAjustes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [resultado, setResultado] = useState<{ ok: boolean; mensaje: string } | null>(null);
  const campos = Object.entries(servicio?.ajustes?.properties ?? {});
  const sinArea = !!servicio?.sincroniza && destinos.length === 0;
  const motivo = secreto.trim().length < 8 ? "Escribe la llave completa" : servicio?.sincroniza && !destino ? "Elige el área" : null;

  function cerrar() {
    setNombre("");
    setSecreto("");
    setAjustes({});
    setArea("");
    setError(null);
    setResultado(null);
    onCerrar();
  }

  async function conectar(e: FormEvent) {
    e.preventDefault();
    if (!servicio) return;
    setOcupado(true);
    setError(null);
    const llave = secreto;
    setSecreto("");
    try {
      // tal cual: un prefijo como «Bearer » lleva su espacio, y uno vacío significa que la llave va sola
      const enviados = Object.fromEntries(campos.map(([k, def]) => [k, ajustes[k] ?? (def.default as string | undefined) ?? ""]));
      const c = await accion<{ conexion: string }>("nucleo.conectar_api", {
        conector: servicio.id,
        secreto: llave,
        ...(nombre.trim() ? { nombre: nombre.trim() } : {}),
        ...(campos.length ? { ajustes: enviados } : {}),
        ...(servicio.sincroniza ? { area: destino } : {}),
      });
      alConectar();
      try {
        setResultado(await accion<{ ok: boolean; mensaje: string }>("nucleo.probar_conexion", { conexion: c.conexion }));
      } catch (err) {
        setResultado({ ok: false, mensaje: `Se guardó la conexión, pero no se pudo probar. ${mensajeDe(err, "")}`.trim() });
      }
      alConectar();
    } catch (err) {
      setError(mensajeDe(err, "No se pudo conectar."));
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={!!servicio} onCerrar={cerrar} titulo={`Conectar ${servicio?.nombre ?? ""}`}>
      {resultado ? (
        <>
          <p className={`api-resultado${resultado.ok ? "" : " falla"}`} role="status">
            {resultado.mensaje}
          </p>
          <div className="acciones">
            <button type="button" className="boton pri" onClick={cerrar}>
              Listo
            </button>
          </div>
        </>
      ) : (
        <form className="formulario" onSubmit={conectar} noValidate>
          {sinArea && servicio && <SinAreaDeSalud servicio={servicio} alCrear={setArea} />}
          {!sinArea && servicio?.donde_conseguirla && <p className="api-ayuda">{servicio.donde_conseguirla}</p>}
          {!sinArea && servicio?.aviso && <p className="api-ayuda">{servicio.aviso}</p>}
          {!sinArea && servicio?.sitio && (
            <p className="api-ayuda">
              <a href={servicio.sitio} target="_blank" rel="noopener noreferrer">
                Abrir la página del servicio
              </a>
            </p>
          )}
          {servicio?.sincroniza && !sinArea && (
              <Selector etiqueta="Dónde guardar lo que traiga" value={destino} onChange={(e) => setArea(e.target.value)} ayuda="Lo que el servicio trae se escribe en esta área, y cada alta queda en su libro.">
                {destinos.map((a) => (
                  <option key={a.area} value={a.area}>
                    {a.nombre} ({a.espacio})
                  </option>
                ))}
              </Selector>
            )}
          {!sinArea && (
            <>
          {campos.map(([k, def]) => (
            <Campo key={k} etiqueta={def.title ?? k} ayuda={def.description} value={ajustes[k] ?? (def.default as string | undefined) ?? ""} onChange={(e) => setAjustes({ ...ajustes, [k]: e.target.value })} autoCapitalize="none" spellCheck={false} />
          ))}
          <Campo etiqueta="Nombre de la conexión" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} placeholder={servicio?.nombre} ayuda="Opcional: para reconocerla si tienes varias." />
          <Campo
            etiqueta="Llave"
            type="password"
            value={secreto}
            onChange={(e) => setSecreto(e.target.value)}
            autoComplete="new-password"
            autoCapitalize="none"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            data-bwignore="true"
            ayuda="Se guarda cifrada en el servidor y no se vuelve a mostrar: solo sus últimos 4 caracteres."
          />
            </>
          )}
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton" onClick={cerrar}>
              Cancelar
            </button>
            {!sinArea && (
              <>
                {motivo && !ocupado && <small className="api-motivo">{motivo}</small>}
                <button type="submit" className="boton pri" disabled={ocupado || !!motivo}>
                  {ocupado ? "Conectando…" : "Conectar y probar"}
                </button>
              </>
            )}
          </div>
        </form>
      )}
    </Dialogo>
  );
}

function Usos({ conexion, onCerrar }: { conexion: Conexion | null; onCerrar: () => void }) {
  const lectura = useAccion<{ usos: Uso[] }>(conexion ? "nucleo.usos_de_conexion" : null, { conexion: conexion?.conexion });
  return (
    <Dialogo abierto={!!conexion} onCerrar={onCerrar} titulo={`Usos de ${conexion?.nombre ?? ""}`}>
      <Cargable lectura={lectura} que="los usos">
        {({ usos }) =>
          usos.length === 0 ? (
            <Vacio titulo="Aún no se ha usado" />
          ) : (
            <ul className="api-usos">
              {usos.map((u, i) => (
                <li key={i}>
                  {fechaHora(u.cuando)} · {u.llave ?? "tú"} · <code>{u.operacion}</code>
                  {u.efecto === "escribe" ? " (escribe)" : ""} · {u.ok ? "salió bien" : `falló${u.error ? `: ${u.error}` : ""}`}
                </li>
              ))}
            </ul>
          )
        }
      </Cargable>
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cerrar
        </button>
      </div>
    </Dialogo>
  );
}

function Renombrar({ conexion, onCerrar, alCambiar }: { conexion: Conexion | null; onCerrar: () => void; alCambiar: () => void }) {
  const [nombre, setNombre] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!conexion) return;
    try {
      await accion("nucleo.renombrar_conexion", { conexion: conexion.conexion, nombre: nombre.trim() });
      setError(null);
      alCambiar();
      onCerrar();
    } catch (err) {
      setError(mensajeDe(err, "No se pudo cambiar el nombre."));
    }
  }
  return (
    <Dialogo abierto={!!conexion} onCerrar={onCerrar} titulo="Cambiar el nombre">
      <form className="formulario" onSubmit={guardar} noValidate>
        <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} placeholder={conexion?.nombre} />
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={!nombre.trim()}>
            Guardar
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

function FilaConexion({ c, llaves, alCambiar }: { c: Conexion; llaves: LlaveVigente[]; alCambiar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [desconectando, setDesconectando] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [renombrando, setRenombrando] = useState(false);
  const [usos, setUsos] = useState(false);
  const [prueba, setPrueba] = useState<{ ok: boolean; mensaje: string } | null>(null);
  const permitidas = new Set(c.agentes.map((a) => a.llave));

  async function hacer(f: () => Promise<unknown>, listo: string) {
    setOcupado(true);
    try {
      await f();
      alCambiar();
      avisar(listo);
    } catch (err) {
      avisar(mensajeDe(err, "No se pudo hacer."));
    }
    setOcupado(false);
  }

  async function desconectar() {
    setOcupado(true);
    try {
      const r = await accion<{ revocada: boolean | null }>("nucleo.desconectar_conexion", { conexion: c.conexion });
      alCambiar();
      avisar(mensajeDeDesconexion(c, r.revocada));
    } catch (err) {
      avisar(mensajeDe(err, "No se pudo desconectar."));
    }
    setOcupado(false);
  }

  async function probar() {
    setOcupado(true);
    setPrueba(null);
    try {
      setPrueba(await accion<{ ok: boolean; mensaje: string }>("nucleo.probar_conexion", { conexion: c.conexion }));
      alCambiar();
    } catch (err) {
      setPrueba({ ok: false, mensaje: mensajeDe(err, "No se pudo probar.") });
    }
    setOcupado(false);
  }

  return (
    <li className="api-conexion">
      <h3>
        {c.nombre} <span className={`etiqueta ${c.estado}`}>{ESTADO[c.estado]}</span>
      </h3>
      {c.estado === "reautorizar" && <BannerReautorizar c={c} volver="/integraciones/servicios" />}
      <p className="gris detalle">
        {c.estado === "desconectada" ? (
          c.servicio
        ) : (
          <>
            {c.servicio !== c.nombre && `${c.servicio} · `}
            {credencialDe(c)}
            {c.probada ? ` · probada el ${fechaHora(c.probada.cuando)}: ${c.probada.ok ? "funciona" : "falló"}` : " · sin probar"}
          </>
        )}
      </p>
      {c.sincroniza && (
        <p className="gris detalle">
          Trae datos a {c.area_nombre ?? "un área que ya no ves"} · {c.ultima_sync ? `última sincronización ${fechaHora(c.ultima_sync)}` : "aún no sincroniza"}
          {c.ultimo_error ? ` · último error: ${c.ultimo_error}` : ""}
          {c.ultima_corrida ? ` · ${resumenDeCorrida(c.ultima_corrida)}` : ""}
        </p>
      )}
      {prueba && (
        <p className={`api-resultado${prueba.ok ? "" : " falla"}`} role="status">
          {prueba.mensaje}
        </p>
      )}
      {c.estado === "desconectada" ? (
        <p className="api-nota">Desconectada: la llave guardada ya se borró y ningún agente puede usarla. Puedes eliminarla de la lista.</p>
      ) : (
      <fieldset className="api-agentes">
        <legend>Agentes que pueden usarla</legend>
        {llaves.length === 0 ? (
          <p className="api-nota">Aún no tienes llaves de agente. Ninguno puede usar esta conexión.</p>
        ) : (
          llaves.map((l) => (
            <label key={l.llave} className="casilla">
              <input
                type="checkbox"
                checked={permitidas.has(l.llave)}
                disabled={ocupado}
                onChange={(e) => void hacer(() => accion("nucleo.permitir_api_a_llave", { conexion: c.conexion, llave: l.llave, permitir: e.target.checked }), e.target.checked ? `«${l.nombre}» ya puede usarla` : `«${l.nombre}» ya no puede usarla`)}
              />
              <span>{l.nombre}</span>
            </label>
          ))
        )}
        <p className="api-nota">Por omisión ninguno. El agente pide la llamada y Nodo la hace: el agente nunca ve la llave.</p>
      </fieldset>
      )}
      <div className="acciones-fila">
        {c.estado !== "desconectada" && (
        <button type="button" className="boton" disabled={ocupado} onClick={() => void probar()} aria-label={`Probar «${c.nombre}»`}>
          Probar
        </button>
        )}
        {c.estado !== "desconectada" && c.sincroniza && (
          <button type="button" className="boton" disabled={ocupado || c.estado === "reautorizar"} onClick={() => void hacer(() => accion("nucleo.sincronizar_ahora", { conexion: c.conexion }), "Se pidió la sincronización")} aria-label={`Sincronizar «${c.nombre}» ahora`}>
            Sincronizar ahora
          </button>
        )}
        <button type="button" className="boton" onClick={() => setUsos(true)} aria-label={`Usos de «${c.nombre}»`}>
          Usos
        </button>
        {c.estado !== "desconectada" && (
          <button type="button" className="boton" onClick={() => setRenombrando(true)} aria-label={`Cambiar el nombre de «${c.nombre}»`}>
            Nombre
          </button>
        )}
        {c.estado !== "desconectada" && (
          <button type="button" className="boton" disabled={ocupado} onClick={() => setDesconectando(true)} aria-label={`Desconectar «${c.nombre}»`}>
            Desconectar
          </button>
        )}
        <button type="button" className="boton peligro-suave" disabled={ocupado} onClick={() => setEliminando(true)} aria-label={`Eliminar «${c.nombre}»`}>
          Eliminar
        </button>
      </div>
      <EliminarFuerte
        abierto={eliminando}
        nombre={c.nombre}
        titulo={`Eliminar «${c.nombre}»`}
        borra={["La llave del servicio guardada (cifrada), si aún la tenía.", "El permiso de los agentes para usarla, su historial de usos y sus sincronizaciones pendientes.", "La conexión en esta lista."]}
        conserva={["Los datos que ya trajo a tus áreas: los datos sincronizados no se borran.", "Lo que se escribió con ella sigue en el libro con su nombre.", "La llave sigue valiendo en el propio servicio: si ya no la quieres, revócala allí."]}
        boton="Eliminar para siempre"
        onCerrar={() => setEliminando(false)}
        onConfirmar={async () => {
          await accion("nucleo.eliminar_conexion", { conexion: c.conexion });
          setEliminando(false);
          alCambiar();
          avisar(`«${c.nombre}» eliminada`);
        }}
      />
      {c.sincroniza && c.estado === "reautorizar" && <p className="api-nota">«Sincronizar ahora» está apagado: vuelve a autorizar la conexión primero.</p>}
      <Usos conexion={usos ? c : null} onCerrar={() => setUsos(false)} />
      <Renombrar conexion={renombrando ? c : null} onCerrar={() => setRenombrando(false)} alCambiar={alCambiar} />
      <Confirmar
        abierto={desconectando}
        titulo="Desconectar"
        texto={textoDeDesconexion(c)}
        accion="Desconectar"
        ocupado={ocupado}
        onCerrar={() => setDesconectando(false)}
        onConfirmar={() => {
          setDesconectando(false);
          void desconectar();
        }}
      />
    </li>
  );
}

/** La librería de APIs: tus conexiones y la lista de servicios a los que puedes conectarte. */
export function Biblioteca() {
  const catalogo = useAccion<{ servicios: Servicio[]; es_operador: boolean }>("nucleo.listar_catalogo_de_apis");
  const conexiones = useAccion<{ conexiones: Conexion[] }>("nucleo.listar_conexiones", { incluir_desconectadas: true });
  const [ocultarDesconectadas, setOcultarDesconectadas] = useState(false);
  const llaves = useAccion<{ llaves: LlaveVigente[] }>("nucleo.listar_llaves");
  const [busqueda, setBusqueda] = useState("");
  const [conectando, setConectando] = useState<Servicio | null>(null);
  const [conectandoOauth, setConectandoOauth] = useState<Servicio | null>(null);
  const recargar = () => {
    catalogo.recargar();
    conexiones.recargar();
  };
  const q = busqueda.trim().toLowerCase();

  return (
    <section className="hoja" aria-label="Librería de APIs">
      <p className="gris">Pega la llave de un servicio y queda listo para usarse, tuyo o de los agentes que tú permitas. La llave se guarda cifrada y nadie la vuelve a ver, tampoco ellos.</p>
      <AvisoDeRetorno />
      <Cargable lectura={conexiones} que="tus conexiones">
        {({ conexiones: todas }) => {
          const desconectadas = todas.filter((c) => c.estado === "desconectada").length;
          const lista = ocultarDesconectadas ? todas.filter((c) => c.estado !== "desconectada") : todas;
          return (
            todas.length > 0 && (
              <>
                {desconectadas > 0 && (
                  <label className="interruptor filtro-revocadas">
                    <input type="checkbox" role="switch" checked={ocultarDesconectadas} onChange={(e) => setOcultarDesconectadas(e.target.checked)} />
                    <span>Ocultar las desconectadas ({desconectadas})</span>
                  </label>
                )}
                <ul className="api-lista" aria-label="Tus conexiones">
                  {lista.map((c) => (
                    <FilaConexion key={c.conexion} c={c} llaves={(llaves.datos?.llaves ?? []).filter((l) => l.estado === "vigente")} alCambiar={recargar} />
                  ))}
                </ul>
              </>
            )
          );
        }}
      </Cargable>
      <div className="api-busqueda">
        <Campo etiqueta="Buscar un servicio" type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} autoComplete="off" />
      </div>
      <Cargable lectura={catalogo} que="la librería de APIs">
        {({ servicios, es_operador }) => {
          const vistos = servicios.filter((s) => !q || `${s.nombre} ${s.descripcion}`.toLowerCase().includes(q));
          return vistos.length === 0 ? (
            <Vacio titulo="Ningún servicio coincide">
              <p>Si no está en la lista, usa «Otro servicio con llave» y escribe su dominio.</p>
            </Vacio>
          ) : (
            <ul className="api-lista">
              {vistos.map((s) => (
                <li key={s.id} className="api-servicio">
                  <details open={!!q}>
                  <summary>
                    <h3>
                      {s.nombre}
                      {s.conexiones > 0 && <span className="etiqueta">{s.conexiones === 1 ? "Conectado" : `${s.conexiones} conexiones`}</span>}
                    </h3>
                    <span className="gris api-resumen" title={s.descripcion}>{s.descripcion}</span>
                  </summary>
                  {s.operaciones.length > 0 && (
                    <p className="api-nota">
                      Ofrece: {s.operaciones.slice(0, 4).map((o) => o.operacion.replaceAll("_", " ")).join(", ")}
                      {s.operaciones.length > 4 ? ` y ${s.operaciones.length - 4} más` : ""}.
                    </p>
                  )}
                  {s.donde_conseguirla && <p className="api-nota">{s.donde_conseguirla}</p>}
                  {s.aviso && <p className="api-nota">{s.aviso}</p>}
                  {s.en_uso && <p className="api-nota" role="status">{EN_USO[s.en_uso]}</p>}
                  {s.en_uso && es_operador && <p className="api-nota">La conexión del operador sirve a todas las personas de la instalación.</p>}
                  {s.oauth && !s.oauth.configurada && <FaltaAplicacion servicio={s} esOperador={es_operador} alCambiar={recargar} />}
                  <div className="acciones-fila">
                    {s.oauth?.configurada && (
                      <button type="button" className="boton pri" onClick={() => setConectandoOauth(s)}>
                        Conectar con {s.nombre}
                      </button>
                    )}
                    {s.autorizacion !== "oauth" && (es_operador || s.en_uso !== "instancia") && (
                      <button type="button" className="boton" onClick={() => setConectando(s)} aria-label={s.autorizacion === "ambas" ? `Conectar ${s.nombre} con una llave` : `Conectar ${s.nombre}`}>
                        {s.autorizacion === "ambas" ? "Conectar con una llave" : "Conectar"}
                      </button>
                    )}
                    {s.oauth?.configurada && es_operador && <BotonDeAplicacion servicio={s} alCambiar={recargar} />}
                  </div>
                  </details>
                </li>
              ))}
            </ul>
          );
        }}
      </Cargable>
      <Conectar servicio={conectando} onCerrar={() => setConectando(null)} alConectar={recargar} />
      <ConectarConOauth servicio={conectandoOauth} onCerrar={() => setConectandoOauth(null)} />
    </section>
  );
}

export function PaginaServicios() {
  return (
    <Pagina titulo="Librería de APIs">
      <Biblioteca />
    </Pagina>
  );
}
