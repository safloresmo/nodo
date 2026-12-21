
import { type FormEvent, useEffect, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Copiable } from "./Copiable.tsx";
import { Pagina } from "./Pagina.tsx";
import { Qr } from "./Qr.tsx";

// Enlaces públicos de solo lectura a un tablero (docs/adr/0013): crear, ver y revocar. El enlace se muestra una vez.

interface Enlace {
  enlace: string;
  titulo: string;
  prefijo: string;
  area: string | null;
  tablero: string | null;
  bloques: string[];
  estado: "vigente" | "caducado";
  creado: string;
  caduca: string | null;
  con_clave: boolean;
  con_montos: boolean;
  con_autores: boolean;
  aperturas: number;
  aperturas_30_dias: number;
  ultimo_uso: string | null;
}
interface Bloque {
  id: string;
  tipo: string;
  opciones: { titulo?: string };
}

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });
const CADUCIDADES = [
  ["30", "30 días"],
  ["90", "90 días"],
  ["365", "1 año"],
  ["nunca", "No caduca"],
] as const;

function NuevoEnlace({ abierto, onCerrar, alCrear }: { abierto: boolean; onCerrar: () => void; alCrear: (e: { titulo: string; url: string }) => void }) {
  const { areas } = useAreas();
  const [area, setArea] = useState("");
  const [tablero, setTablero] = useState("");
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [titulo, setTitulo] = useState("");
  const [caduca, setCaduca] = useState("90");
  const [montos, setMontos] = useState(false);
  const [autores, setAutores] = useState(false);
  const [clave, setClave] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // un área con dinero pide un segundo paso antes de publicarse
  const [confirmar, setConfirmar] = useState<{ codigo: string; mensaje: string } | null>(null);
  const tableros = useAccion<{ tableros: { tablero: string; nombre: string }[] }>(area ? "nucleo.listar_tableros" : null, { area });
  const vista = useAccion<{ definicion: { bloques: Bloque[] } }>(tablero ? "nucleo.ver_tablero" : null, { tablero });
  const opciones = tableros.datos?.tableros ?? [];
  const bloques = vista.datos?.definicion.bloques ?? [];
  // solo se puede publicar lo que se puede definir
  const publicables = areas.filter((a) => a.nivel === "definicion");

  useEffect(() => {
    setTablero(opciones[0]?.tablero ?? "");
  }, [tableros.datos]);
  useEffect(() => {
    setElegidos(bloques.map((b) => b.id));
  }, [vista.datos]);

  async function crear(e: FormEvent, codigo?: string) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ titulo: string; direccion: string }>("nucleo.crear_enlace_publico", {
        tablero,
        bloques: elegidos,
        ...(titulo.trim() ? { titulo: titulo.trim() } : {}),
        dias: caduca === "nunca" ? null : Number(caduca),
        con_montos: montos,
        con_autores: autores,
        motivo: "enlace público creado desde Integraciones",
        ...(clave ? { clave } : {}),
        ...(codigo ? { confirmacion: codigo } : {}),
      });
      setClave("");
      setTitulo("");
      setConfirmar(null);
      alCrear({ titulo: r.titulo, url: location.origin + r.direccion });
    } catch (err) {
      const d = err instanceof ErrorDeAccion ? (err.detalle as { confirmacion?: string } | undefined) : undefined;
      if (d?.confirmacion) setConfirmar({ codigo: d.confirmacion, mensaje: "Esta área maneja dinero y un enlace público lo abre cualquiera que lo tenga" });
      else setError(err instanceof ErrorDeAccion ? err.message : "No se pudo crear el enlace.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Nuevo enlace público">
      <form className="formulario" onSubmit={(e) => void crear(e, confirmar?.codigo)} noValidate>
        <Selector etiqueta="Área" value={area} onChange={(e) => { setArea(e.target.value); setConfirmar(null); }} ayuda={publicables.length === 0 ? "Solo puedes publicar un área que puedas definir." : undefined}>
          <option value="">Elige un área</option>
          {publicables.map((a) => (
            <option key={a.area} value={a.area}>
              {a.nombre} · {a.espacio}
            </option>
          ))}
        </Selector>
        {area && (
          <Selector etiqueta="Tablero" value={tablero} onChange={(e) => { setTablero(e.target.value); setConfirmar(null); }} disabled={opciones.length === 0} error={tableros.error?.message}>
            {opciones.length === 0 && <option value="">{tableros.cargando ? "Cargando tableros…" : tableros.error ? "No se pudieron cargar" : "Esta área no tiene tableros"}</option>}
            {opciones.map((t) => (
              <option key={t.tablero} value={t.tablero}>
                {t.nombre}
              </option>
            ))}
          </Selector>
        )}
        {tablero && (
          <fieldset className="campo">
            <legend>Bloques que se ven</legend>
            {vista.error && <small role="alert">{vista.error.message}</small>}
            {bloques.map((b) => (
              <label key={b.id} className="casilla">
                <input type="checkbox" checked={elegidos.includes(b.id)} onChange={(e) => { setElegidos(e.target.checked ? [...elegidos, b.id] : elegidos.filter((x) => x !== b.id)); setConfirmar(null); }} />
                <span>
                  {b.opciones.titulo ?? b.id} ({b.tipo})
                </span>
              </label>
            ))}
            <small>Nada más sale: ni los otros bloques, ni los campos que estos no muestran.</small>
          </fieldset>
        )}
        <Campo etiqueta="Título de la página" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={80} ayuda="Opcional: sin él, el nombre del tablero." />
        <Selector etiqueta="Caduca" value={caduca} onChange={(e) => setCaduca(e.target.value)}>
          {CADUCIDADES.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </Selector>
        <label className="casilla">
          <input type="checkbox" checked={montos} onChange={(e) => { setMontos(e.target.checked); setConfirmar(null); }} />
          <span>Mostrar cifras de dinero (por omisión no se ven)</span>
        </label>
        <label className="casilla">
          <input type="checkbox" checked={autores} onChange={(e) => { setAutores(e.target.checked); setConfirmar(null); }} />
          <span>Mostrar quién añadió cada registro</span>
        </label>
        <Campo etiqueta="Contraseña" type="text" autoComplete="off" value={clave} onChange={(e) => setClave(e.target.value)} minLength={4} maxLength={64} ayuda="Opcional, de 4 a 64 caracteres. Quien abra el enlace la tendrá que escribir; pásasela por otro medio." />
        {confirmar && (
          <p className="error-formulario" role="alert">
            {confirmar.mensaje}. Si estás seguro, vuelve a pulsar «Publicar».
          </p>
        )}
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado || !tablero || elegidos.length === 0 || (clave.length > 0 && clave.length < 4)}>
            {confirmar ? "Publicar" : "Crear enlace"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

export function EnlacesPublicos() {
  const lista = useAccion<{ enlaces: Enlace[] }>("nucleo.listar_enlaces_publicos");
  const avisar = useAviso();
  const [abierto, setAbierto] = useState(false);
  const [nuevo, setNuevo] = useState<{ titulo: string; url: string } | null>(null);
  const [revocando, setRevocando] = useState<Enlace | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function revocar(e: Enlace) {
    setRevocando(null);
    setOcupado(true);
    try {
      await accion("nucleo.revocar_enlace_publico", { enlace: e.enlace });
      lista.recargar();
      avisar("Enlace revocado");
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo revocar el enlace.");
    }
    setOcupado(false);
  }

  return (
    <section className="hoja" aria-label="Enlaces públicos">
      <p className="gris">Una página de solo lectura con los bloques de un tablero que elijas, para quien no tiene cuenta. Se actualiza sola, no la indexan los buscadores y la revocas cuando quieras. Quien tenga el enlace ve lo que elegiste: compártelo solo con quien debe verlo.</p>
      <div className="pie-hoja arriba">
        <button type="button" className="boton pri" onClick={() => setAbierto(true)}>
          Nuevo enlace público
        </button>
      </div>
      {nuevo && (
        <div className="enlace-nuevo" role="status">
          <Copiable etiqueta={`Enlace «${nuevo.titulo}»`} texto={nuevo.url} listo="Enlace copiado" />
          <p className="gris">Cópialo ahora: no se volverá a mostrar. Si se pierde, revócalo y crea otro.</p>
          <div className="instrucciones">
            <Qr texto={nuevo.url} etiqueta="Código QR del enlace público" />
          </div>
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setNuevo(null)}>
              Ya lo guardé
            </button>
          </div>
        </div>
      )}
      <Cargable lectura={lista} que="los enlaces públicos">
        {({ enlaces }) =>
          enlaces.length === 0 ? (
            <Vacio titulo="Aún no tienes enlaces públicos">
              <p>Crea uno para enseñar un tablero sin dar acceso a tu cuenta.</p>
            </Vacio>
          ) : (
            <ul className="filas">
              {enlaces.map((e) => (
                <li key={e.enlace} className="fila fila-miembro">
                  <div className="crece">
                    <div>
                      {e.titulo} {e.estado === "caducado" && <span className="etiqueta caducada">Caducado</span>}
                      {e.con_clave && <span className="etiqueta">Con contraseña</span>}
                    </div>
                    <div className="gris detalle">
                      {e.area ?? "Área que ya no ves"} · {e.tablero ?? "tablero"} · {e.bloques.length} {e.bloques.length === 1 ? "bloque" : "bloques"}
                      {e.con_montos ? " · con montos" : ""}
                      {e.con_autores ? " · con autoría" : ""}
                    </div>
                    <div className="gris detalle">
                      Creado el {fecha(e.creado)} · {e.aperturas} {e.aperturas === 1 ? "apertura" : "aperturas"} ({e.aperturas_30_dias} en 30 días)
                      {e.caduca ? ` · caduca el ${fecha(e.caduca)}` : " · no caduca"}
                    </div>
                  </div>
                  <div className="acciones-fila">
                    <button type="button" className="boton" disabled={ocupado} onClick={() => setRevocando(e)} aria-label={`Revocar «${e.titulo}»`}>
                      Revocar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      </Cargable>
      <NuevoEnlace
        abierto={abierto}
        onCerrar={() => setAbierto(false)}
        alCrear={(e) => {
          setAbierto(false);
          setNuevo(e);
          lista.recargar();
        }}
      />
      <Confirmar
        abierto={!!revocando}
        titulo="Revocar enlace público"
        texto={`«${revocando?.titulo ?? ""}» dejará de mostrarse al instante, para siempre. Quien lo tenga verá que no existe.`}
        accion="Revocar"
        ocupado={ocupado}
        onCerrar={() => setRevocando(null)}
        onConfirmar={() => revocando && void revocar(revocando)}
      />
    </section>
  );
}

export function PaginaEnlaces() {
  return (
    <Pagina titulo="Enlaces públicos">
      <EnlacesPublicos />
    </Pagina>
  );
}
