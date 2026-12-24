import { type FormEvent, useEffect, useState } from "react";
import { Link } from "wouter";
import { DIAS_CORREGIBLES, FUERZAS, MAX_NOTA, MAX_SINTOMAS, NIVELES_DE_ANIMO, SINTOMAS_INICIALES, sumaDias } from "@nodo/core";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useOculto } from "../lib/useOculto.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Atras } from "../ui/Atras.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Fuerza, Paisaje, Sol, nombreDeNivel, tonoDe } from "./AnimoDibujos.tsx";
import { esSalud } from "./datos.ts";
import "./salud.css";
import "./animo.css";

// «Cómo te sientes»: el ánimo del día, los síntomas que la persona elige y sus últimos 30 días. Es solo suyo (la base no deja pasar a nadie
// más, tampoco en un área compartida). Nodo cuenta lo anotado: no diagnostica, no aconseja y no interpreta la nota.

const MOTIVO = "desde la web";

interface Dia {
  fecha: string;
  animo: number | null;
  nota?: string | null;
  sintomas: { sintoma: string; fuerza: number }[];
}
interface Coincidencia {
  titulo: string;
  con_frase: string;
  con: string;
  con_si: number;
  con_de: number;
  sin_frase: string;
  sin: string;
  sin_si: number;
  sin_de: number;
  que: string;
  anotados: number;
}
interface Animo {
  hoy: string;
  sintomas: { id: string; nombre: string; veces: number }[];
  de_hoy: Dia;
  dias: Dia[];
  anotados: number;
  bien_o_muy_bien: number;
  por_sintoma: { sintoma: string; nombre: string; archivado: boolean; leves: number; medios: number; fuertes: number; dias: number; ultima_vez: string | null }[];
  coincidencias: Coincidencia[];
  aun_no_alcanza: { titulo: string; anotados: number } | null;
  recordatorio: boolean;
}

