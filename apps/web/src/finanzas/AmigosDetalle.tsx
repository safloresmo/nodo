import { dividir } from "@nodo/finanzas/amigos";
import { type FormEvent, type ReactNode, useMemo, useRef, useState } from "react";
import { useAccion } from "../lib/api.ts";
import { reducirFoto, subirTicket } from "../lib/fotoDeTicket.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA, taparImportes } from "../lib/oculto.ts";
import type { Area } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { DibujoAMano } from "./AmigosDibujos.tsx";
import {
  type Acciones, type AvisoDePago, type CategoriaDelArea, type CuentaDeAmigos, type CuentaPropia, type GastoDeCuenta, type Transferencia,
  Portada, aPesos, c, corta, estadoDe, larga, limpio, lista, m, rango, useAcciones, useFoto, useQuien, useTapar,
} from "./AmigosComun.tsx";
import { Per } from "./TandasDibujos.tsx";

type Quien = ReturnType<typeof useQuien>;

const CLAVE_CUENTA = "nodo.amigos.cuenta";
const recordada = (): string | null => {
  try {
    return localStorage.getItem(CLAVE_CUENTA);
  } catch {
    return null;
  }
};
const recordar = (cuenta: string) => {
  try {
    localStorage.setItem(CLAVE_CUENTA, cuenta);
  } catch {
    // dura esta visita
  }
};

/** La dirección completa del enlace solo se conoce al crearlo: se guarda en memoria mientras la página siga abierta. */
const enlacesCreados = new Map<string, string>();

export function DetalleDeCuenta({ x, area, escribe, recargar, alQuitar }: { x: CuentaDeAmigos; area: Area; escribe: boolean; recargar: () => void; alQuitar: () => void }) {
  const resumen = useAccion<{ cuentas: CuentaPropia[]; categorias_disponibles: CategoriaDelArea[] }>(escribe ? "finanzas.resumen" : null, { area: area.area, campos: ["cuentas", "categorias_disponibles"] });
  const acc = useAcciones(area.area, () => {
    recargar();
    resumen.recargar();
  });
  const q = useQuien(x);
  const [dialogo, setDialogo] = useState<{ tipo: "gasto"; gasto?: GastoDeCuenta } | { tipo: "pago"; de: string; a: string; monto: string; aviso?: string } | { tipo: "editar" } | null>(null);
  const [fotoV, setFotoV] = useState(0);
  const propias = (resumen.datos?.cuentas ?? []).filter((y) => !y.tanda && !["credito", "prestamo", "inversion", "retiro"].includes(y.clase) && y.moneda === "MXN");
  const categorias = (resumen.datos?.categorias_disponibles ?? []).filter((y) => y.tipo !== "ingreso");
  const e = estadoDe(x);
  // sin «Quién le paga a quién» son dos columnas y no cuatro huecos: el enlace sube bajo «Cómo va cada quien»
  const sinPagos = x.a_mano || x.gastos.length === 0;
  const cuentan = x.gastos.filter((g) => g.anotado).reduce((a, g) => a + c(g.tu_parte), 0);
  const sinAnotar = x.gastos.filter((g) => !g.anotado).length;
  return (
    <div className="am-detalle">
      <Hero x={x} e={e} escribe={escribe} fotoV={fotoV} acc={acc} alAnadir={() => setDialogo({ tipo: "gasto" })} alEditar={() => setDialogo({ tipo: "editar" })} />
      {escribe && x.avisos.length > 0 && <Avisos x={x} q={q} alConfirmar={(a) => setDialogo({ tipo: "pago", de: a.de!, a: a.a!, monto: a.monto, aviso: a.aviso })} acc={acc} />}
      {escribe && c(x.sin_cuadrar) !== 0 && <SinCuadrar x={x} acc={acc} propias={propias} />}
      {x.a_mano && <AMano x={x} />}
      <div className="am-doce">
        {!sinPagos && <div className="am-a"><QuienPaga x={x} q={q} escribe={escribe} alPagar={(t) => setDialogo({ tipo: "pago", de: t.de, a: t.a, monto: t.monto })} /></div>}
        <div className="am-b">
          <ComoVa x={x} q={q} />
          {sinPagos && <Enlace x={x} escribe={escribe} acc={acc} />}
        </div>
        <div className="am-a">
          <Gastos x={x} q={q} escribe={escribe} alTocar={(g) => setDialogo({ tipo: "gasto", gasto: g })} alAnadir={() => setDialogo({ tipo: "gasto" })} />
          {x.pagos.length > 0 && <Pagos x={x} q={q} escribe={escribe} acc={acc} />}
        </div>
        {!sinPagos && (
          <div className="am-b">
            <Enlace x={x} escribe={escribe} acc={acc} />
          </div>
        )}
      </div>
      <p className="pie-pagina">
        <Mascara texto={taparImportes(`En tu gasto del mes cuentan tus ${m(cuentan)}. Lo demás espera como dinero que te deben.${sinAnotar ? ` ${sinAnotar === 1 ? "Un gasto sin anotar no cuenta" : `${sinAnotar} gastos sin anotar no cuentan`}: solo viven en esta cuenta.` : ""}`)} />
      </p>
      {dialogo?.tipo === "gasto" && <DialogoDeGasto x={x} q={q} gasto={dialogo.gasto} propias={propias} categorias={categorias} acc={acc} alCerrar={() => setDialogo(null)} />}
      {dialogo?.tipo === "pago" && <DialogoDePago x={x} q={q} de={dialogo.de} a={dialogo.a} monto={dialogo.monto} aviso={dialogo.aviso} propias={propias} acc={acc} alCerrar={() => setDialogo(null)} />}
      {dialogo?.tipo === "editar" && <EditarCuenta x={x} acc={acc} alCerrar={() => setDialogo(null)} alQuitar={alQuitar} alCambiarFoto={() => setFotoV((v) => v + 1)} />}
      {acc.dialogoDeConfirmacion}
    </div>
  );
}

// ---------------------------------------------------------------- héroe

