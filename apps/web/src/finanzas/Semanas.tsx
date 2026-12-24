import { fechaEnLetras } from "@nodo/finanzas/semanas";
import { type FormEvent, type ReactNode, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { mesDe, numero } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import type { Area } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { SinActualizar } from "./comun.tsx";
import "./semanas.css";

// Semanas cotizadas del IMSS, a mano: lo que la persona anota y lo que dice su constancia. Siempre estimado.

type Regimen = "ley73" | "ley97";
interface Periodo { id: string; nombre: string; desde: string; hasta: string | null; abierto: boolean; version: number; semanas: number; dias_encimados: number; indice: number }
interface Laguna { desde: string; hasta: string; dias: number; semanas: number; antes: string | null; despues: string | null; sigue: boolean; pasa_de_tres_anios: boolean }
interface Regla { regla: string; regimen: Regimen; desde_ejercicio: number; hasta_ejercicio: number | null; semanas: number; fundamento: string | null; fuente: string | null; comprobada: string | null }
interface Lectura {
  hoy: string;
  area_al_dia: boolean;
  vacio: boolean;
  periodos: Periodo[];
  nodo: { semanas: number };
  constancia: { total: number; fecha: string; descontadas: number; reintegradas: number } | null;
  llevas: number | null;
  descontadas_netas: number;
  comparacion: { constancia: number; equivalente: number; descontadas_netas: number; nodo: number; diferencia: number; cuadra: boolean; sentido: "igual" | "nodo_suma_mas" | "constancia_suma_mas" } | null;
  mensaje_para_el_imss: string | null;
  regimen: Regimen | null;
  nacimiento: number | null;
  edad: number | null;
  ejercicio_de_referencia: number;
  anio_de_los_60: number | null;
  requeridas: { semanas: number; ejercicio: number } | null;
  falta: string[];
  faltan: number | null;
  sobran: number | null;
  completas: boolean;
  cuando: { anio: number; fecha: string; requeridas: number } | { falta_regla: number } | null;
  siguiente_anio: { ejercicio: number; semanas: number | null; las_cumples: boolean | null } | null;
  por_ejercicio: { ejercicio: number; semanas: number | null; actual: boolean }[];
  lagunas: Laguna[];
  tejido: { anio: number; semanas: number; casillas: string }[];
  avisos: string[];
  reglas: Regla[];
}

const LEY = { ley73: "Ley 73", ley97: "Ley 97" } as const;
const IMSS = "https://www.imss.gob.mx";
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const mesCorto = (f: string) => `${MESES[Number(f.slice(5, 7)) - 1]!.slice(0, 3)} ${f.slice(0, 4)}`;
const duracion = (semanas: number) => (semanas >= 104 ? `${Math.floor(semanas / 52)} años` : semanas >= 48 ? "casi un año" : semanas >= 8 ? `${Math.round(semanas / 4.33)} meses` : `${semanas} semanas`);

/** Un dato personal: con «ocultar datos» se ve como puntos. */
function Dato({ children }: { children: string | number }) {
  const oculto = useOculto();
  return <Mascara texto={oculto ? PALABRA : String(children)} />;
}

export function Semanas({ area }: { area: Area }) {
  const lectura = useAccion<Lectura>("finanzas.semanas_cotizadas", { area: area.area });
  const escribe = area.nivel !== "leer";
  const [que, setQue] = useState<"constancia" | "periodo" | "reglas" | null>(null);
  const [editando, setEditando] = useState<Periodo | null>(null);
  const hecho = () => (setQue(null), setEditando(null), lectura.recargar());
  return (
    <div className="sem">
      <Atras a={`/a/${area.area}/finanzas/inversiones`} nombre="Inversiones" />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Semanas cotizadas</h1>
        {escribe && lectura.datos?.area_al_dia && (
          <button type="button" className="boton pri" onClick={() => setQue("constancia")}>
            Actualizar mi constancia
          </button>
        )}
      </div>
      <Cargable lectura={lectura} que="tus semanas">
        {(l) =>
          !l.area_al_dia ? (
            <SinActualizar area={area} alActualizar={lectura.recargar} />
          ) : (
            <>
              <p className="sem-nota">
                <span>
                  <b>Es un estimado</b> con lo que anotaste a mano{l.constancia ? <> y tu constancia del <Dato>{fechaEnLetras(l.constancia.fecha)}</Dato></> : null}. No es asesoría. Lo oficial lo dice el IMSS.
                </span>
                <button type="button" onClick={() => setQue("reglas")}>
                  Ver reglas y fuentes
                </button>
              </p>
              {l.vacio ? <Vacio l={l} area={area} escribe={escribe} alHecho={hecho} alAnotar={() => setQue("periodo")} /> : <Con l={l} escribe={escribe} alAnotar={() => setQue("periodo")} alEditar={setEditando} alHecho={hecho} area={area} alConstancia={() => setQue("constancia")} />}
              <p className="pie-pagina">Las semanas y la decisión sobre tu pensión las determina el IMSS. Nodo no pide ni guarda tu CURP ni tu número de seguro social.</p>
              {que === "constancia" && <FichaDeConstancia area={area} l={l} alCerrar={() => setQue(null)} alHecho={hecho} />}
              {(que === "periodo" || editando) && <FichaDePeriodo area={area} periodo={editando} alCerrar={() => (setQue(null), setEditando(null))} alHecho={hecho} />}
              {que === "reglas" && <FichaDeReglas area={area} l={l} escribe={escribe} alCerrar={() => setQue(null)} alHecho={hecho} />}
            </>
          )
        }
      </Cargable>
    </div>
  );
}

// ------------------------------------------------------------------ sin nada

function Vacio({ l, area, escribe, alHecho, alAnotar }: { l: Lectura; area: Area; escribe: boolean; alHecho: () => void; alAnotar: () => void }) {
  return (
    <>
      <section className="sem-vacio" aria-label="Todavía no anotas tus semanas">
        <figure aria-hidden="true">
          <DibujoDeConstancia />
        </figure>
        <div>
          <h2>¿Cuántas semanas llevas?</h2>
          <p className="gris">Lo dice tu constancia de semanas cotizadas del IMSS. La pides tú en línea, con tu CURP, tu número de seguro social y tu correo, y te llega en PDF. Nodo no la lee: tú copias el número de arriba.</p>
          <div className="sem-botones">
            <a className="boton pri" href={IMSS} target="_blank" rel="noopener noreferrer">
              Pedir mi constancia en el IMSS
            </a>
            {escribe && (
              <button type="button" className="boton" onClick={alAnotar}>
                Anotar mis empleos
              </button>
            )}
          </div>
          <p className="gris">Nodo no guarda tu CURP ni tu número de seguro social.</p>
        </div>
      </section>
      <div className="doce">
        {escribe ? (
          <section className="hoja" style={{ "--n": 12 } as never} aria-label="Escríbelo a mano">
            <h2>O escríbelo a mano</h2>
            <FormularioDeConstancia area={area} l={l} alHecho={alHecho} />
          </section>
        ) : (
          <section className="hoja" style={{ "--n": 12 } as never}>
            <h2>Todavía no hay nada anotado</h2>
            <p className="gris">Quien administra el área puede anotar las semanas.</p>
          </section>
        )}
        <section className="hoja sem-sirve" style={{ "--n": 12 } as never} aria-label="Para qué sirve">
          <h2>Para qué sirve</h2>
          <ul className="sem-renglones">
            <li><b>Saber cuántas te faltan</b><small>Y para cuándo las juntarías</small></li>
            <li><b>Encontrar huecos a tiempo</b><small>Un patrón que no te registró se aclara mejor pronto</small></li>
            <li><b>Ver lo que cuenta cada año</b><small>Las semanas que te piden dependen del año en que cumples 60</small></li>
          </ul>
        </section>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ con datos

function Con({ l, area, escribe, alAnotar, alEditar, alHecho, alConstancia }: { l: Lectura; area: Area; escribe: boolean; alAnotar: () => void; alEditar: (p: Periodo) => void; alHecho: () => void; alConstancia: () => void }) {
  const sinCotizar = l.lagunas.reduce((x, g) => x + g.semanas, 0);
  const cuenta = l.comparacion && !l.comparacion.cuadra;
  return (
    <>
      <section className="hoja sem-llevas" aria-label="Lo que llevas">
        <Principal l={l} sinCotizar={sinCotizar} />
        {l.completas ? <LoQueSigue l={l} /> : <Tejido l={l} />}
      </section>
      {l.completas && (
        <section className="hoja" aria-label="Tus semanas">
          <Tejido l={l} />
        </section>
      )}
      {cuenta && <NoCuadra l={l} />}
      <div className="doce">
        <Periodos l={l} escribe={escribe} alAnotar={alAnotar} alEditar={alEditar} />
        <Lagunas l={l} />
      </div>
      <div className="doce">
        <Piden l={l} />
        <Regimen l={l} area={area} escribe={escribe} alHecho={alHecho} alConstancia={alConstancia} />
      </div>
      <QueHacer />
      {l.avisos.length > 0 && (
        <ul className="sem-renglones sem-aviso" aria-label="Avisos">
          {l.avisos.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function Principal({ l, sinCotizar }: { l: Lectura; sinCotizar: number }) {
  const meta = l.requeridas?.semanas ?? null;
  const pct = meta && l.llevas !== null ? Math.min(100, Math.round((l.llevas / meta) * 100)) : 0;
  return (
    <div>
      <p className="gris" style={{ margin: 0 }}>Llevas</p>
      <p className="sem-cifra">
        <Dato>{l.llevas === null ? "—" : numero(l.llevas)}</Dato>
        {meta !== null && <small>de {numero(meta)} semanas</small>}
        {meta === null && <small>semanas</small>}
      </p>
      {meta !== null && l.llevas !== null && (
        <div className="sem-barra" role="progressbar" aria-label="Semanas que llevas contra las que piden" aria-valuemin={0} aria-valuemax={meta} aria-valuenow={Math.min(l.llevas, meta)} aria-valuetext={`${l.llevas} de ${meta} semanas`}>
          <i style={{ width: `${pct}%` }} />
        </div>
      )}
      <Dicho l={l} />
      {l.descontadas_netas > 0 && (
        <p className="gris" style={{ margin: "0 0 10px" }}>
          <Dato>{l.descontadas_netas}</Dato> descontadas por retiro de desempleo, ya restadas.
        </p>
      )}
      <ul className="sem-leyenda" aria-label="Semanas por patrón">
        {l.periodos.map((p) => (
          <li key={p.id}>
            <span className={`sem-punto sem-c${p.indice % 6}`} aria-hidden="true" />
            <span className="nombre"><Dato>{p.nombre}</Dato></span>
            <b><Dato>{p.semanas}</Dato></b>
          </li>
        ))}
        {sinCotizar > 0 && (
          <li>
            <span className="sem-punto vacio" aria-hidden="true" />
            <span className="nombre">Lagunas, sin cotizar</span>
            <b><Dato>{sinCotizar}</Dato></b>
          </li>
        )}
      </ul>
    </div>
  );
}

/** Lo que dice la cifra: lo que falta, cuándo se junta, o qué hace falta saber. */
function Dicho({ l }: { l: Lectura }) {
  if (l.completas) {
    return (
      <p className="sem-titulo-grande">
        Ya tienes las semanas para pensionarte en {l.requeridas!.ejercicio}
      </p>
    );
  }
  if (l.faltan !== null) {
    const c = l.cuando;
    return (
      <p className="sem-dicho">
        Te faltan <b><Dato>{numero(l.faltan)}</Dato></b>.{" "}
        {c && "anio" in c ? (
          <>Si sigues cotizando sin parar, las juntas en <b><Dato>{mesDe(c.fecha)}</Dato></b>.</>
        ) : c ? (
          <>No se puede decir cuándo: falta la regla de {c.falta_regla}.</>
        ) : null}
      </p>
    );
  }
  return (
    <p className="sem-dicho">
      Para saber cuántas te faltan, falta: {l.falta.join("; ")}.
    </p>
  );
}

function LoQueSigue({ l }: { l: Lectura }) {
  const edadOk = l.edad !== null && l.edad >= 60;
  const sig = l.siguiente_anio;
  return (
    <div>
      <p className="gris" style={{ margin: "0 0 10px" }}>Lo que sigue</p>
      <ul className="sem-sigue">
        <li>
          <span>
            <b>Semanas</b>
            <small><Dato>{`${l.llevas}`}</Dato>, y se piden {l.requeridas!.semanas}{l.sobran ? <> · te sobran <Dato>{l.sobran}</Dato></> : null}</small>
          </span>
          <span className="marca" aria-label="Listo"><Palomita /></span>
        </li>
        <li className={edadOk ? undefined : "falta"}>
          <span>
            <b>Edad</b>
            <small>
              {l.edad === null ? "Falta tu año de nacimiento" : edadOk ? <>En {new Date().getFullYear()} cumples <Dato>{l.edad}</Dato> años. </> : <>Cumples 60 en {l.anio_de_los_60}. </>}
              {l.edad !== null && "Cesantía desde los 60, vejez desde los 65."}
            </small>
          </span>
          <span className="marca" aria-label={edadOk ? "Listo" : "Falta"}>{edadOk ? <Palomita /> : null}</span>
        </li>
      </ul>
      {sig && (
        <p className="sem-dicho" style={{ marginTop: 14 }}>
          {sig.semanas === null ? `Para ${sig.ejercicio} todavía no hay una regla anotada.` : <>Si lo dejas para {sig.ejercicio} te pedirán {numero(sig.semanas)}{sig.las_cumples ? ": también las cumples." : sig.las_cumples === false ? ": ya no te alcanzarían." : "."}</>}
        </p>
      )}
      <p className="gris" style={{ margin: "10px 0 0" }}>Pensionarte es una decisión para siempre. Pide al IMSS y a tu Afore tus números por escrito antes de elegir.</p>
    </div>
  );
}

const Palomita = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Un renglón por año de 52 casillas: una por semana. Un solo trazo por patrón, para que 30 años (1,500 casillas) pesen poco. */
function Tejido({ l }: { l: Lectura }) {
  const letras = "0123456789abcdefghijklmnopqrstuvwxyz";
  const oculto = useOculto();
  const total = l.tejido.reduce((x, t) => x + t.semanas, 0);
  return (
    <div className="sem-tejido">
      <p className="sem-tejido-cab">
        <span>Un cuadrito, una semana</span>
        <span>de enero a diciembre</span>
      </p>
      <p className="sem-solo">{oculto ? "Datos ocultos." : `${l.tejido.length} años, ${total} semanas cotizadas anotadas. Cada año se lee abajo.`}</p>
      <ol className="sem-anios" aria-label="Semanas por año">
        {l.tejido.map((t) => {
          const por = new Map<string, string>();
          for (let i = 0; i < t.casillas.length; i++) {
            const c = t.casillas[i]!;
            const clave = c === "." ? "hueco" : c === "_" ? "falta" : `sem-c${letras.indexOf(c) % 6}`;
            por.set(clave, `${por.get(clave) ?? ""}M${i * 10} 0h8v10h-8z`);
          }
          return (
            <li key={t.anio}>
              <span className="sem-solo">{oculto ? `${t.anio}: oculto` : `${t.anio}: ${t.semanas} semanas`}</span>
              <span aria-hidden="true">{t.anio}</span>
              <svg viewBox="0 0 520 10" preserveAspectRatio="none" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
                {[...por].map(([clave, d]) => (
                  <path key={clave} d={d} className={clave} />
                ))}
              </svg>
              <span aria-hidden="true"><Dato>{t.semanas}</Dato></span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ lo demás

function Periodos({ l, escribe, alAnotar, alEditar }: { l: Lectura; escribe: boolean; alAnotar: () => void; alEditar: (p: Periodo) => void }) {
  return (
    <section className="hoja" style={{ "--n": 6 } as never} aria-label="Tus periodos">
      <div className="hoja-cab">
        <h2>Tus periodos</h2>
        <span>{l.periodos.length === 0 ? "ninguno" : `${l.periodos.length} anotados`}</span>
      </div>
      {l.periodos.length === 0 ? (
        <p className="gris">Anota dónde cotizaste (patrón o un nombre corto, desde y hasta cuándo) para ver tus semanas año por año y comparar con tu constancia.</p>
      ) : (
        <ul className="sem-renglones">
          {l.periodos.map((p) => (
            <li key={p.id}>
              <b><Dato>{p.nombre}</Dato></b>
              <small><Dato>{`${mesCorto(p.desde)} a ${p.hasta ? mesCorto(p.hasta) : "hoy"}`}</Dato>{p.dias_encimados > 0 ? " · se encima con otro" : ""}</small>
              <span className="der">
                <Dato>{`${p.semanas} semanas`}</Dato>
                {escribe && (
                  <button type="button" className="boton" onClick={() => alEditar(p)} aria-label={`Editar ${p.nombre}`}>
                    Editar
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {escribe && (
        <div className="sem-botones" style={{ marginTop: 12 }}>
          <button type="button" className="boton pri" onClick={alAnotar}>
            Anotar un periodo
          </button>
        </div>
      )}
    </section>
  );
}

function Lagunas({ l }: { l: Lectura }) {
  const largas = l.lagunas.filter((g) => g.pasa_de_tres_anios);
  return (
    <section className="hoja" style={{ "--n": 6 } as never} aria-label="Tus lagunas">
      <div className="hoja-cab">
        <h2>Tus lagunas</h2>
        <span>{l.periodos.length === 0 ? "" : largas.length ? "una pasó de tres años" : "no te quitaron semanas"}</span>
      </div>
      {l.periodos.length === 0 ? (
        <p className="gris">Sin periodos anotados no hay lagunas que ver.</p>
      ) : l.lagunas.length === 0 ? (
        <p>No hay huecos de una semana o más entre tus periodos.</p>
      ) : (
        <>
          <p>
            {largas.length
              ? "Una laguna de más de tres años puede costarte semanas anteriores. Pregunta al IMSS cuáles te reconocen."
              : "Ninguna pasó de tres años, así que al volver a cotizar te respetaron todas las anteriores."}
          </p>
          <ul className="sem-renglones">
            {l.lagunas.map((g) => (
              <li key={g.desde} className={g.pasa_de_tres_anios ? "sem-alto" : undefined}>
                <b><Dato>{g.sigue ? `Sin cotizar desde ${mesCorto(g.desde)}` : `De ${mesCorto(g.desde)} a ${mesCorto(g.hasta)}`}</Dato></b>
                <small><Dato>{g.sigue ? "Hasta hoy" : g.antes && g.despues ? `Entre ${g.antes} y ${g.despues}` : ""}</Dato></small>
                <span className="der">
                  <Dato>{`${g.semanas} semanas`}</Dato>
                  <small>{duracion(g.semanas)}{g.pasa_de_tres_anios ? " · pasa de tres años" : ""}</small>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function NoCuadra({ l }: { l: Lectura }) {
  const avisar = useAviso();
  const c = l.comparacion!;
  const d = Math.abs(c.diferencia);
  async function copiar() {
    try {
      await navigator.clipboard.writeText(l.mensaje_para_el_imss!);
      avisar("Mensaje copiado");
    } catch {
      avisar("No se pudo copiar: selecciona el texto y cópialo a mano.");
    }
  }
  return (
    <section className="hoja" aria-label="No cuadra con tu constancia">
      <div className="hoja-cab">
        <h2>No cuadra con tu constancia</h2>
        <span>{c.sentido === "nodo_suma_mas" ? "podrían faltarte semanas" : "tu constancia trae más"}</span>
      </div>
      <p>
        Tu constancia del <Dato>{fechaEnLetras(l.constancia!.fecha)}</Dato> dice <b><Dato>{c.constancia}</Dato></b> semanas{c.descontadas_netas > 0 ? <> (con las <Dato>{c.descontadas_netas}</Dato> descontadas por desempleo equivale a <b><Dato>{c.equivalente}</Dato></b>)</> : null} y tus periodos suman <b><Dato>{c.nodo}</Dato></b> a esa fecha:{" "}
        {c.sentido === "nodo_suma_mas" ? <>podrían faltarte <b><Dato>{d}</Dato></b>.</> : <>la constancia trae <b><Dato>{d}</Dato></b> más de las que anotaste.</>}
      </p>
      {c.sentido === "nodo_suma_mas" ? (
        <>
          <ol className="sem-pasos">
            <li><b>Juntar pruebas</b><span>Recibos de nómina, contrato o estados de cuenta de esas fechas.</span></li>
            <li><b>Pedir la aclaración</b><span>En línea o en tu subdelegación del IMSS. Pregunta cuánto tarda la respuesta.</span></li>
            <li><b>Esperar la respuesta</b><span>Anota aquí lo que te reconozcan con «Actualizar mi constancia».</span></li>
          </ol>
          <label className="campo">
            <span>Mensaje para copiar (agrégale tu nombre y tus datos del IMSS al enviarlo; Nodo no los guarda)</span>
            <textarea className="sem-mensaje" readOnly value={l.mensaje_para_el_imss ?? ""} />
          </label>
          <div className="sem-botones" style={{ marginTop: 10 }}>
            <button type="button" className="boton pri" onClick={copiar}>
              Copiar mensaje
            </button>
          </div>
          <p className="gris">Mientras el IMSS no las reconozca, aquí siguen contando las de tu constancia.</p>
        </>
      ) : (
        <p className="gris">Anota los periodos que faltan para que Nodo los vea. Mientras tanto cuentan las de tu constancia.</p>
      )}
    </section>
  );
}

function Piden({ l }: { l: Lectura }) {
  const con = l.por_ejercicio.flatMap((e) => (e.semanas === null ? [] : [e.semanas]));
  const maximo = Math.max(1, ...con);
  const minimo = Math.min(maximo, ...con);
  // las barras arrancan de un piso para que se noten las diferencias; el número de cada una dice la cifra
  const alto = (v: number) => (maximo === minimo ? 100 : Math.round(35 + (65 * (v - minimo)) / (maximo - minimo)));
  const leyes = l.regimen ? LEY[l.regimen] : null;
  return (
    <section className="hoja" style={{ "--n": 7 } as never} aria-label="Cuántas te piden">
      <div className="hoja-cab">
        <h2>Cuántas te piden</h2>
        <span>{leyes ?? "elige tu régimen"}</span>
      </div>
      <p>
        {l.regimen === null
          ? "Elige tu régimen para ver cuántas semanas te piden."
          : l.requeridas
            ? <>{l.anio_de_los_60 !== null && l.anio_de_los_60 > Number(l.hoy.slice(0, 4)) ? <>Cumples 60 en {l.anio_de_los_60}: ese año piden <b>{numero(l.requeridas.semanas)}</b>.</> : <>Este año piden <b>{numero(l.requeridas.semanas)}</b>.</>}</>
            : <>Sin regla todavía para {l.ejercicio_de_referencia}: nadie la ha anotado y Nodo no usa la de otro año.</>}
      </p>
      <p className="gris" style={{ margin: "0 0 4px" }}>Lo que piden cambia cada año y se mide con el año en que cumples 60, no solo con el de hoy.{l.nacimiento === null ? " Anota tu año de nacimiento en «Actualizar mi constancia»." : ""}</p>
      {l.por_ejercicio.length > 0 && (
        <ul className="sem-piden" aria-label="Semanas que piden por año">
          {l.por_ejercicio.map((e) => (
            <li key={e.ejercicio} className={e.actual ? "ahora" : undefined}>
              <span className="sem-solo">{e.semanas === null ? `${e.ejercicio}: sin regla todavía` : `${e.ejercicio}: ${e.semanas} semanas${e.actual ? ", el año con el que se mide" : ""}`}</span>
              <span aria-hidden="true">{e.semanas === null ? "—" : numero(e.semanas)}</span>
              <span className={`barra${e.semanas === null ? " sin" : ""}`} aria-hidden="true" style={e.semanas === null ? undefined : { height: `${alto(e.semanas)}%` }} />
              <span className="anio" aria-hidden="true">{String(e.ejercicio).slice(2)}</span>
            </li>
          ))}
        </ul>
      )}
      {l.por_ejercicio.some((e) => e.semanas === null) && <p className="gris" style={{ margin: 0 }}>Los años con raya no tienen regla anotada. Se agregan en «Ver reglas y fuentes».</p>}
    </section>
  );
}

function Regimen({ l, area, escribe, alHecho, alConstancia }: { l: Lectura; area: Area; escribe: boolean; alHecho: () => void; alConstancia: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function poner(regimen: Regimen) {
    setOcupado(true);
    try {
      await accion("finanzas.capturar_constancia_de_semanas", { area: area.area, regimen, motivo: "régimen elegido en Semanas cotizadas" });
      avisar(`Tu régimen es la ${LEY[regimen]}`);
      alHecho();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
    setOcupado(false);
  }
  return (
    <section className="hoja" style={{ "--n": 5 } as never} aria-label="Tu régimen">
      <h2>Tu régimen</h2>
      <p className="sem-titulo-grande" style={{ marginTop: 6 }}>{l.regimen ? LEY[l.regimen] : "Sin elegir"}</p>
      <p>Quien cotizó antes del 1 de julio de 1997 puede elegir la Ley 73; quien empezó después es de la Ley 97. Si no estás segura o seguro, tu constancia o el IMSS te lo dicen.</p>
      <p className="gris">Cumplir las semanas da derecho a pensión. Cuánto sería depende de tu Afore, tu edad y tu sueldo; Nodo no lo calcula.</p>
      {escribe && (
        <div className="sem-botones">
          {l.regimen !== "ley73" && (
            <button type="button" className="boton" disabled={ocupado} onClick={() => poner("ley73")}>
              Coticé antes de 1997
            </button>
          )}
          {l.regimen !== "ley97" && (
            <button type="button" className="boton" disabled={ocupado} onClick={() => poner("ley97")}>
              Empecé a cotizar después
            </button>
          )}
          <button type="button" className="boton" onClick={alConstancia}>
            {l.nacimiento === null ? "Anotar mi año de nacimiento" : "Cambiar mis datos"}
          </button>
        </div>
      )}
    </section>
  );
}

function QueHacer() {
  return (
    <section className="hoja" aria-label="Qué hacer con una laguna">
      <h2>Qué hacer con una laguna</h2>
      <ul className="sem-renglones">
        <li>
          <b>Trabajabas y no aparece</b>
          <small>Pide una aclaración al IMSS con tus pruebas: recibos, contrato o estados de cuenta.</small>
          <span className="der">Se puede aclarar</span>
        </li>
        <li>
          <b>Sacaste dinero por desempleo</b>
          <small>El retiro descuenta semanas. Al devolverlo a tu Afore regresan en proporción.</small>
          <span className="der">Se recupera</span>
        </li>
        <li>
          <b>No cotizabas</b>
          <small>No se compra lo pasado. Puedes cotizar por tu cuenta de hoy en adelante.</small>
          <span className="der">No se rellena</span>
        </li>
      </ul>
      <p className="gris" style={{ margin: "8px 0 0" }}>La continuación voluntaria (Modalidad 40) cambió el 22 de octubre de 2026 y el IMSS la está revisando. Pregunta allá antes de contar con ella.</p>
    </section>
  );
}

// ------------------------------------------------------------------ formularios

function Errores({ texto }: { texto: string | null }) {
  return texto ? (
    <p className="error-formulario" role="alert">
      {texto}
    </p>
  ) : null;
}
const entero = (t: string): number | undefined => (t.trim() === "" ? undefined : Number(t.trim()));

/** La constancia a mano: el número grande, su fecha, lo descontado por desempleo, el régimen y el año de nacimiento. */
function FormularioDeConstancia({ area, l, alHecho, alCancelar }: { area: Area; l: Lectura; alHecho: () => void; alCancelar?: () => void }) {
  const avisar = useAviso();
  const c = l.constancia;
  const [total, setTotal] = useState(c ? String(c.total) : "");
  const [fecha, setFecha] = useState(c?.fecha ?? "");
  const [descontadas, setDescontadas] = useState(c && c.descontadas ? String(c.descontadas) : "");
  const [reintegradas, setReintegradas] = useState(c && c.reintegradas ? String(c.reintegradas) : "");
  const [antes, setAntes] = useState<"si" | "no" | "nose">(l.regimen === "ley73" ? "si" : l.regimen === "ley97" ? "no" : "nose");
  const [nacimiento, setNacimiento] = useState(l.nacimiento ? String(l.nacimiento) : "");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    const t = entero(total);
    const n = entero(nacimiento);
    if ((t === undefined) !== (fecha === "")) return setError("Anota las semanas y la fecha de la constancia juntas: la fecha viene arriba en el PDF.");
    if ([t, entero(descontadas), entero(reintegradas)].some((v) => v !== undefined && (!Number.isInteger(v) || v < 0))) return setError("Las semanas son números enteros, de cero para arriba.");
    if (n !== undefined && (!Number.isInteger(n) || n < 1900 || n > 2100)) return setError("Escribe el año de nacimiento con cuatro cifras, por ejemplo 1975.");
    setEnviando(true);
    try {
      await accion("finanzas.capturar_constancia_de_semanas", {
        area: area.area,
        total: t ?? null,
        fecha: fecha || null,
        descontadas: entero(descontadas) ?? null,
        reintegradas: entero(reintegradas) ?? null,
        regimen: antes === "si" ? "ley73" : antes === "no" ? "ley97" : null,
        nacimiento: n ?? null,
        motivo: "constancia anotada a mano",
      });
      avisar("Guardado");
      alHecho();
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  return (
    <form className="sem-form" onSubmit={enviar} noValidate>
      <Campo etiqueta="Semanas reconocidas" ayuda="El número grande de tu constancia" inputMode="numeric" placeholder="Ej. 600" value={total} onChange={(e) => setTotal(e.target.value)} />
      <Campo etiqueta="Fecha de la constancia" ayuda="Viene arriba" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
      <Campo etiqueta="Semanas descontadas" ayuda="Por retiros de desempleo. Ya vienen restadas en el número grande" inputMode="numeric" placeholder="0" value={descontadas} onChange={(e) => setDescontadas(e.target.value)} />
      <Campo etiqueta="Semanas reintegradas" ayuda="Las que ya regresaste" inputMode="numeric" placeholder="0" value={reintegradas} onChange={(e) => setReintegradas(e.target.value)} />
      <Campo etiqueta="Año en que naciste" ayuda="Para saber en qué año cumples 60" inputMode="numeric" placeholder="Ej. 1975" value={nacimiento} onChange={(e) => setNacimiento(e.target.value)} />
      <fieldset className="ancho">
        <legend>¿Cotizaste antes del 1 de julio de 1997?</legend>
        <p className="ayuda">Si sí, puedes pedir la Ley 73. Si no, es la Ley 97. Si no sabes, déjalo en «No sé» y pregúntale al IMSS.</p>
        <div className="sem-opciones">
          {(["si", "no", "nose"] as const).map((v) => (
            <label key={v}>
              <input type="radio" name="antes-de-1997" value={v} checked={antes === v} onChange={() => setAntes(v)} />
              {v === "si" ? "Sí" : v === "no" ? "No" : "No sé"}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="ancho">
        <Errores texto={error} />
      </div>
      <div className="ancho sem-botones">
        {alCancelar && (
          <button type="button" className="boton" onClick={alCancelar}>
            Cancelar
          </button>
        )}
        <button type="submit" className="boton pri" disabled={enviando}>
          {enviando ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}

function FichaDeConstancia({ area, l, alCerrar, alHecho }: { area: Area; l: Lectura; alCerrar: () => void; alHecho: () => void }) {
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Actualizar mi constancia" clase="ficha-semanas" area="finanzas">
      <p className="gris">Copia lo que dice tu constancia del IMSS. Si la pides de nuevo, la encuentras en <a href={IMSS} target="_blank" rel="noopener noreferrer">imss.gob.mx</a>. Nodo no guarda tu CURP ni tu número de seguro social.</p>
      <FormularioDeConstancia area={area} l={l} alHecho={alHecho} alCancelar={alCerrar} />
    </Dialogo>
  );
}

function FichaDePeriodo({ area, periodo, alCerrar, alHecho }: { area: Area; periodo: Periodo | null; alCerrar: () => void; alHecho: () => void }) {
  const avisar = useAviso();
  const [nombre, setNombre] = useState(periodo?.nombre ?? "");
  const [desde, setDesde] = useState(periodo?.desde ?? "");
  const [hasta, setHasta] = useState(periodo?.hasta ?? "");
  const [abierto, setAbierto] = useState(periodo ? periodo.abierto : false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!nombre.trim()) return setError("Escribe el patrón o un nombre corto.");
    if (!desde) return setError("Falta la fecha en que empezaste.");
    if (!abierto && !hasta) return setError("Falta la fecha en que terminaste, o marca que sigues cotizando ahí.");
    setEnviando(true);
    try {
      const comun = { area: area.area, nombre: nombre.trim(), desde, hasta: abierto ? null : hasta };
      if (periodo) {
        await accion("finanzas.cambiar_periodo_de_semanas", { ...comun, periodo: periodo.id, version: periodo.version, motivo: "periodo corregido en Semanas cotizadas" });
      } else await accion("finanzas.anotar_periodo_de_semanas", { ...comun, motivo: "periodo anotado en Semanas cotizadas" });
      avisar("Periodo guardado");
      alHecho();
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  async function quitar() {
    if (!periodo) return;
    setEnviando(true);
    try {
      await accion("finanzas.quitar_periodo_de_semanas", { area: area.area, periodo: periodo.id, version: periodo.version, motivo: "periodo quitado en Semanas cotizadas" });
      avisar("Periodo quitado");
      alHecho();
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo quitar.");
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={periodo ? "Editar periodo" : "Anotar un periodo"} clase="ficha-semanas" area="finanzas">
      <form className="formulario" onSubmit={enviar} noValidate>
        <Errores texto={error} />
        <Campo etiqueta="Patrón o nombre corto" value={nombre} maxLength={80} onChange={(e) => setNombre(e.target.value)} />
        <Campo etiqueta="Desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
        <label className="campo" style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 }}>
          <input type="checkbox" checked={abierto} onChange={(e) => setAbierto(e.target.checked)} />
          <span>Sigo cotizando aquí (cuenta hasta hoy)</span>
        </label>
        {!abierto && <Campo etiqueta="Hasta" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />}
        <div className="acciones">
          {periodo && (
            <button type="button" className="boton" onClick={quitar} disabled={enviando}>
              Quitar
            </button>
          )}
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando}>
            {enviando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

function FichaDeReglas({ area, l, escribe, alCerrar, alHecho }: { area: Area; l: Lectura; escribe: boolean; alCerrar: () => void; alHecho: () => void }) {
  const [nueva, setNueva] = useState(false);
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Con qué reglas se calculó" clase="ficha-semanas" area="finanzas">
      <h3>Semanas para pensionarte, por año</h3>
      {l.reglas.length === 0 ? (
        <p>Todavía no hay reglas anotadas. Sin ellas Nodo no dice cuántas semanas te piden: cada año necesita su regla, con su ley y su fuente. Nunca usa la de otro año.</p>
      ) : (
        l.reglas.map((r) => (
          <div key={r.regla} className="sem-regla">
            <b>
              {LEY[r.regimen]} · {r.hasta_ejercicio === r.desde_ejercicio ? r.desde_ejercicio : r.hasta_ejercicio === null ? `desde ${r.desde_ejercicio}` : `${r.desde_ejercicio} a ${r.hasta_ejercicio}`}: {numero(r.semanas)} semanas
            </b>
            <small>{r.fundamento ?? "Sin fundamento anotado"}</small>
            <small>{r.fuente ?? "Sin fuente anotada"}{r.comprobada ? `, comprobada el ${fechaEnLetras(r.comprobada)}` : ""}</small>
          </div>
        ))
      )}
      {escribe && !nueva && (
        <div className="sem-botones" style={{ margin: "8px 0" }}>
          <button type="button" className="boton pri" onClick={() => setNueva(true)}>
            Añadir una regla
          </button>
        </div>
      )}
      {nueva && <FormularioDeRegla area={area} alHecho={alHecho} alCancelar={() => setNueva(false)} />}
      <h3>Lo que no cambia cada año</h3>
      <div className="sem-regla"><b>Edad: cesantía desde los 60, vejez desde los 65</b><small>Ley del Seguro Social, artículos 154 y 162</small></div>
      <div className="sem-regla"><b>Lagunas de hasta tres años no quitan semanas</b><small>Ley del Seguro Social, artículo 151, fracción I</small></div>
      <div className="sem-regla"><b>Retiro por desempleo: descuenta semanas y se recuperan en proporción al reintegrar</b><small>Ley del Seguro Social, artículos 191 y 198</small></div>
      <div className="sem-regla"><b>Continuación voluntaria (Modalidad 40): medida temporal, cuenta desde que se pide</b><small>Acuerdo del Consejo Técnico del IMSS, Diario Oficial del 21 de octubre de 2026</small></div>
      <p className="gris">Es un estimado. Las semanas y la decisión sobre tu pensión las determina el IMSS.</p>
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cerrar
        </button>
      </div>
    </Dialogo>
  );
}

function FormularioDeRegla({ area, alHecho, alCancelar }: { area: Area; alHecho: () => void; alCancelar: () => void }) {
  const avisar = useAviso();
  const [regimen, setRegimen] = useState<Regimen>("ley97");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [semanas, setSemanas] = useState("");
  const [fundamento, setFundamento] = useState("");
  const [fuente, setFuente] = useState("");
  const [comprobada, setComprobada] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    const d = entero(desde);
    const s = entero(semanas);
    if (!d || !s || !Number.isInteger(d) || !Number.isInteger(s) || s < 1) return setError("Faltan el ejercicio desde el que rige y las semanas que pide.");
    if (!fundamento.trim() || !fuente.trim()) return setError("Escribe la ley y el artículo, y dónde lo comprobaste: sin fuente no se guarda una regla.");
    setEnviando(true);
    try {
      await accion("finanzas.fijar_semanas_requeridas", { area: area.area, regimen, desde_ejercicio: d, hasta_ejercicio: entero(hasta) ?? null, semanas: s, fundamento: fundamento.trim(), fuente: fuente.trim(), ...(comprobada ? { comprobada } : {}), motivo: "regla anotada en Semanas cotizadas" });
      avisar("Regla guardada");
      alHecho();
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  return (
    <form className="sem-form" onSubmit={enviar} noValidate>
      <Selector etiqueta="Régimen" value={regimen} onChange={(e) => setRegimen(e.target.value as Regimen)}>
        <option value="ley97">Ley 97</option>
        <option value="ley73">Ley 73</option>
      </Selector>
      <Campo etiqueta="Semanas que pide" inputMode="numeric" value={semanas} onChange={(e) => setSemanas(e.target.value)} />
      <Campo etiqueta="Rige desde el año" inputMode="numeric" placeholder="Ej. 2026" value={desde} onChange={(e) => setDesde(e.target.value)} />
      <Campo etiqueta="Hasta el año" ayuda="Vacío: sin fin" inputMode="numeric" value={hasta} onChange={(e) => setHasta(e.target.value)} />
      <div className="ancho"><Campo etiqueta="Ley y artículo" value={fundamento} onChange={(e) => setFundamento(e.target.value)} /></div>
      <div className="ancho"><Campo etiqueta="Dónde lo comprobaste" value={fuente} onChange={(e) => setFuente(e.target.value)} /></div>
      <Campo etiqueta="Comprobada el" type="date" value={comprobada} onChange={(e) => setComprobada(e.target.value)} />
      <div className="ancho"><Errores texto={error} /></div>
      <div className="ancho sem-botones">
        <button type="button" className="boton" onClick={alCancelar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={enviando}>
          {enviando ? "Guardando…" : "Guardar regla"}
        </button>
      </div>
    </form>
  );
}

/** Una hoja de constancia con su tejido en blanco: dibujo propio, sin fotos. */
function DibujoDeConstancia(): ReactNode {
  const filas = 6;
  const cols = 22;
  return (
    <svg viewBox="0 0 300 330" role="presentation">
      <rect className="sem-sombra" x="22" y="22" width="262" height="300" rx="6" />
      <rect className="sem-papel" x="10" y="10" width="262" height="300" rx="6" />
      <rect className="sem-cinta" x="10" y="10" width="262" height="16" rx="3" />
      <text className="sem-papel-texto" x="30" y="58">Constancia de semanas</text>
      <text className="sem-papel-menor" x="30" y="84">Semanas reconocidas</text>
      <text className="sem-signo" x="30" y="124">?</text>
      {Array.from({ length: filas * cols }, (_, i) => (
        <rect key={i} className={`sem-celda${i % 7 === 3 ? " hueco" : ""}`} x={30 + (i % cols) * 10.4} y={146 + Math.floor(i / cols) * 11} width="8" height="9" rx="1.5" />
      ))}
      <rect className="sem-trazo" x="30" y="248" width="120" height="7" rx="3.5" />
      <rect className="sem-trazo" x="30" y="266" width="80" height="7" rx="3.5" />
    </svg>
  );
}
