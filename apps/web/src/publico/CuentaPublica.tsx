import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { PALABRA, estaOculto } from "../lib/oculto.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { pesos, pesosEnteros } from "../lib/formato.ts";
import { useOculto } from "../lib/useOculto.ts";
import { BotonOcultar } from "../marco/BotonOcultar.tsx";
import { BotonTema } from "../marco/BotonTema.tsx";
import { Logo } from "../marco/Logo.tsx";
import "../marco/marco.css";
import "./publico.css";
import "./cuenta-publica.css";

// La página pública de una cuenta entre amigos: quien tiene el enlace la ve sin sesión ni cookies y solo puede avisar «ya le pagué»
// (dos números, nunca un monto). Quién es cada quien se elige solo en la memoria de la pestaña.

interface Gasto {
  concepto: string;
  monto: number;
  division: "igual" | "partes" | "consumo";
  pago: number;
  partes: { n: number; monto: number; unidades: number | null; pedido: number | null }[];
}
interface Vista {
  nombre: string;
  desde: string | null;
  hasta: string | null;
  nota: string | null;
  avisos: boolean;
  foto: boolean;
  a_mano: boolean;
  organiza: string | null;
  personas: { n: number; nombre: string }[];
  gastos: Gasto[];
  saldos: { n: number; saldo: number }[];
  liquidacion: { de: number; a: number; monto: number }[];
  pendientes: { de: number; a: number }[];
}
type Estado = { t: "cargando" } | { t: "listo"; vista: Vista } | { t: "no" } | { t: "limite" } | { t: "error" };

const CADA_MS = 60_000;
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const PALABRAS = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"];
const SIN_COOKIES = { credentials: "omit", referrerPolicy: "no-referrer" } as const;

async function pedir(token: string, abierta: boolean): Promise<Estado> {
  try {
    const r = await fetch(`/c/${token}/datos`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ abierta }), ...SIN_COOKIES });
    if (r.status === 200) return { t: "listo", vista: (await r.json()) as Vista };
    if (r.status === 404) return { t: "no" };
    if (r.status === 429) return { t: "limite" };
  } catch {
    // sin red: se reintenta en el siguiente turno
  }
  return { t: "error" };
}

const monto = (c: number) => (c % 100 === 0 ? pesosEnteros(c) : pesos(c));
const M = ({ c }: { c: number }) => <Mascara texto={monto(c)} />;
const N = ({ t }: { t: string }) => <Mascara texto={estaOculto() ? PALABRA : t} />;

function fechas(desde: string | null, hasta: string | null): string | null {
  const parte = (f: string) => ({ d: Number(f.slice(8, 10)), m: Number(f.slice(5, 7)) - 1 });
  if (!desde && !hasta) return null;
  const a = parte((desde ?? hasta) as string);
  const b = parte((hasta ?? desde) as string);
  if (a.d === b.d && a.m === b.m) return `${a.d} de ${MESES[a.m]}`;
  return a.m === b.m ? `${a.d} al ${b.d} de ${MESES[b.m]}` : `${a.d} de ${MESES[a.m]} al ${b.d} de ${MESES[b.m]}`;
}

function Persona({ n, nombre, grande }: { n: number; nombre: string; grande?: boolean }) {
  return (
    <span className={`cp-per${grande ? " grande" : ""}`} data-c={((n - 1) % 6) + 1} aria-hidden="true">
      {estaOculto() ? "•" : (nombre.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toLocaleUpperCase()}
    </span>
  );
}

function Dibujo() {
  return (
    <div className="cp-dibujo" aria-hidden="true">
      <svg viewBox="0 0 400 150" preserveAspectRatio="xMidYMid slice">
        <circle cx="270" cy="68" r="22" fill="currentColor" opacity=".35" />
        <path d="M0 96c40-16 80-16 120 0s80 16 120 0 80-16 160 0v54H0z" fill="currentColor" opacity=".28" />
        <path d="M0 118c40-14 80-14 120 0s80 14 120 0 80-14 160 0v32H0z" fill="currentColor" opacity=".5" />
      </svg>
    </div>
  );
}

function Foto({ token, hay }: { token: string; hay: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!hay) return;
    let actual: string | null = null;
    let vivo = true;
    fetch(`/c/${token}/foto`, SIN_COOKIES)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!b || !vivo) return;
        actual = URL.createObjectURL(b);
        setUrl(actual);
      })
      .catch(() => {});
    return () => {
      vivo = false;
      if (actual) URL.revokeObjectURL(actual);
    };
  }, [token, hay]);
  return hay && url ? <img className="cp-foto" src={url} alt="" /> : <Dibujo />;
}

