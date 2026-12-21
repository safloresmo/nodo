import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { type Area, type Espacio, useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { type Acceso, NIVELES, type Nivel, NOMBRE_DE_NIVEL, fecha } from "./tipos.ts";
import "./compartir.css";

const mensaje = (err: unknown, otro: string) => (err instanceof ErrorDeAccion ? err.message : otro);

/** Invitar por nombre de usuario a un espacio compartido: como administrador o como miembro con sus áreas. */
function InvitarACuenta({ espacio, areas, alInvitar }: { espacio: string; areas: Area[]; alInvitar: () => void }) {
  const avisar = useAviso();
  const [usuario, setUsuario] = useState("");
  const [rol, setRol] = useState<"miembro" | "administrador">("miembro");
  const [niveles, setNiveles] = useState<Record<string, Nivel | "">>({});
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const elegidas = Object.entries(niveles).filter(([, n]) => n);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ usuario: string }>("nucleo.invitar_a_espacio", {
        usuario: usuario.trim(),
        espacio,
        rol,
        ...(rol === "miembro" ? { areas: elegidas.map(([area, nivel]) => ({ area, nivel })) } : {}),
        motivo: "invitación creada desde la web",
      });
      avisar(`Invitación enviada a @${r.usuario}. Entra solo si la acepta.`);
      setUsuario("");
      setNiveles({});
      alInvitar();
    } catch (err) {
      setError(mensaje(err, "No se pudo enviar la invitación."));
    }
    setOcupado(false);
  }

  return (
    <section className="hoja">
      <h2>Invitar a una cuenta</h2>
      <form className="formulario" onSubmit={enviar} noValidate>
        <Campo
          etiqueta="Nombre de usuario"
          value={usuario}
          onChange={(e) => setUsuario(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={31}
          ayuda="Una cuenta que ya existe. Le llega una invitación y entra solo si la acepta."
        />
        <Selector etiqueta="Rol" value={rol} onChange={(e) => setRol(e.target.value as typeof rol)} ayuda={rol === "administrador" ? "Ve todas las áreas y administra el espacio." : "Solo ve las áreas que marques."}>
          <option value="miembro">Miembro</option>
          <option value="administrador">Administrador</option>
        </Selector>
        {rol === "miembro" && (
          <fieldset className="niveles">
            <legend>Áreas</legend>
            {areas.length === 0 && <p className="gris">Este espacio aún no tiene áreas: crea una, o invita a un administrador.</p>}
            {areas.map((a) => (
              <Selector key={a.area} etiqueta={a.nombre} value={niveles[a.area] ?? ""} onChange={(e) => setNiveles((v) => ({ ...v, [a.area]: e.target.value as Nivel | "" }))}>
                <option value="">Sin acceso</option>
                {NIVELES.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </Selector>
            ))}
          </fieldset>
        )}
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="submit" className="boton pri" disabled={ocupado || !usuario.trim() || (rol === "miembro" && elegidas.length === 0)}>
            Invitar
          </button>
        </div>
      </form>
    </section>
  );
}

function PendientesDeCuentas({ acceso, alCambiar }: { acceso: Acceso; alCambiar: () => void }) {
  const avisar = useAviso();
  const { areas } = useAreas();
  const [ocupado, setOcupado] = useState(false);
  const nombreDe = (area: string) => areas.find((a) => a.area === area)?.nombre ?? "un área";
  const lista = acceso.invitaciones;
  if (lista.length === 0) return null;
  return (
    <section className="hoja">
      <h2>Invitaciones a cuentas</h2>
      {lista.map((i) => (
        <div key={i.invitacion} className="fila fila-miembro">
          <div className="crece">
            <div>@{i.para}</div>
            <div className="gris detalle">
              {i.alcance === "area" ? `Área «${i.area ? nombreDe(i.area) : ""}»${i.nivel ? ` · ${NOMBRE_DE_NIVEL[i.nivel].toLowerCase()}` : ""}` : i.rol === "administrador" ? "Administrador" : `Miembro · ${i.areas.map((g) => nombreDe(g.area)).join(", ")}`}
              {" · "}
              {i.estado === "caducada" ? `caducó el ${fecha(i.caduca)}` : `espera respuesta hasta el ${fecha(i.caduca)}`}
            </div>
          </div>
          <button
            type="button"
            className="boton"
            disabled={ocupado}
            onClick={async () => {
              setOcupado(true);
              try {
                await accion("nucleo.cancelar_invitacion", { invitacion: i.invitacion, motivo: "cancelada desde la web" });
                avisar("Invitación cancelada");
                alCambiar();
              } catch (err) {
                avisar(mensaje(err, "No se pudo cancelar."));
              }
              setOcupado(false);
            }}
          >
            Cancelar
          </button>
        </div>
      ))}
    </section>
  );
}

/** Solo el dueño: pasa la propiedad a otro miembro para poder salirse. */
function TransferirEspacio({ espacio, miembros, alCambiar }: { espacio: Espacio; miembros: { usuario: string; nombre: string; nombre_de_usuario: string; invitado: boolean }[]; alCambiar: () => void }) {
  const avisar = useAviso();
  const { recargar } = useAreas();
  const posibles = miembros.filter((m) => !m.invitado);
  const [elegido, setElegido] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const nuevo = posibles.find((m) => m.usuario === (elegido || posibles[0]?.usuario));
  return (
    <section className="hoja">
      <h2>Propiedad del espacio</h2>
      <p className="gris">El dueño no puede salirse ni ser sacado. Para irte, pasa la propiedad a otro miembro: tú quedas como administrador.</p>
      {posibles.length === 0 ? (
        <p className="gris">Aún no hay otro miembro a quien pasársela. Invita a alguien primero.</p>
      ) : (
        <div className="formulario">
          <Selector etiqueta="Nuevo dueño" value={nuevo?.usuario ?? ""} onChange={(e) => setElegido(e.target.value)}>
            {posibles.map((m) => (
              <option key={m.usuario} value={m.usuario}>
                {m.nombre} (@{m.nombre_de_usuario})
              </option>
            ))}
          </Selector>
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setConfirmando(true)}>
              Pasar la propiedad
            </button>
          </div>
        </div>
      )}
      <Confirmar
        abierto={confirmando}
        titulo="Pasar la propiedad"
        texto={nuevo ? `${nuevo.nombre} será la dueña o dueño de «${espacio.nombre}» y tú quedarás como administrador. Solo ella o él podrá volver a transferirlo.` : ""}
        accion="Pasar la propiedad"
        ocupado={ocupado}
        onCerrar={() => setConfirmando(false)}
        onConfirmar={async () => {
          if (!nuevo) return;
          setOcupado(true);
          try {
            await accion("nucleo.transferir_espacio", { espacio: espacio.espacio, usuario: nuevo.usuario, motivo: "propiedad transferida desde la web" });
            setConfirmando(false);
            await recargar();
            alCambiar();
            avisar(`${nuevo.nombre} es ahora quien tiene el espacio`);
          } catch (err) {
            setConfirmando(false);
            avisar(mensaje(err, "No se pudo pasar la propiedad."));
          }
          setOcupado(false);
        }}
      />
    </section>
  );
}

/** Lo que añade la página de un espacio para quien lo administra: invitar a cuentas, ver lo pendiente y, el dueño, pasar la propiedad. */
export function CompartirEspacio({ espacio, areas, miembros, alCambiar }: { espacio: Espacio; areas: Area[]; miembros: { usuario: string; nombre: string; nombre_de_usuario: string; invitado: boolean }[]; alCambiar: () => void }) {
  const acceso = useAccion<Acceso>("nucleo.ver_acceso", { espacio: espacio.espacio });
  const recargar = () => {
    acceso.recargar();
    alCambiar();
  };
  return (
    <>
      <InvitarACuenta espacio={espacio.espacio} areas={areas} alInvitar={recargar} />
      <Cargable lectura={acceso} que="las invitaciones a cuentas">
        {(a) => <PendientesDeCuentas acceso={a} alCambiar={recargar} />}
      </Cargable>
      {espacio.rol === "dueno" && espacio.tipo === "compartido" && <TransferirEspacio espacio={espacio} miembros={miembros} alCambiar={alCambiar} />}
    </>
  );
}
