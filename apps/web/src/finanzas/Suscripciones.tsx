import { pesosToCents } from "@nodo/core";
import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { diaMes, hoyLocal, pesos } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA, estaOculto } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { MarcaDeFila } from "../ui/objetos/MarcaDeFila.tsx";
import { horasTexto } from "../deseados/HorasDeTrabajo.tsx";
import { CalendarioDeCargos } from "./CalendarioDeCargos.tsx";
import { Hoja, importe } from "./comun.tsx";
import { TONOS_DE_DEUDA } from "./DeudasEscalera.tsx";
import "./suscripciones.css";

interface Cargo {
  registro: string;
  version: number;
  nombre: string;
  monto: string | null;
  moneda: string;
  frecuencia: string;
  siguiente_fecha: string;
  termina: string | null;
  categoria: string | null;
  logo: string | null;
  es_suscripcion: boolean;
  al_anio: string;
  al_mes: string;
  cobros: number[];
  fechas: string[];
  en_12_meses: string;
  subio: { antes: string; ahora: string } | null;
}
interface Resumen {
  suscripciones: Cargo[];
  cuentas: { cuenta: string; nombre: string; clase: string; moneda: string }[];
}
interface ValorDeHora {
  valores: { moneda: string; por_hora: string }[];
}

const CADA: Record<string, string> = { semanal: "cada semana", quincenal: "cada quincena", mensual: "cada mes", anual: "cada año" };
const INICIALES = ["E", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const cents = (m: string | null) => (m === null ? 0 : (pesosToCents(m) ?? 0));
const tono = (i: number) => TONOS_DE_DEUDA[i % TONOS_DE_DEUDA.length]!;

/** El año por delante como doce columnas: cada cargo apila su recibo en el mes en que cae, con su color. */
export function AnioDeCargos({ cargos, hoy }: { cargos: Cargo[]; hoy: string }) {
  const oculto = useOculto();
  const mes0 = Number(hoy.slice(5, 7)) - 1;
  const total = (m: number) => cargos.reduce((a, c) => a + cents(c.monto) * (c.cobros[m] ?? 0), 0);
  const tope = Math.max(1, ...Array.from({ length: 12 }, (_, m) => total(m)));
  const alto = 110;
  return (
    <svg className="sus-dibujo" viewBox="0 0 360 140" aria-hidden="true" focusable="false">
      <line x1="4" x2="356" y1="116" y2="116" className="sus-base" />
      {Array.from({ length: 12 }, (_, m) => {
        const x = 8 + m * 29.5;
        let y = 116;
        const pila = cargos.flatMap((c, i) => (c.cobros[m] ? [{ i, v: cents(c.monto) * c.cobros[m]! }] : []));
        const suma = pila.reduce((a, p) => a + p.v, 0);
        return (
          <g key={m}>
            {oculto && suma > 0 ? (
              <rect x={x} y={116 - alto * 0.5} width="24" height={alto * 0.5} rx="4" className="sus-oculta" />
            ) : (
              pila.map((p) => {
                const h = Math.max(4, (p.v / tope) * alto);
                y -= h;
                return <rect key={p.i} x={x} y={y} width="24" height={h - 2} rx="4" style={{ fill: tono(p.i) }} />;
              })
            )}
            <text x={x + 12} y="132" textAnchor="middle" className={`sus-letra${m === 0 ? " hoy" : ""}`}>
              {INICIALES[(mes0 + m) % 12]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Lo que dibuja cuando aún no hay cargos: doce recibos vacíos y un botón para anotar el primero. */
function SinCargos({ puede, alNuevo }: { puede: boolean; alNuevo: () => void }) {
  return (
    <Hoja titulo="Tus suscripciones">
      <div className="sus-vacio">
        <svg className="sus-dibujo" viewBox="0 0 360 140" aria-hidden="true" focusable="false">
          <line x1="4" x2="356" y1="116" y2="116" className="sus-base" />
          {Array.from({ length: 12 }, (_, m) => (
            <rect key={m} x={8 + m * 29.5} y={116 - 34} width="24" height="32" rx="4" className="sus-oculta" />
          ))}
        </svg>
        <div>
          <p className="vacio-titulo">Todavía no hay cargos fijos.</p>
          <p className="gris">Anota Netflix, tu gimnasio o lo que se te cobre solo, y aquí verás cuánto se va al mes y al año.</p>
          {puede && (
            <button type="button" className="boton pri" onClick={alNuevo}>
              Anotar un cargo fijo
            </button>
          )}
        </div>
      </div>
    </Hoja>
  );
}

/** Los cargos fijos que ya existen, vistos como suscripciones: cuánto se va al mes y al año, cada una con su próximo cobro. */
export function Suscripciones({ area }: { area: Area }) {
  const lectura = useAccion<Resumen>("finanzas.resumen", { area: area.area, campos: ["suscripciones", "cuentas"] });
  const deseados = useAreas().areas.find((a) => a.modulo === "deseados")?.area;
  const hora = useAccion<ValorDeHora>(deseados ? "deseados.valor_de_la_hora" : null, { area: deseados });
  const { escribe } = useNivel(area.area);
  const [monto, setMonto] = useState<Cargo | null>(null);
  const [fin, setFin] = useState<Cargo | null>(null);
  const [nuevo, setNuevo] = useState(false);
  useOculto();
  const porHora = hora.datos?.valores.find((v) => v.moneda === "MXN")?.por_hora;
  return (
    <Cargable lectura={lectura} que="tus suscripciones">
      {(r) => {
        const enPesos = r.suscripciones.filter((c) => c.moneda === "MXN");
        const otras = r.suscripciones.filter((c) => c.moneda !== "MXN");
        // si todo parece de la casa, no hay con qué separar: se muestran todos juntos y sin prometer más
        const hayLogos = enPesos.some((c) => c.es_suscripcion);
        const suscritas = hayLogos ? enPesos.filter((c) => c.es_suscripcion) : enPesos;
        const de_la_casa = hayLogos ? enPesos.filter((c) => !c.es_suscripcion) : [];
        const anio = suscritas.reduce((a, c) => a + cents(c.al_anio), 0);
        const mes = Math.round(anio / 12);
        // lo que de verdad se cobrará: lo mismo que dibuja la gráfica, columna por columna
        const en12 = suscritas.reduce((a, c) => a + cents(c.en_12_meses), 0);
        const terminan = suscritas.filter((c) => c.termina && cents(c.en_12_meses) < cents(c.al_anio));
        const cara = [...suscritas].sort((a, b) => cents(b.en_12_meses) - cents(a.en_12_meses))[0];
        const proxima = [...suscritas].sort((a, b) => (a.siguiente_fecha < b.siguiente_fecha ? -1 : 1))[0];
        const horas = porHora && cents(porHora) > 0 ? mes / cents(porHora) : null;
        const cierre = (
          <>
            {nuevo && <NuevoCargo area={area} cuentas={r.cuentas} alCerrar={() => setNuevo(false)} alCrear={() => (setNuevo(false), lectura.recargar())} />}
            {monto && <CambiarMonto area={area} cargo={monto} alCerrar={() => setMonto(null)} alHecho={() => (setMonto(null), lectura.recargar())} />}
            {fin && <TerminarEn area={area} cargo={fin} alCerrar={() => setFin(null)} alHecho={() => (setFin(null), lectura.recargar())} />}
          </>
        );
        if (suscritas.length === 0 && otras.length === 0) return (<><SinCargos puede={escribe} alNuevo={() => setNuevo(true)} />{cierre}</>);
        return (
          <>
            <Hoja titulo="Calendario de cargos">
              <CalendarioDeCargos cargos={suscritas.map((c, i) => ({ ...c, tono: tono(i) }))} hoy={hoyLocal()} />
            </Hoja>
            <Hoja titulo={hayLogos ? "Tus suscripciones" : "Tus cargos fijos"} objeto="control">
              <div className="sus-arriba">
                <div>
                  <p className="gris sus-pregunta">Se te va al mes</p>
                  <p className="sus-cifra">
                    <Mascara texto={estaOculto() ? PALABRA : pesos(mes)} />
                  </p>
                  <p className="sus-dicho">
                    En los próximos 12 meses pagarás <b><Mascara texto={estaOculto() ? PALABRA : pesos(en12)} /></b>
                    {terminan.length > 0 && <>, menos que doce veces el mes porque {terminan.map((c) => c.nombre).join(" y ")} {terminan.length === 1 ? "termina" : "terminan"} antes</>}
                    {horas !== null && !estaOculto() && <>. Cada mes son unas {horasTexto(horas)} de tu trabajo</>}.
                  </p>
                  {cara && proxima && (
                    <p className="sus-dicho gris">
                      {suscritas.length > 1 && <>La que más cuesta es {cara.nombre}. </>}
                      La próxima en cobrarse es {proxima.nombre}, el {diaMes(proxima.siguiente_fecha)}.
                    </p>
                  )}
                </div>
                <div className="sus-grafica">
                  <AnioDeCargos cargos={suscritas} hoy={hoyLocal()} />
                  <ul className="sus-leyenda">
                    {suscritas.map((c, i) => (
                      <li key={c.registro}>
                        <i style={{ background: tono(i) }} aria-hidden="true" />
                        {c.nombre}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <details className="sus-pie">
                <summary>Cómo se calcula</summary>
                <p className="gris">
                  La cifra del mes es lo que cuesta cada cargo al año entre 12, redondeado al centavo: la semana cuenta 52 veces al año y la quincena, 24. El total se redondea una sola vez, así que puede diferir un centavo de la suma de los renglones. Lo de los próximos 12 meses es la suma de los cobros que de verdad caen en el calendario, también los atrasados, y respeta la fecha de fin. Es un estimado: el banco puede cobrar otro día.
                </p>
              </details>
            </Hoja>
            <Hoja titulo={hayLogos ? "Cada suscripción" : "Cada cargo"}>
              <ul className="sus-lista">
                {suscritas.map((c, i) => (
                  <Fila key={c.registro} c={c} i={i} puede={escribe} porHora={porHora} alMonto={() => setMonto(c)} alFin={() => setFin(c)} />
                ))}
              </ul>
              {escribe && (
                <button type="button" className="boton sus-nuevo" onClick={() => setNuevo(true)}>
                  Anotar otro cargo fijo
                </button>
              )}
            </Hoja>
            {de_la_casa.length > 0 && (
              <Hoja titulo="Cargos de la casa">
                <p className="gris">Por su nombre o su categoría parecen luz, renta o préstamos: no entran en la suma de arriba. Si alguno no lo es, cámbiale el nombre o la categoría.</p>
                <ul className="sus-lista">
                  {de_la_casa.map((c, i) => (
                    <Fila key={c.registro} c={c} i={suscritas.length + i} puede={escribe} porHora={undefined} alMonto={() => setMonto(c)} alFin={() => setFin(c)} />
                  ))}
                </ul>
              </Hoja>
            )}
            {otras.length > 0 && (
              <Hoja titulo="En otra moneda">
                <p className="gris">No se suman con los pesos.</p>
                <ul className="sus-lista">
                  {otras.map((c, i) => (
                    <Fila key={c.registro} c={c} i={i} puede={escribe} porHora={undefined} alMonto={() => setMonto(c)} alFin={() => setFin(c)} />
                  ))}
                </ul>
              </Hoja>
            )}
            {cierre}
          </>
        );
      }}
    </Cargable>
  );
}

function Fila({ c, i, puede, porHora, alMonto, alFin }: { c: Cargo; i: number; puede: boolean; porHora: string | undefined; alMonto: () => void; alFin: () => void }) {
  const horas = porHora && c.moneda === "MXN" && cents(porHora) > 0 && c.monto ? cents(c.monto) / cents(porHora) : null;
  const distinto = c.frecuencia !== "mensual" && c.monto !== null;
  return (
    <li className="sus-fila" style={{ "--tono": tono(i) } as React.CSSProperties}>
      <i className="sus-cuadro" aria-hidden="true" />
      <MarcaDeFila clave={c.logo} nombre={c.nombre} />
      <div className="sus-nombre">
        <b>{c.nombre}</b>
        <small className="gris">
          {CADA[c.frecuencia] ?? c.frecuencia} · próximo cobro {diaMes(c.siguiente_fecha)}
          {c.termina && ` · termina el ${diaMes(c.termina)}`}
          {horas !== null && !estaOculto() && ` · ${horasTexto(horas)} de trabajo cada vez`}
        </small>
        {c.subio && (
          <small className="sus-subio">
            Subió de {importe(c.subio.antes, c.moneda)} a {importe(c.subio.ahora, c.moneda)}
          </small>
        )}
      </div>
      <div className="sus-monto">
        <b>{importe(c.monto, c.moneda)}</b>
        {distinto && <small className="gris">{importe(c.al_mes, c.moneda)} al mes</small>}
      </div>
      {puede && (
        <div className="sus-botones">
          <button type="button" className="boton" onClick={alMonto}>
            Cambiar monto
          </button>
          <button type="button" className="boton" onClick={alFin}>
            {c.termina ? "Cambiar fin" : "Terminar en una fecha"}
          </button>
        </div>
      )}
    </li>
  );
}

function CambiarMonto({ area, cargo, alCerrar, alHecho }: { area: Area; cargo: Cargo; alCerrar: () => void; alHecho: () => void }) {
  const avisar = useAviso();
  const [valor, setValor] = useState(cargo.monto ?? "");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const coleccion = area.colecciones.find((c) => c.clave === "recurrentes")?.coleccion;
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!coleccion) return;
    setEnviando(true);
    setError(null);
    try {
      await accion("nucleo.cambiar_registro", { coleccion, registro: cargo.registro, version: cargo.version, campos: { monto: valor.trim() }, unidad: "pesos", motivo: "monto cambiado desde Suscripciones" });
      avisar(`«${cargo.nombre}» ahora cuesta ${importe(valor.trim(), cargo.moneda)}`);
      alHecho();
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={`Cambiar el monto de ${cargo.nombre}`}>
      <form className="formulario" onSubmit={guardar} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <Campo etiqueta="Lo que se cobra cada vez" inputMode="decimal" autoComplete="off" placeholder="0.00" value={valor} onChange={(e) => setValor(e.target.value)} />
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando || !valor.trim()}>
            {enviando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

function TerminarEn({ area, cargo, alCerrar, alHecho }: { area: Area; cargo: Cargo; alCerrar: () => void; alHecho: () => void }) {
  const avisar = useAviso();
  const [fecha, setFecha] = useState(cargo.termina ?? cargo.siguiente_fecha);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const coleccion = area.colecciones.find((c) => c.clave === "recurrentes")?.coleccion;
  async function guardar(quitar: boolean) {
    if (!coleccion) return;
    setEnviando(true);
    setError(null);
    try {
      await accion("nucleo.cambiar_registro", { coleccion, registro: cargo.registro, version: cargo.version, campos: { termina: quitar ? null : fecha }, unidad: "pesos", motivo: quitar ? "fin quitado desde Suscripciones" : "fin puesto desde Suscripciones" });
      avisar(quitar ? `«${cargo.nombre}» ya no tiene fecha de fin` : `«${cargo.nombre}» termina el ${diaMes(fecha)}`);
      alHecho();
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={`Cuándo termina ${cargo.nombre}`}>
      <form className="formulario" onSubmit={(ev) => (ev.preventDefault(), void guardar(false))} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <Campo etiqueta="Último día en que puede cobrarse" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} ayuda="Después de esa fecha no cuenta ni avisa; el cargo se queda guardado." />
        <div className="acciones">
          {cargo.termina && (
            <button type="button" className="boton" disabled={enviando} onClick={() => void guardar(true)}>
              Quitar la fecha
            </button>
          )}
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando || !fecha}>
            {enviando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

function NuevoCargo({ area, cuentas, alCerrar, alCrear }: { area: Area; cuentas: Resumen["cuentas"]; alCerrar: () => void; alCrear: () => void }) {
  const avisar = useAviso();
  const [nombre, setNombre] = useState("");
  const [monto, setMonto] = useState("");
  const [frecuencia, setFrecuencia] = useState("mensual");
  const [siguiente, setSiguiente] = useState(hoyLocal());
  const [cuenta, setCuenta] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const donde = cuentas.filter((c) => c.moneda === "MXN");
  const elegida = cuenta || donde[0]?.cuenta || "";
  const coleccion = area.colecciones.find((c) => c.clave === "recurrentes")?.coleccion;
  async function crear(ev: FormEvent) {
    ev.preventDefault();
    if (!coleccion) return;
    setEnviando(true);
    setError(null);
    try {
      await accion("nucleo.crear_registro", { coleccion, unidad: "pesos", datos: { nombre: nombre.trim(), monto: monto.trim(), moneda: "MXN", frecuencia, siguiente_fecha: siguiente, cuenta: elegida, estado: "activo" }, motivo: "cargo fijo anotado desde Suscripciones" });
      avisar(`Anotado: ${nombre.trim()}`);
      alCrear();
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Nuevo cargo fijo">
      <form className="formulario" onSubmit={crear} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
        <Campo etiqueta="Lo que se cobra cada vez" inputMode="decimal" placeholder="0.00" value={monto} onChange={(e) => setMonto(e.target.value)} />
        <Selector etiqueta="Cada cuándo" value={frecuencia} onChange={(e) => setFrecuencia(e.target.value)}>
          <option value="semanal">Cada semana</option>
          <option value="quincenal">Cada quincena (el 15 y el último día)</option>
          <option value="mensual">Cada mes</option>
          <option value="anual">Cada año</option>
        </Selector>
        <Campo etiqueta="Próximo cobro" type="date" value={siguiente} onChange={(e) => setSiguiente(e.target.value)} />
        <Selector etiqueta="Se cobra en" value={elegida} onChange={(e) => setCuenta(e.target.value)}>
          {donde.map((c) => (
            <option key={c.cuenta} value={c.cuenta}>
              {c.nombre}
            </option>
          ))}
        </Selector>
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando || !nombre.trim() || !monto.trim() || !elegida}>
            {enviando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