function Marco({ children, organiza }: { children: ReactNode; organiza?: string | null }) {
  return (
    <div className="marco cp" data-area="finanzas">
      <header className="barra-superior">
        <span className="marca">
          <Logo />
          nodo
        </span>
        <div className="derecha">
          <BotonOcultar />
          <BotonTema />
        </div>
      </header>
      <main className="contenido" id="contenido" tabIndex={-1}>
        {children}
        <footer className="cp-pie">
          <p>
            No necesitas cuenta. Este enlace solo muestra esta cuenta: nada más de {organiza ? <N t={organiza} /> : "quien te la compartió"}. Cualquiera con el enlace ve los nombres, los gastos, los montos y la nota, y puede elegir cualquier nombre de la lista: lo que eliges se queda solo en esta pestaña. Deja de abrir 30 días después de que queden a mano.
          </p>
          <a href="/privacidad" rel="noopener noreferrer">
            Aviso de privacidad
          </a>
        </footer>
      </main>
    </div>
  );
}

function Detalle({ g, n }: { g: Gasto; n: number }) {
  const p = g.partes.find((x) => x.n === n);
  if (g.division === "partes" && p?.unidades != null) {
    const total = g.partes.reduce((s, x) => s + (x.unidades ?? 0), 0);
    return <>{p.unidades === 1 ? "Tu parte" : `Tus ${p.unidades} partes`} de {total}. <M c={g.monto} /> en total</>;
  }
  if (g.division === "consumo" && p?.pedido != null) {
    const comun = p.monto - p.pedido;
    return <><M c={p.pedido} /> que pediste{comun > 0 && <> y <M c={comun} /> de lo compartido</>}</>;
  }
  const k = g.partes.length;
  return k <= 1 ? <>Solo tuyo</> : <><M c={g.monto} /> entre {k <= 10 ? PALABRAS[k] : k}</>;
}

