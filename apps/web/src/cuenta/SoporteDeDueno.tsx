import { type FormEvent, useState } from "react";
import { accion, useAccion } from "../lib/api.ts";
import { useYo } from "../sesion/SesionProvider.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { fechaHora, lapso, textoDeError } from "./mensajes.ts";
import { HORAS_DE_ACCESO, cambioDeSoporte, nombreDeAccion, queSeVe, useSoporte } from "./soporte.ts";

interface Espacio {
  espacio: string;
  nombre: string;
  tipo: "personal" | "compartido";
  rol: "dueno" | "administrador" | "miembro";
}
interface Area {
  area: string;
  nombre: string;
  espacio: string;
  espacio_id: string;
}

function Conceder({ abierta, alCerrar, alListo }: { abierta: boolean; alCerrar: () => void; alListo: () => void }) {
  const avisar = useAviso();
  // solo la dueña de un espacio concede acceso a él
  const espacios = useAccion<{ espacios: Espacio[] }>(abierta ? "nucleo.listar_espacios" : null, {});
  const areas = useAccion<{ areas: Area[] }>(abierta ? "nucleo.listar_areas" : null, {});
  const [que, setQue] = useState("todo");
  const [horas, setHoras] = useState(24);
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const mios = (espacios.datos?.espacios ?? []).filter((e) => e.rol === "dueno");
  const suyos = new Set(mios.map((e) => e.espacio));
  const areasMias = (areas.datos?.areas ?? []).filter((a) => suyos.has(a.espacio_id));

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    const [tipo, ...ids] = que.split(":");
    const entrada = { horas, ...(nota.trim() ? { nota: nota.trim() } : {}), ...(tipo === "e" ? { espacio: ids[0] } : tipo === "a" ? { espacio: ids[0], area: ids[1] } : {}) };
    try {
      await accion("nucleo.conceder_soporte", entrada);
      avisar("Acceso de soporte concedido");
      cambioDeSoporte();
      alListo();
    } catch (x) {
      setError(textoDeError(x, "No se pudo conceder el acceso."));
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierta} onCerrar={alCerrar} titulo="Dejar que soporte me ayude" clase="cuenta">
      <form className="formulario" onSubmit={enviar} noValidate>
        <p>La operadora de Nodo podrá mirar esto, solo en lectura y sin ver secretos. Todo lo que mire queda anotado aquí, y puedes quitarle el acceso al instante.</p>
        <Selector etiqueta="Qué puede ver" value={que} onChange={(e) => setQue(e.target.value)}>
          <option value="todo">Todo lo mío</option>
          {mios.map((e) => (
            <option key={e.espacio} value={`e:${e.espacio}`}>
              Un espacio: {e.tipo === "personal" ? "Personal" : e.nombre}
            </option>
          ))}
          {areasMias.map((a) => (
            <option key={a.area} value={`a:${a.espacio_id}:${a.area}`}>
              Un área: {a.nombre} ({a.espacio})
            </option>
          ))}
        </Selector>
        <Selector etiqueta="Por cuánto tiempo" value={horas} onChange={(e) => setHoras(Number(e.target.value))}>
          {HORAS_DE_ACCESO.map((h) => (
            <option key={h.horas} value={h.horas}>
              {h.texto}
            </option>
          ))}
        </Selector>
        <Campo etiqueta="Para qué (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={200} ayuda="La ve la operadora." />
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            Conceder acceso
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

/** «Acceso de soporte» en «Avanzado» de Yo: a quién le diste acceso, qué miró, y quitarlo al instante. */
export function SoporteDeDueno() {
  const yo = useYo();
  const avisar = useAviso();
  const lectura = useSoporte(true, 30_000);
  const [abierta, setAbierta] = useState(false);
  // en escritorio sobra lugar: abierta no deja un título solo; en teléfono queda plegada
  const [desplegada] = useState(() => matchMedia("(min-width: 900px)").matches);
  const [ocupada, setOcupada] = useState<string | null>(null);

  async function llamar(id: string, entrada: unknown, listo: string) {
    setOcupada(JSON.stringify(entrada));
    try {
      await accion(id, entrada);
      avisar(listo);
    } catch (x) {
      avisar(textoDeError(x, "No se pudo completar."));
    }
    cambioDeSoporte();
    setOcupada(null);
  }

  return (
    <details className="sub-hoja" open={desplegada}>
      <summary>Acceso de soporte</summary>
      <p className="gris">Nadie de Nodo ve tus datos sin tu permiso. Si necesitas ayuda, puedes dejar que mire una parte por un tiempo, solo lectura y con registro.</p>
      <Cargable lectura={lectura} que="el acceso de soporte">
        {({ concesiones, sesiones }) => {
          const mias = concesiones.filter((c) => c.concedida_por === yo.nombre);
          const sesionesMias = sesiones.filter((s) => s.operador !== yo.nombre);
          return (
            <>
              <h3 className="subtitulo-cuenta">Accesos concedidos</h3>
              {mias.length === 0 ? (
                <p className="estado">No has dado acceso a nadie.</p>
              ) : (
                <ul className="filas">
                  {mias.map((c) => (
                    <li key={c.concesion} className="fila fila-soporte">
                      <div className="crece">
                        <strong>{queSeVe(c)}</strong>
                        <div className="detalle gris">{c.vigente ? `Vigente · vence ${lapso(c.vence)}` : c.revocada ? `Revocado ${fechaHora(c.revocada)}` : `Venció ${fechaHora(c.vence)}`}</div>
                        {c.nota && <div className="detalle gris">«{c.nota}»</div>}
                      </div>
                      {c.vigente && (
                        <button type="button" className="boton peligro-suave" disabled={ocupada !== null} onClick={() => llamar("nucleo.revocar_soporte", { concesion: c.concesion }, "Acceso revocado")} aria-label={`Revocar el acceso a ${queSeVe(c)}`}>
                          Revocar acceso
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="subtitulo-cuenta">Lo que miró la operadora</h3>
              {sesionesMias.length === 0 ? (
                <p className="estado">Nadie ha abierto una sesión de soporte sobre tus datos.</p>
              ) : (
                <ul className="filas">
                  {sesionesMias.map((s) => (
                    <li key={s.sesion} className="fila fila-soporte">
                      <div className="crece">
                        <strong>
                          {s.operador} · {s.area ? `${s.area} (${s.espacio})` : s.espacio}
                        </strong>
                        <div className="detalle gris">
                          «{s.motivo}» · {fechaHora(s.abierta)} · {s.vigente ? `abierta, vence ${lapso(s.vence)}` : s.cerrada_por === "dueno" ? "la cerraste tú" : "cerrada"}
                        </div>
                        <div className="detalle gris">
                          {s.lecturas === 0 ? "Aún no ha mirado nada." : `${s.lecturas} consultas: ${s.acciones.map((a) => `${nombreDeAccion(a.accion)} (${a.veces})`).join(", ")}.`}
                        </div>
                      </div>
                      {s.vigente && (
                        <button type="button" className="boton peligro-suave" disabled={ocupada !== null} onClick={() => llamar("nucleo.cerrar_soporte", { sesion: s.sesion }, "Sesión de soporte cerrada")}>
                          Cerrar ahora
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          );
        }}
      </Cargable>
      <div className="pie-hoja">
        <button type="button" className="boton pri" onClick={() => setAbierta(true)}>
          Dejar que soporte me ayude
        </button>
      </div>
      <Conceder abierta={abierta} alCerrar={() => setAbierta(false)} alListo={() => setAbierta(false)} />
    </details>
  );
}
