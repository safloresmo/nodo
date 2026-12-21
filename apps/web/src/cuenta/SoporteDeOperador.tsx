import { type FormEvent, useState } from "react";
import { useLocation } from "wouter";
import { accion } from "../lib/api.ts";
import { useYo } from "../sesion/SesionProvider.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { lapso, textoDeError } from "./mensajes.ts";
import { type Concesion, cambioDeSoporte, queSeVe, useSoporte } from "./soporte.ts";

const HORAS = [1, 2, 4, 8, 24];

function Abrir({ c, alCerrar }: { c: Concesion | null; alCerrar: () => void }) {
  const [, ir] = useLocation();
  const avisar = useAviso();
  const [motivo, setMotivo] = useState("");
  const [horas, setHoras] = useState(2);
  const [espacio, setEspacio] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // una concesión de «todo lo suyo» no dice qué espacio: quien la concedió lo indica
  const id = c?.espacio_id ?? espacio.trim();

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!c) return;
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.abrir_soporte", { espacio: id, ...(c.area_id ? { area: c.area_id } : {}), motivo: motivo.trim(), horas });
      avisar("Sesión de soporte abierta");
      cambioDeSoporte();
      setMotivo("");
      alCerrar();
      ir("/soporte");
    } catch (x) {
      setError(textoDeError(x, "No se pudo abrir la sesión."));
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={c !== null} onCerrar={alCerrar} titulo="Abrir una sesión de soporte" clase="cuenta">
      {c && (
        <form className="formulario" onSubmit={enviar} noValidate>
          <p>
            Vas a ver {queSeVe(c)}, de {c.concedida_por}, en solo lectura. Cada acción tuya queda anotada y a su vista.
          </p>
          {!c.espacio_id && <Campo etiqueta="Id del espacio" value={espacio} onChange={(e) => setEspacio(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} ayuda="Quien concedió el acceso no eligió un espacio: pídele el id del que debes ver." required />}
          <Campo etiqueta="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} ayuda="Lo verá quien concedió el acceso." required autoFocus />
          <Selector etiqueta="Duración" value={horas} onChange={(e) => setHoras(Number(e.target.value))}>
            {HORAS.map((h) => (
              <option key={h} value={h}>
                {h === 1 ? "1 hora" : `${h} horas`}
              </option>
            ))}
          </Selector>
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton" onClick={alCerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado || !motivo.trim() || !id}>
              Abrir sesión
            </button>
          </div>
        </form>
      )}
    </Dialogo>
  );
}

/** Para la operadora: las concesiones vigentes que le dieron y sus sesiones abiertas. */
export function SoporteDeOperador() {
  const yo = useYo();
  const lectura = useSoporte(true, 30_000);
  const [abriendo, setAbriendo] = useState<Concesion | null>(null);
  return (
    <section className="hoja" aria-labelledby="t-soporte-operador">
      <h2 id="t-soporte-operador">Sesiones de soporte</h2>
      <p className="gris">Solo puedes mirar datos de otra persona donde ella te dio acceso, en solo lectura y por un tiempo. Mientras lo hagas, una franja te lo recuerda en toda la aplicación.</p>
      <Cargable lectura={lectura} que="el acceso de soporte">
        {({ concesiones, sesiones }) => {
          // shortcut: «de otra persona» se decide por el nombre que se muestra; si dos personas lo comparten, una concesión propia saldría aquí
          const paraMi = concesiones.filter((c) => c.vigente && c.concedida_por !== yo.nombre);
          const mias = sesiones.filter((s) => s.operador === yo.nombre).slice(0, 5);
          return (
            <>
              <h3 className="subtitulo-cuenta">Accesos que te dieron</h3>
              {paraMi.length === 0 ? (
                <p className="estado">Nadie te ha dado acceso por ahora.</p>
              ) : (
                <ul className="filas">
                  {paraMi.map((c) => (
                    <li key={c.concesion} className="fila fila-soporte">
                      <div className="crece">
                        <strong>
                          {c.concedida_por}: {queSeVe(c)}
                        </strong>
                        <div className="detalle gris">Vence {lapso(c.vence)}</div>
                        {c.nota && <div className="detalle gris">«{c.nota}»</div>}
                      </div>
                      <button type="button" className="boton pri" onClick={() => setAbriendo(c)}>
                        Abrir sesión
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {mias.length > 0 && (
                <>
                  <h3 className="subtitulo-cuenta">Tus sesiones recientes</h3>
                  <ul className="filas">
                    {mias.map((s) => (
                      <li key={s.sesion} className="fila fila-soporte">
                        <div className="crece">
                          <strong>{s.area ? `${s.area} (${s.espacio})` : s.espacio}</strong>
                          <div className="detalle gris">
                            «{s.motivo}» · {s.vigente ? `abierta, vence ${lapso(s.vence)}` : "cerrada"} · {s.lecturas} consultas
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          );
        }}
      </Cargable>
      <Abrir c={abriendo} alCerrar={() => setAbriendo(null)} />
    </section>
  );
}