function Hero({ x, e, escribe, fotoV, acc, alAnadir, alEditar }: { x: CuentaDeAmigos; e: ReturnType<typeof estadoDe>; escribe: boolean; fotoV: number; acc: Acciones; alAnadir: () => void; alEditar: () => void }) {
  const avisar = useAviso();
  const fechas = rango(x.desde, x.hasta);
  async function compartir() {
    const hecho = enlacesCreados.get(x.grupo);
    if (x.enlace.activo && hecho) return copiar(hecho, avisar);
    if (x.enlace.activo) return document.getElementById("am-enlace")?.scrollIntoView({ behavior: "smooth", block: "center" });
    const r = await acc.hacer<{ direccion: string; token: string }>("finanzas.compartir_cuenta_de_amigos", { grupo: x.grupo, avisos: true, motivo: "enlace para los amigos" }, null);
    if (r) {
      const url = `${location.origin}${r.direccion}`;
      enlacesCreados.set(x.grupo, url);
      await copiar(url, avisar, "Enlace creado y copiado");
    }
  }
  const titulo = e.clase === "vacia" ? "Sin gastos todavía" : e.clase === "mano" ? "Todo a mano" : null;
  const nota = x.personas.length === 1 ? "" : `${x.personas.length} personas`;
  return (
    <section className="hoja am-hero" aria-label={x.nombre}>
      <div className="am-portada grande">
        <Portada grupo={x.grupo} semilla={x.grupo} v={fotoV} />
      </div>
      <div className="am-hero-texto">
        <div>
          <h1 className="titulo-pagina am-nombre">{x.nombre}</h1>
          <p className="gris am-sub">{[fechas, nota].filter(Boolean).join(", ")}</p>
          {x.nota && <p className="gris am-sub">{x.nota}</p>}
        </div>
        <div>
          <p className="am-cifra">
            {titulo ?? (
              <>
                {e.texto} <Mascara texto={m(e.monto)} />
              </>
            )}
          </p>
          <p className="gris">
            {x.gastos.length === 0 ? (
              "Añade el primer gasto para ver quién le debe a quién."
            ) : (
              <Mascara texto={taparImportes(`Todo costó ${m(c(x.total))}. Pusiste ${m(c(x.puse))} y te tocaban ${m(c(x.mi_parte))}.`)} />
            )}
          </p>
        </div>
        <div className="botones">
          {escribe && (
            <button type="button" className="boton pri" onClick={alAnadir}>
              Añadir gasto
            </button>
          )}
          {escribe && (
            <button type="button" className="boton" onClick={() => void compartir()}>
              Compartir enlace
            </button>
          )}
          {escribe && (
            <button type="button" className="boton" onClick={alEditar}>
              Editar
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

async function copiar(url: string, avisar: (t: string) => void, texto = "Enlace copiado") {
  try {
    await navigator.clipboard.writeText(url);
    avisar(texto);
  } catch {
    avisar("No se pudo copiar. Selecciona la dirección y cópiala a mano.");
  }
}

// ---------------------------------------------------------------- avisos de «ya pagué»

function Avisos({ x, q, alConfirmar, acc }: { x: CuentaDeAmigos; q: Quien; alConfirmar: (a: AvisoDePago) => void; acc: Acciones }) {
  return (
    <section className="hoja am-avisos" aria-label="Pagos por confirmar">
      <h2>Por confirmar</h2>
      <ul className="am-renglones">
        {x.avisos.map((a) => {
          const aMi = q.persona(a.a)?.tuyo === true;
          const de = q.nombre(a.de);
          const completo = a.de && a.a;
          return (
            <li key={a.aviso}>
              <div className="crece">
                <b>
                  <Mascara texto={taparImportes(aMi ? `${de} dice que ya te pagó ${m(c(a.monto))}` : `${de} dice que ya le pagó ${m(c(a.monto))} a ${q.nombre(a.a)}`)} />
                </b>
                <small>{aMi ? "Confirma cuando te llegue. Hasta entonces no cambia ningún saldo." : `Confírmalo si ${q.persona(a.a)?.nombre ? "ella o él" : "la persona"} te lo dijo.`}</small>
              </div>
              <div className="botones">
                <button type="button" className="boton pri" disabled={!completo} onClick={() => alConfirmar(a)}>
                  Confirmar
                </button>
                <button type="button" className="boton" onClick={() => void acc.hacer("finanzas.descartar_aviso_de_amigos", { grupo: x.grupo, aviso: a.aviso }, null)}>
                  No fue
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- quién le paga a quién

function QuienPaga({ x, q, escribe, alPagar }: { x: CuentaDeAmigos; q: Quien; escribe: boolean; alPagar: (t: Transferencia) => void }) {
  const mayor = Math.max(1, ...x.liquidacion.map((t) => c(t.monto)));
  const n = x.liquidacion.length;
  return (
    <section className="hoja" aria-label="Quién le paga a quién">
      <div className="am-cab">
        <h2>Quién le paga a quién</h2>
        <span className="gris">{n === 0 ? "sin pagos" : n === 1 ? "en 1 pago" : `en ${n} pagos`}</span>
      </div>
      {n === 0 ? (
        <p className="gris">Todavía no hay nada que pagar. Cuando anotes un gasto aquí verás quién le paga a quién.</p>
      ) : (
        <ul className="am-pagos">
          {x.liquidacion.map((t) => {
            const yoPago = q.persona(t.de)?.tuyo === true;
            const yoCobro = q.persona(t.a)?.tuyo === true;
            const boton = yoCobro ? "Ya me pagó" : yoPago ? "Ya pagué" : "Anotar pago";
            return (
              <li key={`${t.de}-${t.a}`}>
                <div className="am-pago-fila">
                  <span className="am-quien">
                    <Per nombre={q.persona(t.de)?.nombre ?? ""} color={q.color(t.de)} tam={44} />
                    <span>{q.nombre(t.de)}</span>
                  </span>
                  <span className="am-flecha" style={{ "--g": (2 + (6 * c(t.monto)) / mayor).toFixed(1) } as never} role="img" aria-label={`${q.nombre(t.de)} le paga ${m(c(t.monto))} a ${q.nombre(t.a)}`}>
                    <b className="num">
                      <Mascara texto={m(c(t.monto))} />
                    </b>
                    <i />
                  </span>
                  <span className="am-quien der">
                    <span>{q.nombre(t.a)}</span>
                    <Per nombre={q.persona(t.a)?.nombre ?? ""} color={q.color(t.a)} tam={44} />
                  </span>
                </div>
                {escribe && (
                  <div className="am-pago-boton">
                    <button type="button" className="boton" aria-label={`${boton}: ${q.nombre(t.de)} a ${q.nombre(t.a)}`} onClick={() => alPagar(t)}>
                      {boton}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {n > 0 && (
        <p className="am-nota">
          Son los menos posibles. Gasto por gasto serían {x.pagos_gasto_por_gasto}.
        </p>
      )}
    </section>
  );
}

/** Lo que la cuenta del grupo lleva y nadie debe: se dice y se resuelve con una de dos salidas, ambas con «Deshacer». */
function SinCuadrar({ x, acc, propias }: { x: CuentaDeAmigos; acc: Acciones; propias: CuentaPropia[] }) {
  const resto = c(x.sin_cuadrar);
  const cuenta = recordada() && propias.some((p) => p.cuenta === recordada()) ? recordada()! : (propias[0]?.cuenta ?? "");
  return (
    <section className="hoja am-cuadrar" aria-label="Lo que no cuadra">
      <div className="crece">
        <h2>
          <Mascara texto={taparImportes(resto > 0 ? `Quedan ${m(resto)} sin cuadrar` : `Faltan ${m(-resto)} por cuadrar`)} />
        </h2>
        <p className="gris">
          {resto > 0 ? "La cuenta del grupo lleva más de lo que de verdad te deben" : "La cuenta del grupo lleva una deuda tuya que ya no existe"}, porque hay gastos o pagos que no están en tus movimientos. Mientras no lo resuelvas, no cuenta en tu patrimonio ni en lo que te deben.
        </p>
      </div>
      <div className="botones">
        <button type="button" className="boton pri" onClick={() => void acc.hacer("finanzas.cuadrar_cuenta_de_amigos", { grupo: x.grupo, como: "anotar", ...(cuenta ? { cuenta } : {}) }, "Anotado en tus movimientos")}>
          Anotar mi parte
        </button>
        <button type="button" className="boton" onClick={() => void acc.hacer("finanzas.cuadrar_cuenta_de_amigos", { grupo: x.grupo, como: "sin_contar" }, "Cuadrado sin contarlo")}>
          Cuadrar sin contarlo
        </button>
      </div>
    </section>
  );
}

function AMano({ x }: { x: CuentaDeAmigos }) {
  const hasta = x.enlace.activo ? x.enlace.deja_de_abrir : null;
  return (
    <section className="hoja am-mano" aria-label="Todo a mano">
      <DibujoAMano />
      <div>
        <h2>Todos quedaron a mano</h2>
        <p className="gris">Nadie le debe nada a nadie. Si falta un gasto, añádelo y la cuenta se vuelve a abrir.</p>
        {x.enlace.activo ? (
          <p className="gris">{hasta ? `El enlace deja de abrir el ${larga(hasta.slice(0, 10))}, 30 días después de quedar a mano.` : "El enlace deja de abrir 30 días después de quedar a mano."}</p>
        ) : (
          <p className="gris">No hay enlace abierto.</p>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- cómo va cada quien

function ComoVa({ x, q }: { x: CuentaDeAmigos; q: Quien }) {
  const mayor = Math.max(1, ...x.personas.map((p) => Math.abs(c(p.saldo))));
  return (
    <section className="hoja" aria-label="Cómo va cada quien">
      <h2>Cómo va cada quien</h2>
      <ul className="am-balanza">
        {x.personas.map((p) => {
          const s = c(p.saldo);
          const frase = p.tuyo ? `Pusiste ${m(c(p.puso))}, te tocaban ${m(c(p.le_tocaba))}` : `Puso ${m(c(p.puso))}, le tocaban ${m(c(p.le_tocaba))}`;
          return (
            <li key={p.persona}>
              <Per nombre={p.nombre} color={q.color(p.persona)} tam={44} />
              <div className="crece">
                <b>{q.nombre(p.persona)}</b>
                <small>
                  <Mascara texto={taparImportes(frase)} />
                </small>
              </div>
              <span className={`am-saldo ${s > 0 ? "recibe" : ""}`}>{s === 0 ? "A mano" : <Mascara texto={taparImportes(`${s > 0 ? "Recibe" : "Paga"} ${m(Math.abs(s))}`)} />}</span>
              <div className={`am-barra ${s > 0 ? "recibe" : s < 0 ? "paga" : ""}`} role="img" aria-label={s === 0 ? "A mano" : s > 0 ? "A favor" : "En contra"}>
                <i style={{ width: `${(Math.abs(s) * 50) / mayor}%` }} />
                <em />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- gastos y pagos

const NOMBRE_DIVISION = { igual: "Por igual", partes: "Por partes", consumo: "Por consumo" } as const;

function Gastos({ x, q, escribe, alTocar, alAnadir }: { x: CuentaDeAmigos; q: Quien; escribe: boolean; alTocar: (g: GastoDeCuenta) => void; alAnadir: () => void }) {
  return (
    <section className="hoja" aria-label="Gastos">
      <div className="am-cab">
        <h2>Gastos</h2>
        <span className="gris">
          <Mascara texto={m(c(x.total))} />
        </span>
      </div>
      {x.gastos.length === 0 ? (
        <div className="am-vacio-chico">
          <p className="gris">Todavía no hay gastos. Anota lo que se pagó y entre quiénes se divide.</p>
          {escribe && (
            <button type="button" className="boton pri" onClick={alAnadir}>
              Añadir el primero
            </button>
          )}
        </div>
      ) : (
        <ul className="am-gastos">
          {x.gastos.map((g) => {
            const pagoTuyo = q.persona(g.pago)?.tuyo === true;
            const fila = (
              <>
                <Per nombre={q.persona(g.pago)?.nombre ?? ""} color={q.color(g.pago)} tam={44} />
                <span className="crece">
                  <b>{g.concepto}</b>
                  <small>
                    {NOMBRE_DIVISION[g.division]}. {pagoTuyo ? "Pagaste tú" : `Pagó ${q.nombre(g.pago)}`}
                    {g.anotado ? "" : ". Sin anotar"}
                  </small>
                </span>
                <span className="der">
                  <b className="num">
                    <Mascara texto={m(c(g.monto))} />
                  </b>
                  <small>
                    tu parte, <Mascara texto={m(c(g.tu_parte))} />
                  </small>
                </span>
              </>
            );
            return <li key={g.gasto}>{escribe ? <button type="button" onClick={() => alTocar(g)} aria-label={`${g.concepto}, ${m(c(g.monto)) === PALABRA ? "monto oculto" : m(c(g.monto))}. Editar o quitar`}>{fila}</button> : <div className="fila">{fila}</div>}</li>;
          })}
        </ul>
      )}
    </section>
  );
}

function Pagos({ x, q, escribe, acc }: { x: CuentaDeAmigos; q: Quien; escribe: boolean; acc: Acciones }) {
  const [quitar, setQuitar] = useState<string | null>(null);
  return (
    <section className="hoja" aria-label="Pagos anotados">
      <div className="am-cab">
        <h2>Pagos anotados</h2>
      </div>
      <ul className="am-renglones">
        {x.pagos.map((p) => (
          <li key={p.pago}>
            <div className="crece">
              <b>{p.de === q.yo ? `Le pagaste a ${q.nombre(p.a)}` : p.a === q.yo ? `${q.nombre(p.de)} te pagó` : `${q.nombre(p.de)} le pagó a ${q.nombre(p.a)}`}</b>
              <small>
                {corta(p.fecha)}
                {p.anotado ? (c(p.movido) > 0 ? ", movió tus cuentas" : ", sin mover tus cuentas") : ""}
              </small>
            </div>
            <b className="num">
              <Mascara texto={m(c(p.monto))} />
            </b>
            {escribe && (
              <button type="button" className="boton" aria-label={`Quitar el pago de ${q.nombre(p.de)} a ${q.nombre(p.a)}`} onClick={() => setQuitar(p.pago)}>
                Quitar
              </button>
            )}
          </li>
        ))}
      </ul>
      <Confirmar
        abierto={quitar !== null}
        titulo="¿Quitar este pago?"
        texto="Lo que faltaba por pagar vuelve a la cuenta. Si movió dinero de tus cuentas, también se quita ese movimiento."
        accion="Sí, quitar"
        onCerrar={() => setQuitar(null)}
        onConfirmar={async () => {
          await acc.hacer("finanzas.quitar_pago_de_amigos", { grupo: x.grupo, pago: quitar }, "Pago quitado");
          setQuitar(null);
        }}
      />
    </section>
  );
}

// ---------------------------------------------------------------- el enlace

function hace(iso: string, hoy: string): string {
  const dia = new Intl.DateTimeFormat("en-CA").format(new Date(iso));
  if (dia === hoy) return "hoy";
  const ayer = new Intl.DateTimeFormat("en-CA").format(new Date(Date.parse(`${hoy}T12:00:00`) - 86_400_000));
  return dia === ayer ? "ayer" : `el ${corta(dia)}`;
}

function Enlace({ x, escribe, acc }: { x: CuentaDeAmigos; escribe: boolean; acc: Acciones }) {
  const avisar = useAviso();
  const tapar = useTapar();
  const [apagando, setApagando] = useState(false);
  const [apagado, setApagado] = useState(false);
  const url = enlacesCreados.get(x.grupo);
  const e = x.enlace;
  async function crear() {
    const r = await acc.hacer<{ direccion: string }>("finanzas.compartir_cuenta_de_amigos", { grupo: x.grupo, avisos: true, motivo: "enlace para los amigos" }, null);
    if (r) {
      const nuevo = `${location.origin}${r.direccion}`;
      enlacesCreados.set(x.grupo, nuevo);
      setApagado(false);
      await copiar(nuevo, avisar, "Enlace creado y copiado");
    }
  }
  const reglas = (
    <ul className="am-reglas">
      <li>Cualquiera con el enlace ve los nombres, los gastos, los montos y la nota de esta cuenta. Nada más de ti.</li>
      <li>Deja de abrir 30 días después de quedar a mano.</li>
    </ul>
  );
  return (
    <section className="hoja am-enlace" id="am-enlace" aria-label="El enlace para tus amigos">
      <div className="am-cab">
        <h2>El enlace para tus amigos</h2>
        <span className="gris">{e.activo ? "activo" : "apagado"}</span>
      </div>
      {!e.activo ? (
        <>
          <p>{apagado ? "El enlace está apagado: ya no abre." : "Todavía no hay un enlace abierto."} Tus amigos no pueden ver la cuenta hasta que crees otro.</p>
          {reglas}
          {escribe && (
            <div className="botones">
              <button type="button" className="boton pri" onClick={() => void crear()}>
                {apagado ? "Crear otro enlace" : "Crear enlace"}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="am-direccion" aria-label="Dirección del enlace">
            {url ? tapar(url.replace(/^https?:\/\//, "")) : `${tapar(`${location.host}/c/${e.prefijo}…`)}`}
          </div>
          {!url && <p className="gris chica">El enlace completo se muestra una sola vez, al crearlo. Si ya no lo tienes, apágalo y crea otro.</p>}
          <ul className="am-renglones">
            <li>
              <div className="crece">
                <b>{e.aperturas === 0 ? "Todavía nadie lo abre" : `Se abrió ${e.aperturas === 1 ? "1 vez" : `${e.aperturas} veces`}`}</b>
                <small>{e.ultima_apertura ? `La última, ${hace(e.ultima_apertura, x.hoy)}` : "Aquí verás cuándo se abre"}</small>
              </div>
            </li>
            <li>
              <div className="crece">
                <b id="am-avisan">Pueden avisar que ya pagaron</b>
                <small>Tú confirmas cuando te llegue</small>
              </div>
              <button type="button" role="switch" aria-checked={e.avisos} aria-labelledby="am-avisan" disabled={!escribe} className="am-interruptor" onClick={() => void acc.hacer("finanzas.cambiar_enlace_de_amigos", { grupo: x.grupo, avisos: !e.avisos }, null)}>
                <i />
              </button>
            </li>
          </ul>
          {reglas}
          {e.a_mano_desde && e.deja_de_abrir && <p className="gris chica">Quedó a mano el {larga(e.a_mano_desde.slice(0, 10))}. Deja de abrir el {larga(e.deja_de_abrir.slice(0, 10))}.</p>}
          <div className="botones">
            {url && (
              <button type="button" className="boton pri" onClick={() => void copiar(url, avisar)}>
                Copiar enlace
              </button>
            )}
            {url && (
              <a className="boton" href={url} target="_blank" rel="noopener noreferrer">
                Ver como amigo
              </a>
            )}
            {escribe && (
              <button type="button" className="boton" onClick={() => setApagando(true)}>
                Apagar enlace
              </button>
            )}
          </div>
          <Confirmar
            abierto={apagando}
            titulo="¿Apagar el enlace?"
            texto="Deja de abrir al instante y los avisos de pago que no confirmaste se descartan. Después puedes crear otro."
            accion="Sí, apagar"
            onCerrar={() => setApagando(false)}
            onConfirmar={async () => {
              const r = await acc.hacer("finanzas.cambiar_enlace_de_amigos", { grupo: x.grupo, apagar: true }, "Enlace apagado");
              setApagando(false);
              if (r) {
                enlacesCreados.delete(x.grupo);
                setApagado(true);
              }
            }}
          />
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- añadir o editar un gasto

type Division = "igual" | "partes" | "consumo";

interface Calculo {
  montos: Map<string, number>;
  error: string | null;
  texto: string | null;
  compartido: number | null;
}

function calcular(division: Division, total: number, q: Quien, personas: CuentaDeAmigos["personas"], entre: Set<string>, unidades: Record<string, number>, pedidos: Record<string, string>): Calculo {
  const vacio: Calculo = { montos: new Map(), error: null, texto: null, compartido: null };
  if (!(total > 0)) return vacio;
  try {
    if (division === "igual") {
      const dentro = personas.filter((p) => entre.has(p.persona));
      if (dentro.length === 0) return { ...vacio, error: "Elige a alguien que entre en este gasto." };
      const r = dividir("igual", total, dentro.map((p) => ({ persona: p.persona })));
      const base = Math.min(...r.map((y) => y.monto));
      const mas = r.filter((y) => y.monto > base);
      const centavos = mas.length;
      return {
        ...vacio,
        montos: new Map(r.map((y) => [y.persona, y.monto])),
        texto: mas.length === 0 ? `A cada quien le toca ${m(base)}.` : `A cada quien le toca ${m(base)}. ${centavos === 1 ? "Sobra un centavo y va" : `Sobran ${centavos} centavos y van`} para ${lista(mas.map((y) => q.nombre(y.persona)))}.`,
      };
    }
    if (division === "partes") {
      const dentro = personas.filter((p) => (unidades[p.persona] ?? 0) > 0);
      if (dentro.length === 0) return { ...vacio, error: "Alguien tiene que llevar al menos una parte." };
      const r = dividir("partes", total, dentro.map((p) => ({ persona: p.persona, unidades: unidades[p.persona]! })));
      const suma = dentro.reduce((a, p) => a + unidades[p.persona]!, 0);
      const parte = total / suma;
      return { ...vacio, montos: new Map(r.map((y) => [y.persona, y.monto])), texto: `Suma ${m(total)}, justo lo que costó. Cada parte es de ${Number.isInteger(parte) ? "" : "unos "}${m(Math.round(parte))}.` };
    }
    const pedido = personas.map((p) => ({ persona: p.persona, pedido: c(limpio(pedidos[p.persona] ?? "") || "0") }));
    const suma = pedido.reduce((a, p) => a + p.pedido, 0);
    if (suma > total) return { ...vacio, error: `Lo pedido suma ${m(suma)}, más de lo que costó (${m(total)}).` };
    const r = dividir("consumo", total, pedido);
    return { ...vacio, montos: new Map(r.map((y) => [y.persona, y.monto])), compartido: total - suma, texto: `Suma ${m(total)}, justo lo que costó.` };
  } catch (e) {
    return { ...vacio, error: (e as Error).message };
  }
}

function Interruptor({ id, titulo, texto, activo, alCambiar }: { id: string; titulo: string; texto: ReactNode; activo: boolean; alCambiar: (v: boolean) => void }) {
  return (
    <div className="am-interruptor-fila">
      <div className="crece">
        <b id={id}>{titulo}</b>
        <small id={`${id}-t`}>{texto}</small>
      </div>
      <button type="button" role="switch" aria-checked={activo} aria-labelledby={id} aria-describedby={`${id}-t`} className="am-interruptor" onClick={() => alCambiar(!activo)}>
        <i />
      </button>
    </div>
  );
}

function DialogoDeGasto({ x, q, gasto, propias, categorias, acc, alCerrar }: { x: CuentaDeAmigos; q: Quien; gasto: GastoDeCuenta | undefined; propias: CuentaPropia[]; categorias: CategoriaDelArea[]; acc: Acciones; alCerrar: () => void }) {
  const yo = x.personas.find((p) => p.tuyo)!;
  const [concepto, setConcepto] = useState(gasto?.concepto ?? "");
  const [monto, setMonto] = useState(gasto ? gasto.monto.replace(/\.00$/, "") : "");
  const [fecha, setFecha] = useState(gasto?.fecha ?? x.hoy);
  const [pago, setPago] = useState(gasto?.pago ?? yo.persona);
  const [anotar, setAnotar] = useState(gasto?.anotado ?? true);
  const [cuenta, setCuenta] = useState(() => [gasto?.cuenta_pago, recordada()].find((y) => y && propias.some((p) => p.cuenta === y)) ?? propias[0]?.cuenta ?? "");
  const [categoria, setCategoria] = useState(gasto?.categoria ?? "");
  const [division, setDivision] = useState<Division>(gasto?.division ?? "igual");
  const [entre, setEntre] = useState<Set<string>>(() => new Set(gasto && gasto.division === "igual" ? gasto.partes.map((p) => p.persona) : x.personas.map((p) => p.persona)));
  const [unidades, setUnidades] = useState<Record<string, number>>(() => Object.fromEntries(x.personas.map((p) => [p.persona, gasto?.division === "partes" ? (gasto.partes.find((y) => y.persona === p.persona)?.unidades ?? 0) : 1])));
  const [pedidos, setPedidos] = useState<Record<string, string>>(() => Object.fromEntries(x.personas.map((p) => [p.persona, gasto?.division === "consumo" ? (gasto.partes.find((y) => y.persona === p.persona)?.pedido ?? "").replace(/\.00$/, "").replace(/^0$/, "") : ""])));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [quitar, setQuitar] = useState(false);
  const total = c(limpio(monto));
  const calculo = useMemo(() => calcular(division, total, q, x.personas, entre, unidades, pedidos), [division, total, q, x.personas, entre, unidades, pedidos]);
  const yoPague = pago === yo.persona;
  const quienPago = q.nombre(pago);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (ocupado) return;
    setError(null);
    if (!concepto.trim()) return setError("Escribe qué fue: «Súper», «Gasolina».");
    if (!(total > 0)) return setError("Escribe cuánto costó en total, en pesos.");
    if (calculo.error) return setError(calculo.error);
    if (anotar && yoPague && !cuenta) return setError("Elige la cuenta de la que pagaste, o apaga «Anotarlo en mis movimientos».");
    const reparto =
      division === "igual"
        ? { entre: x.personas.filter((p) => entre.has(p.persona)).map((p) => p.persona) }
        : division === "partes"
          ? { partes: x.personas.filter((p) => (unidades[p.persona] ?? 0) > 0).map((p) => ({ persona: p.persona, partes: unidades[p.persona]! })) }
          : { pedidos: x.personas.map((p) => ({ persona: p.persona, monto: limpio(pedidos[p.persona] ?? "") || "0" })) };
    setOcupado(true);
    if (anotar && yoPague) recordar(cuenta);
    const base = { concepto: concepto.trim(), monto: limpio(monto), fecha, pago, division, anotar, ...(anotar && yoPague ? { cuenta } : {}), ...(categoria ? { categoria } : {}), ...reparto };
    const r = gasto
      ? await acc.hacer("finanzas.cambiar_gasto_de_amigos", { grupo: x.grupo, gasto: gasto.gasto, ...base }, "Gasto actualizado")
      : await acc.hacer("finanzas.anotar_gasto_de_amigos", { grupo: x.grupo, ...base }, "Gasto anotado");
    setOcupado(false);
    if (r) alCerrar();
  }
  const cambiarUnidades = (id: string, d: number) => setUnidades({ ...unidades, [id]: Math.max(0, Math.min(100, (unidades[id] ?? 0) + d)) });
  return (
    <>
      <Dialogo abierto={!quitar} onCerrar={alCerrar} titulo={gasto ? "Editar gasto" : "Añadir gasto"} clase="ficha-tanda ficha-gasto" area="finanzas">
        <form className="am-gasto" onSubmit={(e) => void guardar(e)} noValidate>
          <div className="am-izq">
            <Campo etiqueta="Qué fue" value={concepto} maxLength={60} placeholder="Súper" onChange={(e) => setConcepto(e.target.value)} />
            <div className="am-dos">
              <Campo etiqueta="Cuánto" inputMode="decimal" value={monto} placeholder="2000" onChange={(e) => setMonto(e.target.value)} />
              <Campo etiqueta="Cuándo" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </div>
            <fieldset className="am-grupo">
              <legend className="mini-titulo">Quién pagó</legend>
              <div className="am-pagador">
                {x.personas.map((p) => (
                  <button key={p.persona} type="button" aria-pressed={pago === p.persona} onClick={() => setPago(p.persona)}>
                    <Per nombre={p.nombre} color={q.color(p.persona)} tam={44} />
                    <span>{q.nombre(p.persona)}</span>
                  </button>
                ))}
              </div>
            </fieldset>
            {categorias.length > 0 && (
              <Selector etiqueta="Categoría de tu parte (opcional)" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
                <option value="">Sin categoría</option>
                {categorias.map((y) => (
                  <option key={y.categoria} value={y.categoria}>
                    {y.nombre}
                  </option>
                ))}
              </Selector>
            )}
            <Interruptor
              id="am-anotar"
              titulo="Anotarlo en mis movimientos"
              activo={anotar}
              alCambiar={setAnotar}
              texto={!anotar ? "No se mueve ninguna cuenta tuya. Solo queda en la cuenta del grupo." : yoPague ? "Sale lo que pagaste de la cuenta que elijas. Tu parte es gasto tuyo y lo demás son dinero que te deben." : `Tu parte cuenta como gasto tuyo y queda como deuda con ${quienPago}.`}
            />
            {anotar && yoPague && (
              <Selector etiqueta="Pagaste con" value={cuenta} onChange={(e) => setCuenta(e.target.value)} {...(propias.length === 0 ? { ayuda: "No tienes una cuenta en pesos. Apaga «Anotarlo en mis movimientos»." } : {})}>
                {propias.map((p) => (
                  <option key={p.cuenta} value={p.cuenta}>
                    {p.nombre}
                  </option>
                ))}
              </Selector>
            )}
          </div>
          <div className="am-der">
            <div className="am-segmentos" role="group" aria-label="Cómo se divide">
              {(["igual", "partes", "consumo"] as const).map((d) => (
                <button key={d} type="button" aria-pressed={division === d} onClick={() => setDivision(d)}>
                  {NOMBRE_DIVISION[d]}
                </button>
              ))}
            </div>
            <ul className="am-reparto" aria-label="Cómo se divide">
              {x.personas.map((p) => {
                const parte = calculo.montos.get(p.persona);
                const importe = (
                  <b className="num am-importe">
                    <Mascara texto={parte === undefined ? (total > 0 ? m(0) : "") : m(parte)} />
                  </b>
                );
                if (division === "igual") {
                  return (
                    <li key={p.persona}>
                      <label className="am-casilla">
                        <input type="checkbox" checked={entre.has(p.persona)} onChange={(e) => setEntre(new Set(e.target.checked ? [...entre, p.persona] : [...entre].filter((y) => y !== p.persona)))} />
                        <Per nombre={p.nombre} color={q.color(p.persona)} tam={40} />
                        <span className="crece">
                          <b>{q.nombre(p.persona)}</b>
                          <small>{entre.has(p.persona) ? "Entra" : "No entra"}</small>
                        </span>
                      </label>
                      {importe}
                    </li>
                  );
                }
                if (division === "partes") {
                  const u = unidades[p.persona] ?? 0;
                  return (
                    <li key={p.persona}>
                      <Per nombre={p.nombre} color={q.color(p.persona)} tam={40} />
                      <span className="crece">
                        <b>{q.nombre(p.persona)}</b>
                        <small>{u === 0 ? "No entra" : u === 1 ? "1 parte" : `${u} partes`}</small>
                      </span>
                      <span className="am-pasos">
                        <button type="button" className="boton" aria-label={`Una parte menos para ${q.nombre(p.persona)}`} disabled={u === 0} onClick={() => cambiarUnidades(p.persona, -1)}>
                          −
                        </button>
                        <output aria-hidden="true">{u}</output>
                        <button type="button" className="boton" aria-label={`Una parte más para ${q.nombre(p.persona)}`} disabled={u >= 100} onClick={() => cambiarUnidades(p.persona, 1)}>
                          +
                        </button>
                      </span>
                      {importe}
                    </li>
                  );
                }
                return (
                  <li key={p.persona}>
                    <Per nombre={p.nombre} color={q.color(p.persona)} tam={40} />
                    <span className="crece">
                      <b>{q.nombre(p.persona)}</b>
                      <small>{parte !== undefined ? <>más <span className="am-monto"><Mascara texto={m(parte - c(limpio(pedidos[p.persona] ?? "") || "0"))} /></span> de lo compartido</> : "Lo que pidió"}</small>
                    </span>
                    <input className="am-pedido" inputMode="decimal" aria-label={`Lo que pidió ${q.nombre(p.persona)}`} placeholder="0" value={pedidos[p.persona] ?? ""} onChange={(e) => setPedidos({ ...pedidos, [p.persona]: e.target.value })} />
                    {importe}
                  </li>
                );
              })}
            </ul>
            <div className={`am-suma${calculo.error ? " mal" : ""}`} role="status" aria-live="polite">
              {calculo.error ? (
                <span>{calculo.error}</span>
              ) : calculo.texto ? (
                <span>
                  <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                    <path d="M4 10.5 8.5 15 16 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <Mascara texto={taparImportes(calculo.texto)} />
                  {calculo.compartido !== null && (
                    <>
                      {" "}
                      Lo compartido y la propina: <Mascara texto={m(calculo.compartido)} />, en proporción a lo que pidió cada quien.
                    </>
                  )}
                </span>
              ) : (
                <span>{division === "consumo" ? "Escribe lo que pidió cada quien. Lo que sobre de la cuenta, la propina y lo compartido, se reparte en proporción a lo pedido." : "Escribe cuánto costó para ver lo que le toca a cada quien."}</span>
              )}
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </div>
          <div className="acciones am-acciones">
            {gasto && (
              <button type="button" className="boton am-quitar" onClick={() => setQuitar(true)}>
                Quitar gasto
              </button>
            )}
            <button type="button" className="boton" onClick={alCerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado}>
              Guardar gasto
            </button>
          </div>
        </form>
      </Dialogo>
      <Confirmar
        abierto={quitar}
        titulo="¿Quitar este gasto?"
        texto="Se quita de la cuenta y, si lo habías anotado, también sus movimientos. Puedes deshacerlo en el aviso que sale después."
        accion="Sí, quitar"
        onCerrar={() => setQuitar(false)}
        onConfirmar={async () => {
          const r = await acc.hacer("finanzas.quitar_gasto_de_amigos", { grupo: x.grupo, gasto: gasto!.gasto }, "Gasto quitado");
          if (r) alCerrar();
          else setQuitar(false);
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------- anotar un pago

function DialogoDePago({ x, q, de, a, monto, aviso, propias, acc, alCerrar }: { x: CuentaDeAmigos; q: Quien; de: string; a: string; monto: string; aviso: string | undefined; propias: CuentaPropia[]; acc: Acciones; alCerrar: () => void }) {
  const yoPago = q.persona(de)?.tuyo === true;
  const yoCobro = q.persona(a)?.tuyo === true;
  const conmigo = yoPago || yoCobro;
  const [cuanto, setCuanto] = useState(monto.replace(/\.00$/, ""));
  const [anotar, setAnotar] = useState(propias.length > 0);
  const [cuenta, setCuenta] = useState(() => [recordada()].find((y) => y && propias.some((p) => p.cuenta === y)) ?? propias[0]?.cuenta ?? "");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const cents = c(limpio(cuanto));
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (ocupado) return;
    if (!(cents > 0)) return setError("Escribe cuánto fue, en pesos.");
    setError(null);
    setOcupado(true);
    const mueve = conmigo && anotar;
    if (mueve && cuenta) recordar(cuenta);
    const extra = conmigo ? { anotar, ...(mueve && cuenta ? { cuenta } : {}) } : {};
    const texto = (r: { monto?: string; movido?: string }) => (mueve && r.movido !== undefined && r.monto !== undefined && c(r.movido) < c(r.monto) ? `Pago anotado. Solo ${m(c(r.movido))} movió tus cuentas: el resto queda marcado sin movimiento.` : "Pago anotado");
    const r = aviso
      ? await acc.hacer<{ lote: string; repetido: boolean; monto?: string; movido?: string }>("finanzas.confirmar_aviso_de_amigos", { grupo: x.grupo, aviso, ...extra }, texto)
      : await acc.hacer<{ lote: string; repetido: boolean; monto?: string; movido?: string }>("finanzas.anotar_pago_de_amigos", { grupo: x.grupo, de, a, monto: limpio(cuanto), ...extra }, texto);
    setOcupado(false);
    if (r) alCerrar();
  }
  const titulo = aviso ? "Confirmar pago" : yoCobro ? "Ya me pagó" : yoPago ? "Ya pagué" : "Anotar pago";
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={titulo} clase="ficha-tanda" area="finanzas">
      <form className="ficha-tanda" onSubmit={(e) => void guardar(e)} noValidate>
        <p style={{ margin: 0 }}>
          <Mascara texto={taparImportes(`${q.nombre(de)} le paga a ${q.nombre(a)}.`)} />
        </p>
        <Campo etiqueta="Cuánto" inputMode="decimal" value={cuanto} readOnly={Boolean(aviso)} onChange={(e) => setCuanto(e.target.value)} error={error} ayuda={aviso ? "Es lo que avisó. Si falta menos, se anota solo lo que falta." : undefined} />
        {conmigo && (
          <>
            <Interruptor id="am-pago-anotar" titulo="Anotarlo en mis movimientos" activo={anotar} alCambiar={setAnotar} texto={anotar ? (yoPago ? "Sale de la cuenta que elijas y va a la cuenta del grupo. No es gasto." : "Entra a la cuenta que elijas desde la cuenta del grupo. No es ingreso.") : "Solo se marca como pagado: ninguna cuenta tuya se mueve."} />
            {anotar && (
              <Selector etiqueta="Cuenta" value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
                {propias.map((p) => (
                  <option key={p.cuenta} value={p.cuenta}>
                    {p.nombre}
                  </option>
                ))}
              </Selector>
            )}
            {anotar && <p className="chica">Lo que se mueve en tus cuentas nunca pasa de lo que esta cuenta lleva anotado. Si el pago es mayor, el resto se marca sin movimiento.</p>}
          </>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {aviso ? "Confirmar" : "Anotar pago"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

// ---------------------------------------------------------------- editar la cuenta

function EditarCuenta({ x, acc, alCerrar, alQuitar, alCambiarFoto }: { x: CuentaDeAmigos; acc: Acciones; alCerrar: () => void; alQuitar: () => void; alCambiarFoto: () => void }) {
  const avisar = useAviso();
  const [nombre, setNombre] = useState(x.nombre);
  const [desde, setDesde] = useState(x.desde ?? "");
  const [hasta, setHasta] = useState(x.hasta ?? "");
  const [nota, setNota] = useState(x.nota ?? "");
  const [nombres, setNombres] = useState<Record<string, string>>(() => Object.fromEntries(x.personas.map((p) => [p.persona, p.nombre])));
  const [nuevos, setNuevos] = useState<string[]>([]);
  const [quitarUltimo, setQuitarUltimo] = useState(false);
  const [quitar, setQuitar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [fotoV, setFotoV] = useState(0);
  const { estado } = useFoto(x.grupo, fotoV);
  const entrada = useRef<HTMLInputElement>(null);
  const ultima = x.personas.reduce((a, p) => (p.numero > a.numero ? p : a));
  const libre = !ultima.tuyo && !x.gastos.some((g) => g.pago === ultima.persona || g.partes.some((y) => y.persona === ultima.persona)) && !x.pagos.some((p) => p.de === ultima.persona || p.a === ultima.persona);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (ocupado) return;
    setError(null);
    if (!nombre.trim()) return setError("La cuenta necesita un nombre.");
    if (desde && hasta && hasta < desde) return setError("No puede terminar antes de empezar.");
    const cambios = x.personas.filter((p) => nombres[p.persona]!.trim() && nombres[p.persona]!.trim() !== p.nombre).map((p) => ({ persona: p.persona, nombre: nombres[p.persona]!.trim() }));
    const agregar = nuevos.map((n) => n.trim()).filter(Boolean);
    setOcupado(true);
    const r = await acc.hacer(
      "finanzas.cambiar_cuenta_de_amigos",
      {
        grupo: x.grupo,
        ...(nombre.trim() !== x.nombre ? { nombre: nombre.trim() } : {}),
        desde: desde || null,
        hasta: hasta || null,
        nota: nota.trim() || null,
        ...(cambios.length ? { nombres: cambios } : {}),
        ...(quitarUltimo ? { quitar: ultima.persona } : {}),
        ...(agregar.length ? { agregar } : {}),
      },
      "Cuenta actualizada",
    );
    setOcupado(false);
    if (r) alCerrar();
  }
  async function ponerFoto(archivo: File | undefined) {
    if (!archivo) return;
    try {
      await subirTicket(x.grupo, await reducirFoto(archivo));
      avisar("Foto guardada");
      setFotoV((v) => v + 1);
      alCambiarFoto();
    } catch (e) {
      avisar(`No se guardó la foto: ${e instanceof Error ? e.message : "intenta de nuevo"}.`);
    } finally {
      if (entrada.current) entrada.current.value = "";
    }
  }
  async function quitarFoto() {
    try {
      const r = await fetch(`/api/ticket/${x.grupo}`, { method: "DELETE", credentials: "same-origin" });
      if (!r.ok && r.status !== 404) throw new Error();
      avisar("Foto quitada");
      setFotoV((v) => v + 1);
      alCambiarFoto();
    } catch {
      avisar("No se pudo quitar la foto.");
    }
  }
  return (
    <>
      <Dialogo abierto={!quitar} onCerrar={alCerrar} titulo="Editar cuenta" clase="ficha-tanda ficha-amigos" area="finanzas">
        <form className="ficha-tanda" onSubmit={(e) => void guardar(e)} noValidate>
          <Campo etiqueta="Cómo se llama" value={nombre} maxLength={40} onChange={(e) => setNombre(e.target.value)} />
          <div className="am-dos">
            <Campo etiqueta="Del" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
            <Campo etiqueta="Al" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
          </div>
          <Campo etiqueta="Nota (opcional)" value={nota} maxLength={500} ayuda="La ven quienes abran el enlace." onChange={(e) => setNota(e.target.value)} />
          <fieldset className="am-grupo">
            <legend className="mini-titulo">Las personas</legend>
            {x.personas.map((p) => (
              <Campo key={p.persona} etiqueta={p.tuyo ? "Tu nombre" : `Persona ${p.numero}`} value={nombres[p.persona] ?? ""} maxLength={30} onChange={(e) => setNombres({ ...nombres, [p.persona]: e.target.value })} />
            ))}
            {nuevos.map((n, k) => (
              <div className="am-fila-amigo" key={k}>
                <input type="text" aria-label={`Persona nueva ${k + 1}`} value={n} maxLength={30} autoComplete="off" placeholder="Nombre" onChange={(e) => setNuevos(nuevos.map((y, j) => (j === k ? e.target.value : y)))} />
                <button type="button" className="boton" aria-label={`Quitar a la persona nueva ${k + 1}`} onClick={() => setNuevos(nuevos.filter((_, j) => j !== k))}>
                  ×
                </button>
              </div>
            ))}
            <div className="acciones" style={{ justifyContent: "flex-start" }}>
              <button type="button" className="boton" disabled={x.personas.length + nuevos.length >= 20} onClick={() => setNuevos([...nuevos, ""])}>
                Añadir persona
              </button>
            </div>
            {libre && (
              <label className="opcion">
                <input type="checkbox" checked={quitarUltimo} onChange={(e) => setQuitarUltimo(e.target.checked)} />
                Quitar a {ultima.nombre}, que no entra en ningún gasto
              </label>
            )}
          </fieldset>
          <div className="am-foto-campo">
            <span className="mini-titulo">Foto</span>
            <div className="botones">
              <button type="button" className="boton" onClick={() => entrada.current?.click()}>
                {estado?.hay ? "Cambiar foto" : "Añadir foto"}
              </button>
              {estado?.hay && (
                <button type="button" className="boton" onClick={() => void quitarFoto()}>
                  Quitar foto
                </button>
              )}
            </div>
            <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void ponerFoto(e.currentTarget.files?.[0])} />
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setQuitar(true)}>
              Quitar cuenta
            </button>
            <button type="button" className="boton" onClick={alCerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado}>
              Guardar
            </button>
          </div>
        </form>
      </Dialogo>
      <Confirmar
        abierto={quitar}
        titulo="¿Quitar esta cuenta?"
        texto="Se quita con sus gastos y pagos, y si anotaste algo en tus movimientos, también eso. El enlace se apaga. Puedes deshacerlo en el aviso que sale después, pero el enlace no vuelve."
        accion="Sí, quitar"
        onCerrar={() => setQuitar(false)}
        onConfirmar={async () => {
          const r = await acc.hacer("finanzas.quitar_cuenta_de_amigos", { grupo: x.grupo }, "Cuenta quitada");
          if (r) {
            alCerrar();
            alQuitar();
          } else setQuitar(false);
        }}
      />
    </>
  );
}