const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? (e.codigo === "no_disponible" ? "Sin conexión: esto necesita señal." : e.message) : "No se pudo. Inténtalo otra vez.");
const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const largo = (iso: string) => mayuscula(new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)).replace(",", ""));
const corto = (iso: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const LINEA_DE_APOYO = "Si necesitas hablar con alguien, en México la Línea de la Vida atiende gratis las 24 horas:";

/** La ruta «Cómo te sientes»: busca el área y, si no es de Salud o no existe, lo dice. */
export function AnimoDeArea({ areaId }: { areaId: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!area || !esSalud(area)) {
    return (
      <div className="pagina">
        <div className="estado">
          <p>Esta área no existe, no es de Salud o no tienes acceso a ella.</p>
        </div>
      </div>
    );
  }
  return <Pagina area={area} />;
}

function Pagina({ area }: { area: Area }) {
  const lectura = useAccion<Animo>("salud.ver_animo", { area: area.area });
  const oculto = useOculto();
  return (
    <div className="pagina animo-pagina" data-area="salud">
      <Atras a={`/a/${area.area}/salud/hoy`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Cómo te sientes</h1>
        <div className="botones">
          <Link href={`/a/${area.area}/resumen-cita`} className="boton enlace-boton">
            Resumen para tu cita
          </Link>
        </div>
      </div>
      {/* siempre a la vista, sin analizar nada de lo anotado */}
      <p className="apoyo">
        {LINEA_DE_APOYO}{" "}
        {/* Fuente: https://www.gob.mx/conasama/articulos/linea-de-la-vida-800-911-2000 (CONASAMA, consultada el 22 de diciembre de 2026): «800-911-2000», «24 horas del día, los 365 días del año», «servicio gratuito». */}
        <a href="tel:8009112000">800 911 2000</a>
      </p>
      {oculto ? (
        <section className="hoja">
          <h2>Tienes los datos ocultos</h2>
          <p className="gris">Lo que anotas aquí es muy personal: está tapado mientras los datos estén ocultos. Para verlo o anotar, toca el ojo de arriba.</p>
        </section>
      ) : (
        <Cargable lectura={lectura} que="cómo te has sentido">
          {(r) => <Contenido area={area} r={r} recargar={lectura.recargar} />}
        </Cargable>
      )}
    </div>
  );
}

function Contenido({ area, r, recargar }: { area: Area; r: Animo; recargar: () => void }) {
  const { escribe } = useNivel(area.area);
  const [dia, setDia] = useState(r.hoy);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const delDia: Dia = (dia === r.hoy ? r.de_hoy : r.dias.find((d) => d.fecha === dia)) ?? { fecha: dia, animo: null, nota: null, sintomas: [] };
  const hayAlgo = delDia.animo !== null || !!delDia.nota || delDia.sintomas.length > 0;

  async function hacer(id: string, entrada: object) {
    setOcupado(true);
    setError(null);
    try {
      await accion(id, { area: area.area, motivo: MOTIVO, ...entrada });
      recargar();
    } catch (e) {
      setError(mensajeDe(e));
    }
    setOcupado(false);
  }

  return (
    <>
      {error && (
        <p className="animo-error" role="alert">
          {error}
        </p>
      )}
      <div className="doce">
        <Hoy r={r} dia={dia} setDia={setDia} delDia={delDia} escribe={escribe} ocupado={ocupado} hacer={hacer} hayAlgo={hayAlgo} />
        <Sintomas r={r} dia={dia} delDia={delDia} escribe={escribe} ocupado={ocupado} hacer={hacer} />
        <Mes r={r} />
      </div>
      <h2 className="titulo-grupo">
        Lo que coincide <span>coincidir no es causar</span>
      </h2>
      <Coincidencias r={r} />
      <Ajustes r={r} escribe={escribe} ocupado={ocupado} hacer={hacer} />
      <p className="pie-pagina">Es lo que tú anotas, no un diagnóstico. Si algo te preocupa, platícalo con tu médico.</p>
    </>
  );
}

type Hacer = (id: string, entrada: object) => Promise<void>;

function Hoy({ r, dia, setDia, delDia, escribe, ocupado, hacer, hayAlgo }: { r: Animo; dia: string; setDia: (d: string) => void; delDia: Dia; escribe: boolean; ocupado: boolean; hacer: Hacer; hayAlgo: boolean }) {
  const [nota, setNota] = useState(delDia.nota ?? "");
  const [cambiando, setCambiando] = useState(false);
  const [quitando, setQuitando] = useState(false);
  useEffect(() => {
    setNota(delDia.nota ?? "");
    setQuitando(false);
  }, [dia, delDia.nota]);
  const esHoy = dia === r.hoy;
  const nivel = delDia.animo;
  const guardarNota = (e: FormEvent) => {
    e.preventDefault();
    void hacer("salud.anotar_animo", { fecha: dia, nota: nota.trim() || null });
  };
  return (
    <section className="hoja animo" style={{ "--n": 7 } as React.CSSProperties}>
      <div className="escena-animo">
        <Paisaje nivel={nivel} />
        <p>
          <small>{largo(dia)}</small>
          <b>{nivel ? nombreDeNivel(nivel) : "¿Cómo te sientes?"}</b>
        </p>
      </div>
      <div className="animo-dia">
        {esHoy ? (
          escribe && (
            <button type="button" className="boton" onClick={() => setCambiando((c) => !c)} aria-expanded={cambiando}>
              Anotar otro día
            </button>
          )
        ) : (
          <>
            <span>Estás corrigiendo el {corto(dia)}.</span>
            <button type="button" className="boton" onClick={() => (setDia(r.hoy), setCambiando(false))}>
              Volver a hoy
            </button>
          </>
        )}
        {cambiando && (
          <label className="animo-otro-dia">
            <span>Día</span>
            <input type="date" value={dia} min={sumaDias(r.hoy, -DIAS_CORREGIBLES)} max={r.hoy} onChange={(e) => e.target.value && (setDia(e.target.value), setCambiando(false))} />
          </label>
        )}
      </div>
      <div className="escala" role="group" aria-label={esHoy ? "Cómo te sientes hoy" : `Cómo te sentiste el ${corto(dia)}`}>
        {[1, 2, 3, 4, 5].map((k) => (
          <button key={k} type="button" aria-pressed={nivel === k} disabled={!escribe || ocupado} onClick={() => void hacer("salud.anotar_animo", { fecha: dia, animo: k })}>
            <Sol nivel={k} />
            {NIVELES_DE_ANIMO[k - 1]}
          </button>
        ))}
      </div>
      <form className="anadir-linea" onSubmit={guardarNota}>
        <input aria-label="Una nota, si quieres" placeholder="Una nota, si quieres" value={nota} maxLength={MAX_NOTA} onChange={(e) => setNota(e.target.value)} disabled={!escribe} />
        <button type="submit" className="boton pri" disabled={!escribe || ocupado || nota.trim() === (delDia.nota ?? "")}>
          Guardar
        </button>
      </form>
      {!escribe && <p className="chica animo-lectura">Solo puedes ver esta área: para anotar hace falta poder escribir en ella.</p>}
      {escribe && hayAlgo && (
        <div className="animo-quitar">
          {quitando ? (
            <>
              <span role="status">Se borra de verdad: el ánimo, la nota y los síntomas de este día.</span>
              <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer("salud.quitar_dia_de_animo", { fecha: dia }).then(() => setQuitando(false))}>
                Sí, borrar este día
              </button>
              <button type="button" className="boton" onClick={() => setQuitando(false)}>
                No
              </button>
            </>
          ) : (
            <button type="button" className="boton" onClick={() => setQuitando(true)}>
              Quitar este día
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Sintomas({ r, dia, delDia, escribe, ocupado, hacer }: { r: Animo; dia: string; delDia: Dia; escribe: boolean; ocupado: boolean; hacer: Hacer }) {
  // sin síntomas elegidos, los sugeridos ya están a la vista: la tarjeta no queda vacía junto al día
  const [abierto, setAbierto] = useState(r.sintomas.length === 0);
  const [nuevo, setNuevo] = useState("");
  const fuerzaDe = (id: string) => delDia.sintomas.find((s) => s.sintoma === id)?.fuerza;
  const sugeridos = SINTOMAS_INICIALES.filter((n) => !r.sintomas.some((s) => s.nombre.toLowerCase() === n.toLowerCase()));
  // el primer toque de un día anota todos los síntomas (el resto en «Nada»): un síntoma sin anotar no es lo mismo que «nada»
  const poner = (id: string, fuerza: number) => {
    const resto = delDia.sintomas.length === 0 ? r.sintomas.filter((s) => s.id !== id).map((s) => ({ sintoma: s.id, fuerza: 0 })) : [];
    return hacer("salud.anotar_sintomas", { fecha: dia, sintomas: [{ sintoma: id, fuerza }, ...resto] });
  };
  const elegir = async (nombre: string) => {
    await hacer("salud.elegir_sintoma", { nombre });
    setNuevo("");
  };
  const lleno = r.sintomas.length >= MAX_SINTOMAS;
  return (
    <section className="hoja" style={{ "--n": 5 } as React.CSSProperties}>
      <h2>¿Algún síntoma?</h2>
      {r.sintomas.length === 0 ? (
        <p className="gris">Elige los que quieres seguir. Tú decides cuáles; los puedes quitar cuando quieras.</p>
      ) : (
        <div className="sintomas">
          {r.sintomas.map((s) => (
            <div className="sintoma" key={s.id}>
              <p>{s.nombre}</p>
              <div className="segmentos ancho" role="group" aria-label={s.nombre}>
                {FUERZAS.map((nombre, k) => (
                  <button key={nombre} type="button" aria-pressed={fuerzaDe(s.id) === k} disabled={!escribe || ocupado} onClick={() => void poner(s.id, k)}>
                    {k > 0 && <Fuerza nivel={k} />}
                    {nombre}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {escribe && (
        <>
          {r.sintomas.length > 0 && (
            <button type="button" className="boton otro-sintoma" aria-expanded={abierto} onClick={() => setAbierto((a) => !a)}>
              Otro síntoma
            </button>
          )}
          {abierto && (
            <div className="elegir-sintoma">
              {sugeridos.length > 0 && (
                <div className="chips" role="group" aria-label="Sugeridos">
                  {sugeridos.map((n) => (
                    <button key={n} type="button" className="boton" disabled={ocupado || lleno} onClick={() => void elegir(n)}>
                      + {n}
                    </button>
                  ))}
                </div>
              )}
              <form
                className="anadir-linea"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (nuevo.trim()) void elegir(nuevo.trim());
                }}
              >
                <input aria-label="Nombre del síntoma" placeholder="Otro, con tus palabras" value={nuevo} maxLength={40} onChange={(e) => setNuevo(e.target.value)} />
                <button type="submit" className="boton pri" disabled={ocupado || lleno || !nuevo.trim()}>
                  Añadir
                </button>
              </form>
              {lleno && <p className="chica">Ya sigues {MAX_SINTOMAS}: quita alguno para añadir otro.</p>}
              {r.sintomas.length > 0 && (
                <ul className="quitar-lista" aria-label="Tus síntomas">
                  {r.sintomas.map((s) => (
                    <li key={s.id}>
                      <span>{s.nombre}</span>
                      <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer("salud.quitar_sintoma", { sintoma: s.id })} aria-label={`Dejar de seguir ${s.nombre}`}>
                        Quitar
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="chica">Al quitar uno se conserva lo que anotaste; vuelve si lo eliges otra vez.</p>
            </div>
          )}
        </>
      )}
      {r.sintomas.length > 0 && <p className="chica" style={{ marginTop: 12 }}>Salen primero los que más anotas.</p>}
    </section>
  );
}

/** Los últimos 30 días: un sol por día anotado (altura y color dicen el nivel) y una barrita por síntoma. */
function Mes({ r }: { r: Animo }) {
  const fechas = Array.from({ length: 30 }, (_, i) => sumaDias(r.hoy, i - 29));
  const porFecha = new Map(r.dias.map((d) => [d.fecha, d]));
  const enMes = fechas.filter((f) => porFecha.has(f));
  const enVentana = r.dias.filter((d) => d.fecha >= fechas[0]!);
  const animos = enVentana.map((d) => d.animo).filter((n): n is number => n !== null);
  const buenos = animos.filter((n) => n >= 4).length;
  const cuenta = (n: number) => animos.filter((a) => a === n).length;
  const lineas = r.por_sintoma.filter((s) => enVentana.some((d) => d.sintomas.some((x) => x.sintoma === s.sintoma && x.fuerza > 0)));
  const fuerzaEn = (f: string, id: string) => porFecha.get(f)?.sintomas.find((s) => s.sintoma === id)?.fuerza ?? null;
  const etiqueta = (i: number) => ((i % 7 === 0 && i < 28) || i === 29 ? Number(fechas[i]!.slice(8)) : "");
  return (
    <section className="hoja" style={{ "--n": 12 } as React.CSSProperties}>
      <h2>
        Tus últimos 30 días <span>{animos.length ? `${buenos} bien o muy bien` : ""}</span>
      </h2>
      {enMes.length === 0 ? (
        <p className="gris">Aún no hay días anotados en este mes. Un día sin anotar se ve vacío, no mal.</p>
      ) : (
        <div className="mes-soles">
          <div className="mes-area">
            <div className="niveles" aria-hidden="true">
              <span>Muy bien</span>
              <span>Regular</span>
              <span>Muy bajo</span>
            </div>
            <div className="mes-dias" role="group" aria-label={`Ánimo de 30 días: ${[5, 4, 3, 2, 1].map((n) => `${nombreDeNivel(n).toLowerCase()} ${cuenta(n)}`).join(", ")}`}>
              {fechas.map((f) => {
                const k = porFecha.get(f)?.animo ?? null;
                return (
                  <span key={f} className={`${k ? `n${k}` : ""}${f === r.hoy ? " hoy" : ""}`}>
                    {k && <i style={{ "--t": tonoDe(k) } as React.CSSProperties} role="img" aria-label={`${corto(f)}: ${nombreDeNivel(k).toLowerCase()}`} />}
                  </span>
                );
              })}
              <s className="horizonte" aria-hidden="true" />
            </div>
          </div>
          {lineas.map((s) => (
            <div className="mes-dolor" key={s.sintoma}>
              <span className="mes-nombre">
                {s.nombre}
                <small>
                  {plural(s.dias, "día", "días")}
                  {[s.leves && plural(s.leves, "leve", "leves"), s.medios && plural(s.medios, "medio", "medios"), s.fuertes && plural(s.fuertes, "fuerte", "fuertes")].filter(Boolean).map((t, i) => `${i ? ", " : ": "}${t}`).join("")}
                </small>
              </span>
              <div role="group" aria-label={`${s.nombre} en los últimos 30 días`}>
                {fechas.map((f) => {
                  const k = fuerzaEn(f, s.sintoma);
                  return k ? (
                    <b key={f} data-f={k} role="img" aria-label={`${corto(f)}: ${FUERZAS[k]!.toLowerCase()}`}>
                      <Fuerza nivel={k} />
                    </b>
                  ) : (
                    <b key={f} aria-hidden="true" />
                  );
                })}
              </div>
            </div>
          ))}
          <div className="mes-eje" aria-hidden="true">
            <span />
            <div>
              {fechas.map((f, i) => (
                <small key={f}>{etiqueta(i)}</small>
              ))}
            </div>
          </div>
          <details className="mes-tabla">
            <summary>Ver el mes como tabla</summary>
            <table>
              <caption>Lo que anotaste en los últimos 30 días</caption>
              <thead>
                <tr>
                  <th scope="col">Día</th>
                  <th scope="col">Ánimo</th>
                  {lineas.map((s) => (
                    <th scope="col" key={s.sintoma}>
                      {s.nombre}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {enMes.map((f) => (
                  <tr key={f}>
                    <th scope="row">{corto(f)}</th>
                    <td>{porFecha.get(f)!.animo ? nombreDeNivel(porFecha.get(f)!.animo!) : "Sin anotar"}</td>
                    {lineas.map((s) => (
                      <td key={s.sintoma}>{fuerzaEn(f, s.sintoma) === null ? "Sin anotar" : FUERZAS[fuerzaEn(f, s.sintoma)!]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>
      )}
    </section>
  );
}

function Puntos({ si, de }: { si: number; de: number }) {
  return (
    <span className="puntos" aria-hidden="true">
      {Array.from({ length: Math.min(de, 40) }, (_, i) => (
        <i key={i} className={i < Math.round((si / de) * Math.min(de, 40)) ? "si" : ""} />
      ))}
    </span>
  );
}

function Coincidencias({ r }: { r: Animo }) {
  if (r.coincidencias.length === 0) {
    return (
      <div className="doce">
        <section className="hoja coincide" style={{ "--n": 12 } as React.CSSProperties}>
          {r.aun_no_alcanza || r.anotados < 10 ? (
            <>
              <p>Todavía no alcanza para comparar.</p>
              <p className="chica">
                Hacen falta al menos 10 días con las dos cosas anotadas{r.aun_no_alcanza ? ` (en «${r.aun_no_alcanza.titulo}» llevas ${r.aun_no_alcanza.anotados})` : ""}. Un día sin anotar no cuenta como «no».
              </p>
            </>
          ) : (
            <p>Por ahora no se ve nada que coincida: los días con y sin ello salen casi iguales.</p>
          )}
        </section>
      </div>
    );
  }
  // las tarjetas llenan cada fila, sin huecos: 1 ocupa todo, 2 la mitad, 3 un tercio cada una, y así por filas de tres
  const n = r.coincidencias.length;
  const ancho = (i: number) => (n === 1 ? 12 : n === 2 ? 6 : n === 4 ? 6 : n === 5 ? (i < 3 ? 4 : 6) : 4);
  return (
    <div className="doce">
      {r.coincidencias.map((c, i) => (
        <section className="hoja coincide" key={c.titulo} style={{ "--n": ancho(i) } as React.CSSProperties}>
          <h2>{c.titulo}</h2>
          <div>
            <p className="debe">
              <span>{c.con_frase}</span>
              <b className="num">{c.con}</b>
            </p>
            <Puntos si={c.con_si} de={c.con_de} />
          </div>
          <div>
            <p className="debe">
              <span>{c.sin_frase}</span>
              <b className="num">{c.sin}</b>
            </p>
            <Puntos si={c.sin_si} de={c.sin_de} />
          </div>
          <p className="chica al-fondo">
            Días {c.que}. Lo respaldan {c.anotados} días con las dos cosas anotadas.
          </p>
        </section>
      ))}
    </div>
  );
}

function Ajustes({ r, escribe, ocupado, hacer }: { r: Animo; escribe: boolean; ocupado: boolean; hacer: Hacer }) {
  const [borrando, setBorrando] = useState(false);
  if (!escribe) return null;
  return (
    <section className="hoja animo-ajustes" aria-label="Tus ajustes de esta página">
      <button type="button" className="interruptor" aria-pressed={r.recordatorio} disabled={ocupado} onClick={() => void hacer("salud.recordar_animo", { activo: !r.recordatorio })}>
        <span>
          Recordarme anotar el día
          <small>Te avisa con «Tu nota del día», sin decir nada de lo que anotaste. Empieza apagado.</small>
        </span>
        <i aria-hidden="true" />
      </button>
      <div className="animo-quitar">
        {borrando ? (
          <>
            <span role="status">Se borra de verdad todo lo que anotaste aquí: días, notas, síntomas y recordatorio. No se puede deshacer.</span>
            <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer("salud.borrar_animo_y_sintomas", {}).then(() => setBorrando(false))}>
              Sí, borrar todo
            </button>
            <button type="button" className="boton" onClick={() => setBorrando(false)}>
              No
            </button>
          </>
        ) : (
          <button type="button" className="boton" onClick={() => setBorrando(true)}>
            Borrar todo lo que anoté aquí
          </button>
        )}
      </div>
    </section>
  );
}
