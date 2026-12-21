import { type FormEvent, useState } from "react";
import { accion, olvidarLecturas, useAccion } from "../lib/api.ts";
import { olvidarTodo } from "../sinconexion/motor.ts";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { textoDeError } from "./mensajes.ts";
import { useReautenticacion } from "./reautenticar.tsx";

interface Revision {
  usuario: string;
  frase: string;
  dias_de_gracia: number;
  puede_pedirlo: boolean;
  bloqueos: string[];
  se_borra_con_todo: { espacio: string; nombre: string; areas: number; registros: number; motivo: "personal" | "sin_mas_miembros" }[];
  hay_que_decidir: { espacio: string; nombre: string; miembros: { usuario: string; nombre: string; nombre_de_usuario: string; rol: "administrador" | "miembro" }[] }[];
  escrito_en_areas_de_otras_personas: { registros: number; espacios: { espacio: string; nombre: string; registros: number }[] };
}

/** La elección de cada espacio compartido; sin elegir no se puede seguir. */
interface Eleccion {
  accion?: "transferir" | "eliminar";
  a?: string;
}

const cuenta = (n: number, uno: string, varios: string) => `${n.toLocaleString("es-MX")} ${n === 1 ? uno : varios}`;

function Revisar({ r, elegido, elegir, seguir, cerrar }: { r: Revision; elegido: Record<string, Eleccion>; elegir: (espacio: string, e: Eleccion) => void; seguir: () => void; cerrar: () => void }) {
  const completo = r.hay_que_decidir.every((w) => elegido[w.espacio]?.accion === "eliminar" || (elegido[w.espacio]?.accion === "transferir" && elegido[w.espacio]?.a));
  const ajenos = r.escrito_en_areas_de_otras_personas;
  return (
    <div className="formulario">
      {!r.puede_pedirlo && (
        <div className="bloqueo" role="alert">
          <p className="advertencia-cuenta">Todavía no puedes borrar tu cuenta.</p>
          <ul className="consecuencias">
            {r.bloqueos.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      <h3 className="subtitulo-cuenta">Qué va a pasar</h3>
      <ul className="consecuencias">
        <li>Tu cuenta se desactiva en el acto: se cierran tus sesiones y dejan de servir tus llaves, conexiones, widgets y avisos.</li>
        <li>
          Tienes {r.dias_de_gracia} días para cambiar de opinión: entra a tu cuenta y cancela el borrado. Pasado ese plazo se borra de verdad y ya no se puede deshacer.
        </li>
        <li>Las copias de respaldo conservan tus datos hasta 120 días más; después desaparecen también de ahí.</li>
        <li>
          {ajenos.registros > 0
            ? `Lo que escribiste en áreas de otras personas (${cuenta(ajenos.registros, "registro", "registros")}) se queda, y tu nombre pasa a ser «Persona eliminada».`
            : "Si escribiste algo en áreas de otras personas, se queda con tu nombre cambiado a «Persona eliminada»."}
        </li>
      </ul>
      {r.se_borra_con_todo.length > 0 && (
        <>
          <h3 className="subtitulo-cuenta">Se borra con tu cuenta</h3>
          <ul className="consecuencias">
            {r.se_borra_con_todo.map((w) => (
              <li key={w.espacio}>
                {w.motivo === "personal" ? "Tu espacio personal" : `«${w.nombre}», donde no hay más personas`}: {cuenta(w.areas, "área", "áreas")} y {cuenta(w.registros, "registro", "registros")}.
              </li>
            ))}
          </ul>
        </>
      )}
      {r.hay_que_decidir.map((w) => {
        const e = elegido[w.espacio] ?? {};
        const nombre = `espacio-${w.espacio}`;
        return (
          <fieldset key={w.espacio} className="eleccion">
            <legend>
              «{w.nombre}», compartido con {cuenta(w.miembros.length, "persona", "personas")}
            </legend>
            <p>Elige qué pasa con este espacio. Es obligatorio.</p>
            <label className="opcion">
              <input type="radio" name={nombre} checked={e.accion === "transferir"} onChange={() => elegir(w.espacio, { accion: "transferir", a: e.a ?? w.miembros[0]?.usuario })} />
              <span>Pasar la propiedad a otra persona</span>
            </label>
            {e.accion === "transferir" && (
              <label className="campo">
                <span>Nueva persona dueña</span>
                <select value={e.a ?? ""} onChange={(ev) => elegir(w.espacio, { accion: "transferir", a: ev.target.value })}>
                  {w.miembros.map((m) => (
                    <option key={m.usuario} value={m.usuario}>
                      {m.nombre} (@{m.nombre_de_usuario}){m.rol === "administrador" ? " · administra" : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="opcion">
              <input type="radio" name={nombre} checked={e.accion === "eliminar"} onChange={() => elegir(w.espacio, { accion: "eliminar" })} />
              <span>Eliminar el espacio y todo lo suyo, para todas las personas</span>
            </label>
          </fieldset>
        );
      })}
      <div className="acciones">
        <button type="button" className="boton" onClick={cerrar}>
          Cancelar
        </button>
        {r.puede_pedirlo && (
          <button type="button" className="boton pri" disabled={!completo} onClick={seguir}>
            Continuar
          </button>
        )}
      </div>
    </div>
  );
}

function Confirmacion({ r, elegido, volver, cerrar }: { r: Revision; elegido: Record<string, Eleccion>; volver: () => void; cerrar: () => void }) {
  const { asegurar, dialogo } = useReautenticacion();
  const [escrito, setEscrito] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const igual = escrito.trim().toLowerCase().replace(/\s+/g, " ") === r.frase;

  async function borrar(ev: FormEvent) {
    ev.preventDefault();
    if (!igual) return;
    setOcupado(true);
    setError(null);
    const espacios = r.hay_que_decidir.map((w) => ({ espacio: w.espacio, accion: elegido[w.espacio]!.accion!, ...(elegido[w.espacio]!.accion === "transferir" ? { a: elegido[w.espacio]!.a } : {}) }));
    try {
      await asegurar(() => accion("nucleo.borrar_cuenta", { frase: escrito, espacios }));
      // el servidor ya cerró la sesión: lo guardado en este dispositivo se suelta y se vuelve a la entrada
      await olvidarTodo().catch(() => {});
      location.assign("/entrar");
    } catch (e) {
      setError(textoDeError(e, "No se pudo pedir el borrado."));
      setOcupado(false);
    }
  }

  return (
    <form className="formulario" onSubmit={borrar} noValidate>
      <p className="advertencia-cuenta">Último paso. Tu cuenta se desactiva ahora y se borra de verdad en {r.dias_de_gracia} días.</p>
      <Campo etiqueta={`Escribe «${r.frase}» para confirmar`} value={escrito} onChange={(e) => setEscrito(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={200} error={error} autoFocus />
      <div className="acciones">
        <button type="button" className="boton" onClick={volver} disabled={ocupado}>
          Atrás
        </button>
        <button type="button" className="boton" onClick={cerrar} disabled={ocupado}>
          Cancelar
        </button>
        <button type="submit" className="boton peligro" disabled={ocupado || !igual}>
          Borrar mi cuenta
        </button>
      </div>
      {dialogo}
    </form>
  );
}

export function BorrarCuenta() {
  const [abierta, setAbierta] = useState(false);
  const [paso, setPaso] = useState<1 | 2>(1);
  const [elegido, setElegido] = useState<Record<string, Eleccion>>({});
  // la revisión se pide al abrir y no se guarda: lo que se muestra es lo de ahora
  const lectura = useAccion<Revision>(abierta ? "nucleo.revisar_borrado_de_cuenta" : null, {});
  const cerrar = () => {
    setAbierta(false);
    setPaso(1);
    setElegido({});
  };

  return (
    <section className="hoja hoja-peligro" aria-labelledby="t-borrar">
      <h2 id="t-borrar">Borrar mi cuenta</h2>
      <p className="gris">Borra tu cuenta y todo lo tuyo. Antes ves qué pasará y tienes 30 días para arrepentirte. Si quieres conservar algo, exporta tus datos primero.</p>
      <div className="pie-hoja">
        <button type="button" className="boton peligro-suave" onClick={() => {
            olvidarLecturas();
            setAbierta(true);
          }}>
          Revisar y borrar mi cuenta
        </button>
      </div>
      <Dialogo abierto={abierta} onCerrar={cerrar} titulo={paso === 1 ? "Borrar mi cuenta" : "Confirma el borrado"} clase="cuenta">
        <Cargable lectura={lectura} que="la revisión de tu cuenta">
          {(r) =>
            paso === 1 ? (
              <Revisar r={r} elegido={elegido} elegir={(espacio, e) => setElegido((x) => ({ ...x, [espacio]: e }))} seguir={() => setPaso(2)} cerrar={cerrar} />
            ) : (
              <Confirmacion r={r} elegido={elegido} volver={() => setPaso(1)} cerrar={cerrar} />
            )
          }
        </Cargable>
      </Dialogo>
    </section>
  );
}
