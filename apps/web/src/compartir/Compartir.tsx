import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useYo } from "../sesion/SesionProvider.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Avatar } from "../ui/Avatar.tsx";
import { marcarComparte } from "./comparte.ts";
import { type Acceso, NIVELES, type Nivel, NOMBRE_DE_NIVEL, type Persona, fecha } from "./tipos.ts";
import "./compartir.css";

/** Un selector de nivel compacto; la etiqueta solo se lee con lector de pantalla. */
export function NivelSelect({ etiqueta, valor, onCambio, disabled }: { etiqueta: string; valor: Nivel; onCambio: (n: Nivel) => void; disabled?: boolean }) {
  return (
    <label className="campo nivel-select">
      <span className="oculto-a-la-vista">{etiqueta}</span>
      <select value={valor} disabled={disabled} onChange={(e) => onCambio(e.target.value as Nivel)}>
        {NIVELES.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}

const mensaje = (err: unknown, otro: string) => (err instanceof ErrorDeAccion ? err.message : otro);

/** Quién tiene acceso: nivel editable y retirar; quien administra el espacio no se toca desde aquí. */
function QuienTieneAcceso({ area, personas, alCambiar }: { area: Area; personas: Persona[]; alCambiar: () => void }) {
  const yo = useYo();
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [retirando, setRetirando] = useState<Persona | null>(null);

  async function poner(p: Persona, nivel: Nivel | null) {
    setOcupado(true);
    try {
      await accion("nucleo.cambiar_permiso", { espacio: area.espacio_id, usuario: p.usuario, areas: [{ area: area.area, nivel }], motivo: nivel ? "nivel cambiado desde la web" : "acceso retirado desde la web" });
      avisar(nivel ? `${p.nombre} ahora puede: ${NOMBRE_DE_NIVEL[nivel].toLowerCase()}` : `${p.nombre} ya no ve esta área`);
      alCambiar();
    } catch (err) {
      avisar(mensaje(err, "No se pudo cambiar el acceso."));
    }
    setOcupado(false);
  }

  return (
    <section aria-labelledby="quien-tiene">
      <h3 id="quien-tiene">Quién tiene acceso</h3>
      <ul className="filas">
        {personas.map((p) => (
          <li key={p.usuario} className="fila fila-acceso">
            <Avatar usuario={p.usuario} nombre={p.nombre} />
            <div className="crece">
              <div>
                {p.nombre}
                {p.usuario === yo.usuario && <span className="gris"> (tú)</span>}
              </div>
              <div className="gris detalle">
                @{p.nombre_de_usuario} · {p.rol === "dueno" ? "Dueño del espacio" : p.rol === "administrador" ? "Administra el espacio" : p.rol === "invitado" ? "Invitado a esta área" : "Miembro"}
              </div>
            </div>
            {p.rol === "dueno" || p.rol === "administrador" ? (
              <span className="gris">Todo</span>
            ) : (
              <div className="acciones-fila">
                <NivelSelect etiqueta={`Nivel de ${p.nombre}`} valor={p.nivel ?? "leer"} disabled={ocupado} onCambio={(n) => void poner(p, n)} />
                <button type="button" className="boton" disabled={ocupado} onClick={() => setRetirando(p)}>
                  Retirar
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <Confirmar
        abierto={!!retirando}
        titulo="Retirar el acceso"
        texto={retirando ? `${retirando.nombre} deja de ver «${area.nombre}» en cuanto lo confirmes, y sus llaves de agente, conexiones y widgets sobre esta área dejan de servir. Podrás invitarle de nuevo.` : ""}
        accion="Retirar"
        ocupado={ocupado}
        onCerrar={() => setRetirando(null)}
        onConfirmar={() => {
          const p = retirando;
          setRetirando(null);
          if (p) void poner(p, null);
        }}
      />
    </section>
  );
}

/** Invitar a una cuenta que ya existe. La respuesta es la misma exista o no el nombre: así se dice. */
function InvitarPorUsuario({ area, alInvitar }: { area: Area; alInvitar: () => void }) {
  const avisar = useAviso();
  const yo = useYo();
  const [usuario, setUsuario] = useState("");
  const [nivel, setNivel] = useState<Nivel>("datos");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ usuario: string }>("nucleo.invitar_a_area", { usuario: usuario.trim(), area: area.area, nivel, motivo: "invitación creada desde la web" });
      avisar(`Invitación enviada a @${r.usuario}. Entra solo si la acepta.`);
      setUsuario("");
      marcarComparte(yo.usuario);
      alInvitar();
    } catch (err) {
      setError(mensaje(err, "No se pudo enviar la invitación."));
    }
    setOcupado(false);
  }

  return (
    <section aria-labelledby="invitar-usuario">
      <h3 id="invitar-usuario">Invitar a una cuenta de Nodo</h3>
      <form className="formulario" onSubmit={enviar} noValidate>
        <Campo
          etiqueta="Nombre de usuario"
          value={usuario}
          onChange={(e) => setUsuario(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={31}
          ayuda="Le llega una invitación a su cuenta; no entra hasta que la acepte. Solo ve esta área."
        />
        <label className="campo">
          <span>Qué puede hacer</span>
          <select value={nivel} onChange={(e) => setNivel(e.target.value as Nivel)}>
            {NIVELES.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="submit" className="boton pri" disabled={ocupado || !usuario.trim()}>
            Invitar
          </button>
        </div>
      </form>
    </section>
  );
}

/** Para quien todavía no tiene cuenta: un enlace de un solo uso que entra solo a esta área. */
function InvitarPorEnlace({ area, alCrear }: { area: Area; alCrear: () => void }) {
  const avisar = useAviso();
  const yo = useYo();
  const [nivel, setNivel] = useState<Nivel>("datos");
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function crear() {
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ token: string }>("nucleo.invitar", { espacio: area.espacio_id, rol: "miembro", areas: [{ area: area.area, nivel }], invitado: true, motivo: "enlace creado desde la web" });
      setUrl(`${location.origin}/invitacion/${r.token}`);
      marcarComparte(yo.usuario);
      alCrear();
    } catch (err) {
      setError(mensaje(err, "No se pudo crear el enlace."));
    }
    setOcupado(false);
  }

  async function copiar() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      avisar("Enlace copiado");
    } catch {
      avisar("No se pudo copiar: selecciona el enlace y cópialo a mano");
    }
  }

  return (
    <section aria-labelledby="invitar-enlace">
      <h3 id="invitar-enlace">Invitar con un enlace</h3>
      <p className="gris">Para quien aún no tiene cuenta: la crea con el enlace y entra a esta área.</p>
      <div className="formulario">
        <label className="campo">
          <span>Qué podrá hacer</span>
          <select value={nivel} onChange={(e) => setNivel(e.target.value as Nivel)}>
            {NIVELES.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" disabled={ocupado} onClick={crear}>
            Crear enlace
          </button>
        </div>
      </div>
      {url && (
        <div className="enlace-nuevo">
          <Campo etiqueta="Enlace de invitación" readOnly value={url} onFocus={(e) => e.currentTarget.select()} ayuda="Se muestra una sola vez. Compártelo por un medio privado; sirve para una sola persona." />
          <button type="button" className="boton pri" onClick={copiar}>
            Copiar enlace
          </button>
        </div>
      )}
    </section>
  );
}

function Pendientes({ acceso, alCambiar }: { acceso: Acceso; alCambiar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  if (acceso.invitaciones.length === 0 && acceso.enlaces.length === 0) return null;

  async function hacer(f: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    try {
      await f();
      avisar(ok);
      alCambiar();
    } catch (err) {
      avisar(mensaje(err, "No se pudo completar la acción."));
    }
    setOcupado(false);
  }

  return (
    <section aria-labelledby="pendientes">
      <h3 id="pendientes">Pendientes</h3>
      <ul className="filas">
        {acceso.invitaciones.map((i) => (
          <li key={i.invitacion} className="fila fila-acceso">
            <div className="crece">
              <div>@{i.para}</div>
              <div className="gris detalle">
                {i.nivel ? NOMBRE_DE_NIVEL[i.nivel] : i.alcance === "espacio" ? "Invitación al espacio" : ""} · {i.estado === "caducada" ? `caducó el ${fecha(i.caduca)}` : `espera su respuesta hasta el ${fecha(i.caduca)}`}
              </div>
            </div>
            <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(() => accion("nucleo.cancelar_invitacion", { invitacion: i.invitacion, motivo: "cancelada desde la web" }), "Invitación cancelada")}>
              Cancelar
            </button>
          </li>
        ))}
        {acceso.enlaces.map((l) => (
          <li key={l.invitacion} className="fila fila-acceso">
            <div className="crece">
              <div>Enlace de un solo uso</div>
              <div className="gris detalle">
                {NOMBRE_DE_NIVEL[l.nivel]} · vale hasta el {fecha(l.caduca)}
              </div>
            </div>
            <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(() => accion("nucleo.revocar_invitacion", { invitacion: l.invitacion, motivo: "revocada desde la web" }), "Enlace revocado")}>
              Revocar
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Panel({ area }: { area: Area }) {
  const { recargar } = useAreas();
  const acceso = useAccion<Acceso>("nucleo.ver_acceso", { area: area.area });
  const alCambiar = () => {
    acceso.recargar();
    void recargar();
  };
  return (
    <div className="panel-compartir">
      <Cargable lectura={acceso} que="quién tiene acceso">
        {(a) => (
          <>
            <QuienTieneAcceso area={area} personas={a.personas} alCambiar={alCambiar} />
            <InvitarPorUsuario area={area} alInvitar={alCambiar} />
            <InvitarPorEnlace area={area} alCrear={acceso.recargar} />
            <Pendientes acceso={a} alCambiar={alCambiar} />
          </>
        )}
      </Cargable>
    </div>
  );
}

/** Quien no administra el espacio solo puede dejar el área que le dieron. */
function SalirDelArea({ area }: { area: Area }) {
  const avisar = useAviso();
  const { recargar } = useAreas();
  const [abierto, setAbierto] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  return (
    <>
      <button type="button" className="boton" onClick={() => setAbierto(true)}>
        Salir del área
      </button>
      <Confirmar
        abierto={abierto}
        titulo="Salir del área"
        texto={`Dejarás de ver «${area.nombre}», y tus llaves de agente, conexiones y widgets sobre ella dejarán de servir. Para volver necesitarás otra invitación.`}
        accion="Salir"
        ocupado={ocupado}
        onCerrar={() => setAbierto(false)}
        onConfirmar={async () => {
          setOcupado(true);
          try {
            await accion("nucleo.salir_de_area", { area: area.area });
            setAbierto(false);
            await recargar();
            avisar(`Saliste de «${area.nombre}»`);
            location.assign("/");
          } catch (err) {
            setAbierto(false);
            avisar(mensaje(err, "No se pudo salir del área."));
          }
          setOcupado(false);
        }}
      />
    </>
  );
}

/** La hoja de «Compartir» un área, para abrirla desde donde esté su botón. */
export function DialogoCompartir({ areaId, abierto, onCerrar }: { areaId: string; abierto: boolean; onCerrar: () => void }) {
  const area = useAreas().areas.find((a) => a.area === areaId);
  if (!area) return null;
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={`Compartir «${area.nombre}»`} clase="compartir">
      <Panel area={area} />
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cerrar
        </button>
      </div>
    </Dialogo>
  );
}

/** En la cabecera de un área, para quien solo la recibió: «Salir del área». Quien administra comparte desde el menú del área. */
export function BotonCompartir({ areaId }: { areaId: string }) {
  const area = useAreas().areas.find((a) => a.area === areaId);
  if (!area || area.administras) return null;
  return area.compartida ? <SalirDelArea area={area} /> : null;
}
