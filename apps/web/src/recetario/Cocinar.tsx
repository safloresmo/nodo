import { minutosDePaso } from "@nodo/core";
import { useEffect, useRef, useState } from "react";
import { faltan, formato, pitar, prepararAudio, useRevisar } from "../lib/reloj.ts";

/** Un reloj corre contra su hora de fin (no suma intervalos), así no se atrasa con la pantalla dormida. */
interface Reloj {
  id: number;
  paso: number;
  min: number;
  fin: number | null; // null: en pausa o terminado
  resto: number; // ms que faltan mientras está en pausa
  listo: boolean;
}

/** Cocinar: un paso a la vez, a pantalla completa y con letra grande; la pantalla no se apaga mientras se cocina. */
export function Cocinar({ nombre, pasos, ingredientes, cerrar }: { nombre: string; pasos: string[]; ingredientes: string[]; cerrar: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [n, setN] = useState(0);
  const [verIngredientes, setVer] = useState(false);
  const ultimo = n === pasos.length - 1;
  const [relojes, setRelojes] = useState<Reloj[]>([]);
  const [ahora, setAhora] = useState(() => Date.now());
  const vivos = useRef<Reloj[]>([]);
  const audio = useRef<AudioContext | null>(null);
  const sigId = useRef(1);
  const poner = (f: (r: Reloj[]) => Reloj[]) => {
    setRelojes((vivos.current = f(vivos.current)));
    setAhora(Date.now());
  };
  const minutos = minutosDePaso(pasos[n] ?? "");

  const iniciar = (min: number) => {
    prepararAudio(audio); // con el toque: antes el navegador no lo deja sonar
    poner((rs) => [...rs, { id: sigId.current++, paso: n, min, fin: Date.now() + min * 60000, resto: min * 60000, listo: false }]);
  };

  useRevisar(() => {
    const t = Date.now();
    if (!vivos.current.some((r) => r.fin != null)) return;
    setAhora(t);
    if (vivos.current.some((r) => r.fin != null && r.fin <= t)) {
      pitar(audio.current);
      poner((rs) => rs.map((r) => (r.fin != null && r.fin <= t ? { ...r, fin: null, resto: 0, listo: true } : r)));
    }
  }, audio);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const anterior = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => {
      d.close();
      if (anterior?.isConnected) anterior.focus();
    };
  }, []);

  // sin soporte, o si se niega, no pasa nada
  useEffect(() => {
    let vivo = true;
    let candado: WakeLockSentinel | null = null;
    const pedir = () =>
      navigator.wakeLock
        ?.request("screen")
        .then((l) => (vivo ? (candado = l) : void l.release().catch(() => {})))
        .catch(() => {});
    void pedir();
    const alVolver = () => document.visibilityState === "visible" && void pedir();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", alVolver);
      void candado?.release().catch(() => {});
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="rec-cocinar"
      aria-label={`Cocinar: ${nombre}`}
      onCancel={(e) => {
        e.preventDefault();
        cerrar();
      }}
    >
      <div className="rec-cocinar-barra">
        <p className="rec-cocinar-nombre">{nombre}</p>
        <button type="button" className="boton" onClick={cerrar}>
          Cerrar
        </button>
      </div>
      {verIngredientes ? (
        <section className="rec-cocinar-cuerpo" aria-label="Ingredientes">
          <h2>Ingredientes</h2>
          <ul className="rec-cocinar-ings">
            {ingredientes.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </section>
      ) : (
        <section className="rec-cocinar-cuerpo">
          <h2 aria-live="polite">
            Paso {n + 1} de {pasos.length}
          </h2>
          <p className="rec-cocinar-paso">{pasos[n]}</p>
          {minutos != null && (
            <button type="button" className="boton rec-cocinar-iniciar" onClick={() => iniciar(minutos)}>
              Iniciar {minutos >= 60 ? `${Math.floor(minutos / 60)} h${minutos % 60 ? ` ${minutos % 60} min` : ""}` : `${minutos} min`}
            </button>
          )}
        </section>
      )}
      {relojes.length > 0 && (
        <section className="rec-relojes" aria-label="Temporizadores">
          <ul>
            {relojes.map((r) => (
              <li key={r.id} className={r.listo ? "rec-reloj listo" : "rec-reloj"}>
                <span className="rec-reloj-de">Paso {r.paso + 1} · {r.min} min</span>
                <span className="rec-reloj-cuenta" role="timer" aria-label={`Paso ${r.paso + 1}`}>
                  {r.listo ? "¡Listo!" : formato(faltan(r, ahora))}
                </span>
                {!r.listo && (
                  <button type="button" className="boton" onClick={() => poner((rs) => rs.map((x) => (x.id !== r.id ? x : x.fin == null ? { ...x, fin: Date.now() + x.resto } : { ...x, fin: null, resto: Math.max(0, x.fin - Date.now()) })))}>
                    {r.fin == null ? "Seguir" : "Pausar"}
                  </button>
                )}
                <button type="button" className="boton" onClick={() => poner((rs) => rs.filter((x) => x.id !== r.id))}>
                  Quitar
                </button>
              </li>
            ))}
          </ul>
          <p className="rec-relojes-ayuda">Si la pantalla se bloquea, el sonido puede no salir.</p>
        </section>
      )}
      <div role="alert" className="rec-cocinar-aviso">
        {relojes.filter((r) => r.listo).map((r) => (
          <p key={r.id}>Terminó el tiempo del paso {r.paso + 1} ({r.min} min).</p>
        ))}
      </div>
      <div className="rec-cocinar-pie">
        <button type="button" className="boton" aria-expanded={verIngredientes} onClick={() => setVer((v) => !v)}>
          {verIngredientes ? "Volver al paso" : "Ver ingredientes"}
        </button>
        <div className="rec-cocinar-nav">
          <button type="button" className="boton" disabled={n === 0} onClick={() => (setVer(false), setN(n - 1))}>
            Anterior
          </button>
          <button type="button" className="boton pri" onClick={() => (ultimo ? cerrar() : (setVer(false), setN(n + 1)))}>
            {ultimo ? "Terminar" : "Siguiente"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