export function CuentaPublica({ token }: { token: string }) {
  useOculto();
  const [estado, setEstado] = useState<Estado>({ t: "cargando" });
  const [yo, setYo] = useState<number | null>(null);
  const [avisados, setAvisados] = useState<string[]>([]);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [sinAvisos, setSinAvisos] = useState(false);
  const [problema, setProblema] = useState<string | null>(null);
  const primera = useRef(true);

  const cargar = useCallback(async () => {
    const nuevo = await pedir(token, primera.current);
    if (nuevo.t === "listo") primera.current = false;
    // una lectura que falla de pasada no borra lo que ya se ve
    setEstado((antes) => ((nuevo.t === "error" || nuevo.t === "limite") && antes.t === "listo" ? antes : nuevo));
  }, [token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const listo = estado.t === "listo";
  useEffect(() => {
    if (!listo) return;
    const refrescar = () => document.visibilityState === "visible" && void cargar();
    const reloj = setInterval(refrescar, CADA_MS);
    document.addEventListener("visibilitychange", refrescar);
    return () => {
      clearInterval(reloj);
      document.removeEventListener("visibilitychange", refrescar);
    };
  }, [listo, cargar]);

  async function avisar(de: number, a: number) {
    const clave = `${de}-${a}`;
    setEnviando(clave);
    setProblema(null);
    try {
      const r = await fetch(`/c/${token}/avisar`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ de, a }), ...SIN_COOKIES });
      if (r.status === 200) setAvisados((x) => [...x, clave]);
      else if (r.status === 404) setEstado({ t: "no" });
      else if (r.status === 403) {
        setSinAvisos(true);
        setProblema("Esta cuenta no admite avisos. Avísale directamente.");
      } else if (r.status === 429) setProblema("Hay demasiados avisos seguidos. Espera un minuto y vuelve a intentarlo.");
      else if (r.status === 400) {
        setProblema("Ese pago ya no hace falta.");
        await cargar();
      } else setProblema("No se pudo avisar. Vuelve a intentarlo.");
    } catch {
      setProblema("No se pudo avisar. Revisa tu conexión y vuelve a intentarlo.");
    }
    setEnviando(null);
    if (!sinAvisos) void cargar();
  }

  if (estado.t === "cargando") {
    return (
      <Marco>
        <p className="gris" role="status">
          Cargando la cuenta…
        </p>
      </Marco>
    );
  }
  if (estado.t !== "listo") {
    const texto = { no: "Este enlace no existe o ya no abre. Pídele a quien te lo mandó uno nuevo.", limite: "Hay demasiadas lecturas seguidas. Espera un minuto y vuelve a intentarlo.", error: "No se pudo cargar. Revisa tu conexión y vuelve a intentarlo." }[estado.t];
    return (
      <Marco>
        <h1 className="titulo-pagina cp-titulo">Cuenta entre amigos</h1>
        <div className="estado" role={estado.t === "no" ? undefined : "alert"}>
          <p>{texto}</p>
          {estado.t !== "no" && (
            <button type="button" className="boton" onClick={() => void cargar()}>
              Reintentar
            </button>
          )}
        </div>
      </Marco>
    );
  }

  const { vista } = estado;
  const persona = vista.personas.find((p) => p.n === yo) ?? null;
  const nombre = (n: number) => vista.personas.find((p) => p.n === n)?.nombre ?? "";
  const cuando = fechas(vista.desde, vista.hasta);
  const total = vista.gastos.reduce((s, g) => s + g.monto, 0);

  const mios = persona ? vista.gastos.map((g) => ({ g, parte: g.partes.find((p) => p.n === persona.n)?.monto ?? 0 })).filter((x) => x.parte > 0) : [];
  const saldo = persona ? (vista.saldos.find((s) => s.n === persona.n)?.saldo ?? 0) : 0;
  const debe = persona ? vista.liquidacion.filter((t) => t.de === persona.n) : [];
  const recibe = persona ? vista.liquidacion.filter((t) => t.a === persona.n) : [];
  const puso = persona ? vista.gastos.filter((g) => g.pago === persona.n).reduce((s, g) => s + g.monto, 0) : 0;
  const hayAvisos = vista.avisos && !sinAvisos;

  return (
    <Marco organiza={vista.organiza}>
      <section className="hoja cp-hero">
        <Foto token={token} hay={vista.foto} />
        <div className="cp-texto">
          <h1>{vista.nombre}</h1>
          <p className="gris">
            {vista.organiza ? (
              <>
                <N t={vista.organiza} /> te compartió la cuenta.
              </>
            ) : (
              "Te compartieron la cuenta."
            )}
            {cuando && ` ${cuando}.`}
          </p>
          {vista.nota && <p className="cp-nota">{vista.nota}</p>}
        </div>
      </section>

      <section className="hoja cp-quien">
        <h2>¿Quién eres?</h2>
        <div className="cp-elige" role="group" aria-label="Quién eres">
          {vista.personas.map((p) => (
            <button key={p.n} type="button" aria-pressed={p.n === yo} onClick={() => setYo(p.n === yo ? null : p.n)}>
              <Persona n={p.n} nombre={p.nombre} />
              <span className="cp-nombre">
                <N t={p.nombre} />
              </span>
            </button>
          ))}
        </div>
        {!persona && <p className="gris">Toca tu nombre para ver lo que te toca.</p>}
      </section>

      {vista.a_mano && (
        <section className="hoja cp-dicho">
          <p className="dicho">Todos a mano. Gracias por pagar</p>
          <p className="sub">Esta cuenta deja de abrir 30 días después de que quedó a mano.</p>
        </section>
      )}

      {persona && !vista.a_mano && (
        <section className="hoja cp-dicho">
          <p className="dicho">
            {saldo < 0 ? (
              <>
                <N t={persona.nombre} />, te toca pagar <M c={-saldo} />
              </>
            ) : saldo > 0 ? (
              <>
                Te deben <M c={saldo} />
              </>
            ) : (
              "Estás a mano"
            )}
          </p>
          <p className="sub">
            {saldo < 0 ? (debe.length === 1 ? "En un pago y quedas a mano." : `En ${PALABRAS[debe.length] ?? debe.length} pagos y quedan todos a mano.`) : saldo > 0 ? "Te lo pagan en cuanto se acomoden." : "No debes nada ni te deben."}
          </p>
        </section>
      )}

      {persona && debe.length > 0 && (
        <div className="cp-pagos">
          {debe.map((t) => {
            const clave = `${t.de}-${t.a}`;
            const espera = avisados.includes(clave) || vista.pendientes.some((p) => p.de === t.de && p.a === t.a);
            return (
              <section className="hoja cp-pagar" key={clave}>
                <Persona n={t.a} nombre={nombre(t.a)} grande />
                <div>
                  <h2>
                    A <N t={nombre(t.a)} />
                  </h2>
                  <p className="cifra">
                    <M c={t.monto} />
                  </p>
                  <p className="chica">Pónganse de acuerdo en cómo pagarle.</p>
                </div>
                {hayAvisos &&
                  (espera ? (
                    <button type="button" className="boton cp-espera" disabled>
                      Avisaste: esperando a que lo confirme
                    </button>
                  ) : (
                    <button type="button" className="boton pri" disabled={enviando === clave} onClick={() => void avisar(t.de, t.a)}>
                      Ya le pagué
                    </button>
                  ))}
              </section>
            );
          })}
          {problema && (
            <p className="cp-problema" role="alert">
              {problema}
            </p>
          )}
        </div>
      )}

      {persona && recibe.length > 0 && !vista.a_mano && (
        <section className="hoja">
          <h2>Quién te paga</h2>
          <ul className="cp-renglones">
            {recibe.map((t) => (
              <li key={t.de}>
                <span className="crece">
                  <b>
                    <N t={nombre(t.de)} />
                  </b>
                  <small>Te paga cuando se acomoden</small>
                </span>
                <span className="der">
                  <b>
                    <M c={t.monto} />
                  </b>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {persona ? (
        <section className="hoja">
          <h2>
            De dónde sale tu parte <span>{puso > 0 ? <>pusiste <M c={puso} /></> : "no pusiste dinero"}</span>
          </h2>
          <ul className="cp-renglones">
            {mios.map(({ g, parte }, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: la lista llega ya ordenada y no se reordena aquí
              <li key={i}>
                <span className="crece">
                  <b>{g.concepto}</b>
                  <small>
                    <Detalle g={g} n={persona.n} />
                  </small>
                </span>
                <span className="der">
                  <b>
                    <M c={parte} />
                  </b>
                  <small>{g.pago === persona.n ? "pagaste tú" : <>pagó <N t={nombre(g.pago)} /></>}</small>
                </span>
              </li>
            ))}
            <li className="cp-total">
              <span className="crece">
                <b>En total</b>
              </span>
              <span className="der">
                <b>
                  <M c={mios.reduce((s, x) => s + x.parte, 0)} />
                </b>
              </span>
            </li>
          </ul>
        </section>
      ) : (
        <section className="hoja">
          <h2>
            La cuenta <span>{vista.gastos.length === 1 ? "1 gasto" : `${vista.gastos.length} gastos`}</span>
          </h2>
          <ul className="cp-renglones">
            {vista.gastos.map((g, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: la lista llega ya ordenada y no se reordena aquí
              <li key={i}>
                <span className="crece">
                  <b>{g.concepto}</b>
                  <small>
                    pagó <N t={nombre(g.pago)} />
                  </small>
                </span>
                <span className="der">
                  <b>
                    <M c={g.monto} />
                  </b>
                </span>
              </li>
            ))}
            <li className="cp-total">
              <span className="crece">
                <b>En total</b>
              </span>
              <span className="der">
                <b>
                  <M c={total} />
                </b>
              </span>
            </li>
          </ul>
        </section>
      )}
    </Marco>
  );
}
