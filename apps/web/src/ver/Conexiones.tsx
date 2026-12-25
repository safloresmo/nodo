import { useEffect, useRef, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { type Conexion, Conectar, type Servicio, resumenDeCorrida } from "../integraciones/Biblioteca.tsx";
import { mensajeDeDesconexion, textoDeDesconexion } from "../integraciones/ConectarOauth.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { type Escuchado, type Sonando, errorDeLastfm, masEscuchados, ultimaSonada } from "./escuchas.ts";
import { huboCambioDeVer, useCuenta } from "./cambios.ts";

const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
type DeLista = Conexion & { area: string | null };

/** Steam, Last.fm y Trakt: dónde se conectan, qué pegar y cuándo llegó lo último. */
export function Conexiones({ areaId }: { areaId: string }) {
  const catalogo = useAccion<{ servicios: Servicio[] }>("nucleo.listar_catalogo_de_apis");
  const conexiones = useAccion<{ conexiones: DeLista[] }>("nucleo.listar_conexiones");
  const [conectando, setConectando] = useState<Servicio | null>(null);
  const servicios = catalogo.datos?.servicios ?? [];
  const lista = (conexiones.datos?.conexiones ?? []).filter((c) => c.estado !== "desconectada");
  const recargar = () => {
    conexiones.recargar();
    huboCambioDeVer();
  };
  if (!servicios.some((s) => s.id === "steam" || s.id === "lastfm" || s.id === "trakt")) return null;
  return (
    <details className="hoja v-conexiones">
      <summary>Conexiones: Steam, Last.fm y Trakt</summary>
      {servicios.filter((s) => s.id === "steam").map((s) => (
        <Steam key={s.id} servicio={s} areaId={areaId} mias={lista.filter((c) => c.conector === "steam")} abrir={() => setConectando(s)} alCambiar={recargar} />
      ))}
      {servicios.filter((s) => s.id === "lastfm").map((s) => (
        <Lastfm key={s.id} servicio={s} mias={lista.filter((c) => c.conector === "lastfm")} abrir={() => setConectando(s)} alCambiar={recargar} />
      ))}
      {servicios.filter((s) => s.id === "trakt").map((s) => (
        <Trakt key={s.id} servicio={s} areaId={areaId} mias={lista.filter((c) => c.conector === "trakt")} abrir={() => setConectando(s)} alCambiar={recargar} />
      ))}
      <Conectar servicio={conectando} onCerrar={() => setConectando(null)} alConectar={recargar} areaInicial={areaId} />
    </details>
  );
}

function Desconectar({ c, servicio, alCambiar }: { c: Conexion; servicio: Servicio; alCambiar: () => void }) {
  const avisar = useAviso();
  const [abierto, setAbierto] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  async function hacer() {
    setOcupado(true);
    try {
      const r = await accion<{ revocada: boolean | null }>("nucleo.desconectar_conexion", { conexion: c.conexion });
      setAbierto(false);
      alCambiar();
      avisar(mensajeDeDesconexion(c, r.revocada));
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo desconectar.");
    }
    setOcupado(false);
  }
  return (
    <>
      <button type="button" className="boton" onClick={() => setAbierto(true)}>
        Desconectar
      </button>
      <Confirmar abierto={abierto} titulo={`Desconectar ${servicio.nombre}`} texto={textoDeDesconexion(c)} accion="Desconectar" ocupado={ocupado} onCerrar={() => setAbierto(false)} onConfirmar={() => void hacer()} />
    </>
  );
}

function Steam({ servicio, areaId, mias, abrir, alCambiar }: { servicio: Servicio; areaId: string; mias: DeLista[]; abrir: () => void; alCambiar: () => void }) {
  const aqui = mias.find((c) => c.area === areaId);
  const otra = mias.find((c) => c.area !== areaId);
  return (
    <div className="v-conexion">
      <h3>Steam</h3>
      <p className="gris">Trae tus juegos con sus horas. Lo que jugaste en las últimas dos semanas queda en «Viendo». Lo que cambies a mano no se pisa.</p>
      {aqui ? (
        <FilaDeTraer c={aqui} servicio={servicio} alCambiar={alCambiar} que="tus juegos" />
      ) : otra ? (
        <p className="gris">Ya tienes Steam conectado a otra área ({otra.area_nombre ?? "que no ves"}). Desconéctalo desde «Integraciones» si quieres traer tus juegos aquí.</p>
      ) : (
        <>
          <ol className="v-pasos">
            <li>Entra a steamcommunity.com/dev/apikey, escribe cualquier dominio y copia la llave.</li>
            <li>En Steam, pon tu perfil y los «Detalles del juego» en público.</li>
            <li>Pega la llave y tu SteamID64 (o el nombre de tu perfil) al conectar.</li>
          </ol>
          <button type="button" className="boton pri" onClick={abrir}>
            Conectar Steam
          </button>
        </>
      )}
    </div>
  );
}

function FilaDeTraer({ c, servicio, alCambiar, que }: { c: DeLista; servicio: Servicio; alCambiar: () => void; que: string }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const antes = useRef(c.ultima_sync);
  const espera = useRef<number | undefined>(undefined);
  const [mirando, setMirando] = useState(0);
  useEffect(() => () => clearTimeout(espera.current), []);
  // tras pedir la corrida se vuelve a mirar unos segundos: la hace el servidor aparte
  useEffect(() => {
    if (!mirando) return;
    espera.current = window.setTimeout(() => {
      alCambiar();
      setMirando((n) => (c.ultima_sync !== antes.current || n >= 6 ? 0 : n + 1));
    }, 4000);
    return () => clearTimeout(espera.current);
    // alCambiar cambia en cada vuelta y no debe reiniciar la espera
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mirando, c.ultima_sync]);
  async function traer() {
    setOcupado(true);
    try {
      antes.current = c.ultima_sync;
      await accion("nucleo.sincronizar_ahora", { conexion: c.conexion });
      avisar(`Se pidió traer ${que}: llegan en un momento`);
      setMirando(1);
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo pedir la sincronización.");
    }
    setOcupado(false);
  }
  return (
    <>
      <p className="gris">{c.ultima_sync ? `Última vez: ${fechaHora(c.ultima_sync)}.` : "Aún no trae nada: la primera vez llega en unos minutos, o pídela ahora."}</p>
      {c.ultima_corrida && <p className="gris">{resumenDeCorrida(c.ultima_corrida)}.</p>}
      {c.ultimo_error && (
        <p className="error-formulario" role="alert">
          {c.ultimo_error}
        </p>
      )}
      <div className="v-botones">
        <button type="button" className="boton pri" disabled={ocupado || mirando > 0 || c.estado === "reautorizar"} onClick={() => void traer()}>
          {mirando > 0 ? "Trayendo…" : `Traer de ${servicio.nombre}`}
        </button>
        <Desconectar c={c} servicio={servicio} alCambiar={alCambiar} />
      </div>
    </>
  );
}

function Trakt({ servicio, areaId, mias, abrir, alCambiar }: { servicio: Servicio; areaId: string; mias: DeLista[]; abrir: () => void; alCambiar: () => void }) {
  const aqui = mias.find((c) => c.area === areaId);
  const otra = mias.find((c) => c.area !== areaId);
  return (
    <div className="v-conexion">
      <h3>Trakt</h3>
      <p className="gris">Trae lo que viste como «Terminado», las series a medias como «Viendo» y tu lista de pendientes como «Quiero ver». Lo que cambies a mano no se pisa.</p>
      {aqui ? (
        <FilaDeTraer c={aqui} servicio={servicio} alCambiar={alCambiar} que="tus series y películas" />
      ) : otra ? (
        <p className="gris">Ya tienes Trakt conectado a otra área ({otra.area_nombre ?? "que no ves"}). Desconéctalo desde «Integraciones» si quieres traer tus títulos aquí.</p>
      ) : (
        <>
          <ol className="v-pasos">
            <li>Entra a trakt.tv/oauth/applications, crea una aplicación y copia su Client ID.</li>
            <li>En Trakt, pon tu perfil en público.</li>
            <li>Pega el Client ID y tu usuario de Trakt al conectar.</li>
          </ol>
          <button type="button" className="boton pri" onClick={abrir}>
            Conectar Trakt
          </button>
        </>
      )}
    </div>
  );
}

function Lastfm({ servicio, mias, abrir, alCambiar }: { servicio: Servicio; mias: DeLista[]; abrir: () => void; alCambiar: () => void }) {
  const c = mias[0];
  return (
    <div className="v-conexion">
      <h3>Last.fm</h3>
      <p className="gris">Muestra tus artistas y canciones de la semana y lo último que sonó. No guarda nada: lo pide al abrir esta pantalla.</p>
      {c ? (
        <div className="v-botones">
          <span className="gris">Conectado: {c.nombre}.</span>
          <Desconectar c={c} servicio={servicio} alCambiar={alCambiar} />
        </div>
      ) : (
        <>
          <ol className="v-pasos">
            <li>Entra a last.fm/api/account/create y crea una aplicación con cualquier nombre.</li>
            <li>Copia la «API key».</li>
            <li>Pégala y escribe tu usuario de Last.fm al conectar.</li>
          </ol>
          <button type="button" className="boton pri" onClick={abrir}>
            Conectar Last.fm
          </button>
        </>
      )}
    </div>
  );
}

interface Escuchas {
  artistas: Escuchado[];
  canciones: Escuchado[];
  ultima: Sonando | null;
}
const MINUTOS_EN_CACHE = 10;
const cache = new Map<string, { t: number; d: Escuchas }>();

async function pedir(conexion: string): Promise<Escuchas> {
  const usar = async (operacion: string, parametros: Record<string, unknown>) => {
    const r = await accion<{ ok: boolean; error: string | null; contenido: unknown }>("nucleo.usar_api", { conexion, operacion, parametros });
    const mensaje = errorDeLastfm(r.contenido);
    if (!r.ok || mensaje) throw new Error(mensaje ?? "Last.fm no respondió. Revisa tu llave y tu usuario.");
    return r.contenido;
  };
  const [artistas, canciones, ultimas] = await Promise.all([
    usar("artistas", { period: "7day", limit: 5 }),
    usar("canciones", { period: "7day", limit: 5 }),
    usar("ultimas", { limit: 1 }),
  ]);
  return { artistas: masEscuchados(artistas, "topartists"), canciones: masEscuchados(canciones, "toptracks"), ultima: ultimaSonada(ultimas) };
}

/** «Lo que escuchas»: solo aparece con Last.fm conectado. Se pide al abrir y se recuerda unos minutos. */
export function LoQueEscuchas() {
  const conexiones = useAccion<{ conexiones: Conexion[] }>("nucleo.listar_conexiones");
  const n = useCuenta();
  const { recargar } = conexiones;
  useEffect(() => {
    if (n > 0) recargar();
  }, [n]);
  const c = conexiones.datos?.conexiones.find((x) => x.conector === "lastfm" && x.estado === "activa");
  const [datos, setDatos] = useState<Escuchas | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = c?.conexion;
  useEffect(() => {
    if (!id) return;
    const guardado = cache.get(id);
    if (guardado && Date.now() - guardado.t < MINUTOS_EN_CACHE * 60_000) return setDatos(guardado.d);
    let vigente = true;
    pedir(id).then(
      (d) => vigente && (cache.set(id, { t: Date.now(), d }), setDatos(d), setError(null)),
      (e) => vigente && setError(e instanceof Error ? e.message : "No se pudo leer Last.fm."),
    );
    return () => {
      vigente = false;
    };
  }, [id]);
  if (!c) return null;
  const lista = (titulo: string, items: Escuchado[]) => (
    <div className="v-escucha">
      <h3>{titulo}</h3>
      {items.length === 0 ? (
        <p className="gris">Nada esta semana.</p>
      ) : (
        <ol>
          {items.map((x) => (
            <li key={`${x.nombre}|${x.de}`}>
              <b>{x.nombre}</b>
              <small>{[x.de, x.veces !== null ? `${x.veces} veces` : null].filter(Boolean).join(" · ")}</small>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
  return (
    <section className="hoja v-escuchas" aria-labelledby="v-escuchas-t">
      <h2 id="v-escuchas-t">Lo que escuchas</h2>
      {error ? (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      ) : !datos ? (
        <p className="gris">Leyendo Last.fm…</p>
      ) : (
        <>
          <p className="v-ultima">{datos.ultima ? `${datos.ultima.ahora ? "Suena ahora" : "Lo último"}: ${datos.ultima.nombre}${datos.ultima.de ? ` · ${datos.ultima.de}` : ""}` : "Aún no hay reproducciones en tu cuenta."}</p>
          <div className="v-escuchas-cols">
            {lista("Artistas de la semana", datos.artistas)}
            {lista("Canciones de la semana", datos.canciones)}
          </div>
        </>
      )}
    </section>
  );
}
