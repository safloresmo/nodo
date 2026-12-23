import { type CSSProperties, type FormEvent, type ReactNode, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { diaMes, masDias, numero } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { avisarCambioDeSalud, aNumero, esSalud, medidaTexto, useCambiosDeSalud } from "./datos.ts";
import { Plato } from "./dibujos.tsx";
import { BotonDeMeta } from "./Metas.tsx";
import "./salud.css";
import "./meta-de-comida.css";

type Razon = "igual" | "ritmo" | "tope_semana" | "minimo" | "en_minimo" | "baja_rapida";
interface Propuesta {
  actual: number;
  nueva: number;
  cambio: number;
  razon: Razon;
  macros: { proteina: number; carbohidratos: number; grasa: number; carbohidratos_antes: number } | null;
  sin_macros: "sin_metas" | "no_cuadran" | "no_caben" | null;
}
interface Decision {
  registro: string;
  decision: "aceptada" | "igual" | "otra";
  antes: number | null;
  valor: number;
  desde: string | null;
  lote: string | null;
}
interface Lectura {
  hoy: string;
  semana: { desde: string; hasta: string };
  area_al_dia: boolean;
  meta: { registro: string; version: number; valor: number; desde: string | null } | null;
  limites: { configurados: boolean; ritmo_kg_semana: number; minimo: number; cambio_max: number };
  estado: "sin_meta" | "sin_limites" | "faltan_datos" | "no_coincide" | "propuesta" | "decidida";
  faltan: ("comida" | "peso")[];
  datos: { dias_anotados: number; dias_necesarios: number; ventana_dias: number; promedio_kcal: number | null; pesajes_dias: number; pesajes_cobertura_dias: number; ritmo_real_kg_semana: number | null; peso_kg: number | null };
  propuesta: Propuesta | null;
  decision: Decision | null;
  historial: { registro: string; semana: string | null; decision: "aceptada" | "igual" | "otra"; antes: number | null; valor: number; desde: string | null }[];
  peso: { puntos: { fecha: string; kg: number }[]; plan: { fecha: string; kg: number }[] };
}

const kcal = (n: number) => numero(n);
/** «21 al 27 dic»; si cruza de mes, «28 dic al 3 ene». */
const semanaTexto = (s: { desde: string; hasta: string }) => (s.desde.slice(5, 7) === s.hasta.slice(5, 7) ? `${Number(s.desde.slice(8))} al ${diaMes(s.hasta)}` : `${diaMes(s.desde)} al ${diaMes(s.hasta)}`);
const lunesSiguiente = (s: { hasta: string }) => new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${masDias(s.hasta, 1)}T00:00:00Z`));

/** La ruta «Tu meta de comida»: busca el área y, si no es de Salud o no existe, lo dice. */
export function MetaDeComidaDeArea({ areaId }: { areaId: string }) {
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
  const lectura = useAccion<Lectura>("salud.propuesta_de_meta", { area: area.area });
  useCambiosDeSalud(lectura.recargar);
  return (
    <div className="pagina meta-de-comida">
      <Atras a={`/a/${area.area}/salud/alimentacion`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Tu meta de comida</h1>
      </div>
      <Cargable lectura={lectura} que="tu meta de comida">
        {(r) => <Contenido area={area} r={r} />}
      </Cargable>
    </div>
  );
}

function Contenido({ area, r }: { area: Area; r: Lectura }) {
  const { escribe } = useNivel(area.area);
  const [hojaDeLimites, setHojaDeLimites] = useState(false);
  const hayMeta = r.estado !== "sin_meta";
  const conLimites = hayMeta && r.limites.configurados;
  return (
    <>
      <div className="doce">
        <Propuesta area={area} r={r} escribe={escribe} elegirRitmo={() => setHojaDeLimites(true)} n={hayMeta ? 7 : 12} />
        {hayMeta && <Base r={r} />}
        {conLimites && <Anteriores r={r} />}
        {conLimites && <Limites r={r} escribe={escribe} cambiar={() => setHojaDeLimites(true)} />}
      </div>
      <p className="pie-pagina">Es una cuenta hecha con lo que anotas, no una indicación médica.</p>
      {hojaDeLimites && r.meta && <HojaDeLimites area={area.area} r={r} alCerrar={() => setHojaDeLimites(false)} />}
    </>
  );
}

function Propuesta({ area, r, escribe, elegirRitmo, n }: { area: Area; r: Lectura; escribe: boolean; elegirRitmo: () => void; n: number }) {
  const estilo = { "--n": n } as CSSProperties;
  const titulo = (
    <h2>
      Propuesta de la semana <span>{semanaTexto(r.semana)}</span>
    </h2>
  );
  return (
    <section className="hoja" style={estilo} data-area="salud">
      {titulo}
      <CuerpoDeLaPropuesta area={area} r={r} escribe={escribe} elegirRitmo={elegirRitmo} />
    </section>
  );
}

function CuerpoDeLaPropuesta({ area, r, escribe, elegirRitmo }: { area: Area; r: Lectura; escribe: boolean; elegirRitmo: () => void }) {
  const d = r.datos;
  if (!r.area_al_dia) return <PonerAlDia area={area} />;
  if (r.estado === "sin_meta") {
    return (
      <>
        <div className="sal-vacio">
          <Plato fraccion={null} meta={false} />
          <div>
            <p className="porque">Para proponerte un cambio hace falta tu meta de calorías al día. Con ella y lo que anotas de comida y de peso, cada semana se puede hacer la cuenta.</p>
            <div className="botones">
              <BotonDeMeta area={area} tipo="calorias" texto="Poner mi meta de calorías" />
            </div>
          </div>
        </div>
      </>
    );
  }
  if (r.estado === "sin_limites") {
    return (
      <>
        <p className="cambio">
          <span className="ahora">{kcal(r.meta!.valor)}</span>
          <span className="gris">kcal al día</span>
        </p>
        <p className="porque">Tu meta de ahora es de {kcal(r.meta!.valor)} kcal. Para proponerte un cambio, elige el ritmo que quieres para tu peso (bajar, mantener o subir) y las calorías por debajo de las que no quieres ir.</p>
        {escribe && (
          <div className="al-fondo">
            <div className="botones meta-botones">
              <button type="button" className="boton pri" onClick={elegirRitmo}>
                Elegir mi ritmo
              </button>
            </div>
          </div>
        )}
      </>
    );
  }
  if (r.estado === "decidida" && r.decision) return <Decidida r={r} escribe={escribe} />;
  if (r.estado === "faltan_datos") {
    return (
      <>
        <p className="porque">Todavía no hay propuesta para esta semana. Se calcula con los últimos {d.ventana_dias} días cerrados y aún falta anotar.</p>
        <ul className="razones">
          {r.faltan.includes("comida") && (
            <li>
              Comida: llevas {d.dias_anotados} de {d.dias_necesarios} días con la comida anotada completa.
            </li>
          )}
          {r.faltan.includes("peso") && (
            <li>
              Peso: hacen falta pesajes de 10 días o más, en 4 días distintos. {d.pesajes_dias === 0 ? "Aún no hay pesajes en esos días." : `Llevas ${d.pesajes_dias} ${d.pesajes_dias === 1 ? "día" : "días"} de pesaje, repartidos en ${d.pesajes_cobertura_dias + 1} ${d.pesajes_cobertura_dias === 0 ? "día" : "días"}.`}
            </li>
          )}
        </ul>
        <div className="al-fondo">
          <div className="botones meta-botones">
            {r.faltan.includes("comida") && (
              <Link href={`/a/${area.area}/salud/alimentacion`} className="boton enlace-boton">
                Anotar comidas
              </Link>
            )}
            {r.faltan.includes("peso") && (
              <Link href={`/a/${area.area}/salud/peso`} className="boton enlace-boton">
                Pesarme
              </Link>
            )}
          </div>
        </div>
      </>
    );
  }
  if (r.estado === "no_coincide") {
    return (
      <>
        <p className="cambio">
          <span className="ahora">{kcal(r.meta!.valor)}</span>
          <span className="gris">kcal al día</span>
        </p>
        <p className="porque">Lo que anotas y tu meta no coinciden: comiste {kcal(d.promedio_kcal ?? 0)} kcal al día en promedio y tu meta es de {kcal(r.meta!.valor)}. Con una diferencia de más de 20 % no la cambio. Si anotas todo lo que comes, quizá la meta ya no es la que quieres.</p>
      </>
    );
  }
  const p = r.propuesta!;
  if (p.cambio === 0) {
    return (
      <>
        <p className="cambio">
          <span className="ahora">{kcal(p.actual)}</span>
          <span className="gris">kcal al día</span>
        </p>
        <p className="porque">{p.razon === "en_minimo" ? `Ya estás en tu mínimo, ${kcal(r.limites.minimo)} kcal: se queda igual.` : p.razon === "baja_rapida" ? "Tu peso baja a buen paso, más de 1 % por semana. No propongo bajar más: se queda igual." : "Vas a tu ritmo, se queda igual."}</p>
      </>
    );
  }
  return <ConPropuesta area={area.area} r={r} p={p} escribe={escribe} />;
}

function PonerAlDia({ area }: { area: Area }) {
  const { define } = useNivel(area.area);
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function ponerAlDia() {
    setOcupado(true);
    try {
      await accion("salud.actualizar_salud", { area: area.area, motivo: "puesta al día desde la web" });
      avisarCambioDeSalud();
    } catch (e) {
      setOcupado(false);
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo poner al día.");
    }
  }
  return (
    <>
      <p className="porque">Esta área se hizo antes de «Tu meta de comida» y necesita ponerse al día para guardar tu ritmo y tus decisiones. No cambia ninguno de tus datos.</p>
      {define && (
        <div className="al-fondo">
          <div className="botones meta-botones">
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void ponerAlDia()}>
              {ocupado ? "Poniendo al día…" : "Poner al día"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** «Bajas 0.2 kg por semana y elegiste 0.4. Con 100 kcal menos al día te acercas a tu ritmo.» Los kilos reales se tapan con «ocultar datos». */
function Porque({ r, p }: { r: Lectura; p: Propuesta }) {
  const real = r.datos.ritmo_real_kg_semana ?? 0;
  const elegido = r.limites.ritmo_kg_semana;
  const k = (n: number) => <Mascara texto={medidaTexto(Math.abs(n))} />;
  const sentidoReal = real < 0 ? "Bajas" : real > 0 ? "Subes" : "Tu peso se mantiene";
  const mismo = Math.sign(real) === Math.sign(elegido);
  const eligio = elegido === 0 ? "mantenerte" : mismo ? numero(Math.abs(elegido)) : `${elegido < 0 ? "bajar" : "subir"} ${numero(Math.abs(elegido))}`;
  return (
    <p className="porque">
      {real === 0 ? sentidoReal : (
        <>
          {sentidoReal} {k(real)} kg por semana
        </>
      )}{" "}
      y elegiste {eligio}
      {elegido !== 0 && !mismo ? " kg por semana" : ""}.{" "}
      {p.razon === "minimo" ? `Tu mínimo es ${kcal(r.limites.minimo)} kcal, así que la meta no baja de ahí.` : `Con ${kcal(Math.abs(p.cambio))} kcal ${p.cambio < 0 ? "menos" : "más"} al día te acercas a tu ritmo${p.razon === "tope_semana" ? " sin un cambio grande" : ""}.`}
    </p>
  );
}

function Platos({ p }: { p: Propuesta }) {
  if (!p.macros) {
    return <p className="chica sin-macros">{p.sin_macros === "no_caben" ? "El cambio no cabe en tus carbohidratos sin bajar de 0 g, así que no propongo macros." : p.sin_macros === "no_cuadran" ? "Tus metas de proteína, carbohidratos y grasas no suman tus calorías, así que no propongo macros." : "Sin metas de proteína, carbohidratos y grasas no propongo macros."}</p>;
  }
  const m = p.macros;
  return (
    <dl className="platos">
      <div>
        <dt>Proteína</dt>
        <dd>
          {numero(m.proteina)} g<small>igual</small>
        </dd>
      </div>
      <div>
        <dt>Carbohidratos</dt>
        <dd>
          {numero(m.carbohidratos)} g<small>antes {numero(m.carbohidratos_antes)} g</small>
        </dd>
      </div>
      <div>
        <dt>Grasas</dt>
        <dd>
          {numero(m.grasa)} g<small>igual</small>
        </dd>
      </div>
    </dl>
  );
}

function ConPropuesta({ area, r, p, escribe }: { area: string; r: Lectura; p: Propuesta; escribe: boolean }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [otra, setOtra] = useState(false);
  async function decidir(cuerpo: object) {
    setOcupado(true);
    try {
      await accion("salud.decidir_meta", { area, ...cuerpo, version: r.meta!.version, huella: `web|${crypto.randomUUID()}`, motivo: "decidido desde la web" });
      avisarCambioDeSalud();
    } catch (e) {
      setOcupado(false);
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
      if (e instanceof ErrorDeAccion && e.codigo === "conflicto") avisarCambioDeSalud();
    }
  }
  return (
    <>
      <p className="cambio">
        <span className="antes" aria-label={`Antes ${kcal(p.actual)}`}>
          {kcal(p.actual)}
        </span>
        <span className="flecha" aria-hidden="true">
          →
        </span>
        <span className="ahora">{kcal(p.nueva)}</span>
        <span className="gris">kcal al día</span>
      </p>
      <Porque r={r} p={p} />
      <Platos p={p} />
      {escribe && (
        <div className="al-fondo">
          <div className="botones meta-botones">
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void decidir({ decision: "aceptar", propuesta: p.nueva })}>
              Usar {kcal(p.nueva)} desde hoy
            </button>
            <button type="button" className="boton" disabled={ocupado} onClick={() => void decidir({ decision: "dejar" })}>
              Dejar en {kcal(p.actual)}
            </button>
            <button type="button" className="boton texto" disabled={ocupado} onClick={() => setOtra(true)}>
              Poner otra
            </button>
          </div>
        </div>
      )}
      {otra && <HojaDeOtra area={area} r={r} p={p} alCerrar={() => setOtra(false)} />}
    </>
  );
}

/** Lo decidido esta semana: no hay otra propuesta; se puede deshacer mientras el lote siga vivo. */
function Decidida({ r, escribe }: { r: Lectura; escribe: boolean }) {
  const d = r.decision!;
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function deshacer() {
    setOcupado(true);
    try {
      await accion("nucleo.deshacer_carga", { lote: d.lote, motivo: "deshecho desde la web" });
      avisarCambioDeSalud();
    } catch (e) {
      setOcupado(false);
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo deshacer.");
    }
  }
  const igual = d.decision === "igual";
  return (
    <>
      <p className="cambio">
        {!igual && d.antes !== null && (
          <>
            <span className="antes" aria-label={`Antes ${kcal(d.antes)}`}>
              {kcal(d.antes)}
            </span>
            <span className="flecha" aria-hidden="true">
              →
            </span>
          </>
        )}
        <span className="ahora">{kcal(d.valor)}</span>
        <span className="gris">kcal al día</span>
      </p>
      <div className="al-fondo">
        <p className="respondido" role="status">
          <span>{igual ? `Sigues en ${kcal(d.valor)}. El ${lunesSiguiente(r.semana)} vuelve a mirar.` : `Listo: desde hoy son ${kcal(d.valor)} kcal.`}</span>
          {escribe && d.lote && (
            <button type="button" className="boton texto" disabled={ocupado} onClick={() => void deshacer()}>
              Deshacer
            </button>
          )}
        </p>
      </div>
    </>
  );
}

function HojaDeOtra({ area, r, p, alCerrar }: { area: string; r: Lectura; p: Propuesta; alCerrar: () => void }) {
  const [valor, setValor] = useState(String(p.nueva));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    const v = aNumero(valor);
    if (v === null || !Number.isInteger(v)) return setError("Escribe las calorías al día como un número entero.");
    if (v < r.limites.minimo) return setError(`No puede ser menos que tu mínimo, ${kcal(r.limites.minimo)} kcal.`);
    if (v > 10000) return setError("Es demasiado alto: el máximo es de 10,000 kcal.");
    if (v === p.actual) return setError("Esa es tu meta de ahora: usa «Dejar en».");
    setOcupado(true);
    setError(null);
    try {
      await accion("salud.decidir_meta", { area, decision: "otra", valor: v, version: r.meta!.version, huella: `web|${crypto.randomUUID()}`, motivo: "decidido desde la web" });
      alCerrar();
      avisarCambioDeSalud();
    } catch (e) {
      setOcupado(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
      if (e instanceof ErrorDeAccion && e.codigo === "conflicto") avisarCambioDeSalud();
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Poner otra meta" clase="captura captura-salud" area="salud">
      <form onSubmit={guardar} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <Campo etiqueta="Calorías al día" inputMode="numeric" autoFocus value={valor} onChange={(e) => setValor(e.target.value)} ayuda={`Desde hoy. No menos de ${kcal(r.limites.minimo)}, tu mínimo.`} />
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : "Usar esta meta"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

/** Los ejes de la gráfica: tres rayas a un paso redondo que cubran el rango, y la posición vertical de cada kilo. */
function ejes(valores: number[]) {
  const margen = (Math.max(...valores) - Math.min(...valores)) * 0.2 + 0.1;
  const lo = Math.min(...valores) - margen;
  const hi = Math.max(...valores) + margen;
  const paso = [0.1, 0.2, 0.5, 1, 2, 5].find((p) => (hi - lo) / p <= 4) ?? 10;
  const marcas: number[] = [];
  for (let v = Math.ceil(lo / paso) * paso; v <= hi; v += paso) marcas.push(Math.round(v * 100) / 100);
  const y = (v: number) => 6 + ((hi - v) / (hi - lo)) * 84;
  return { marcas, y };
}

function Grafica({ r }: { r: Lectura }) {
  const { puntos, plan } = r.peso;
  const primero = puntos[0]!.fecha;
  const total = Math.max(1, (Date.parse(`${puntos.at(-1)!.fecha}T00:00:00Z`) - Date.parse(`${primero}T00:00:00Z`)) / 86_400_000);
  const x = (f: string) => ((Date.parse(`${f}T00:00:00Z`) - Date.parse(`${primero}T00:00:00Z`)) / 86_400_000 / total) * 100;
  const { marcas, y } = ejes([...puntos, ...(r.limites.configurados ? plan : [])].map((p) => p.kg));
  const linea = (l: { fecha: string; kg: number }[]) => l.map((p, i) => `${i ? "L" : "M"}${x(p.fecha)} ${y(p.kg)}`).join("");
  const resumen = puntos.map((p) => numero(p.kg)).join(", ");
  return (
    <>
      <div className="grafica-peso" role="img" aria-label={`Peso de las últimas semanas: ${resumen} kilos.${r.limites.configurados ? ` El ritmo que elegiste iba a ${numero(plan.at(-1)!.kg)}.` : ""}`}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {marcas.map((m) => (
            <path key={m} d={`M0 ${y(m)}H100`} stroke="var(--raya)" vectorEffect="non-scaling-stroke" />
          ))}
          {r.limites.configurados && plan.length > 1 && <path d={linea(plan)} fill="none" stroke="var(--gris)" strokeWidth="2" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />}
          {puntos.length > 1 && <path d={linea(puntos)} fill="none" stroke="var(--acento)" strokeWidth="3" vectorEffect="non-scaling-stroke" />}
        </svg>
        {marcas.map((m) => (
          <span key={m} className="y" style={{ top: `${y(m)}%` }}>
            {m.toFixed(1)}
          </span>
        ))}
        {puntos.map((p, i) => (
          <span key={p.fecha} className="x" style={{ left: `${x(p.fecha)}%`, ...(i === 0 ? { transform: "none" } : i === puntos.length - 1 ? { transform: "translateX(-100%)" } : {}) }}>
            {diaMes(p.fecha)}
          </span>
        ))}
        {puntos.map((p, i) => (
          <span key={`p${p.fecha}`} className={`p${i === puntos.length - 1 ? " fin" : ""}`} style={{ left: `${x(p.fecha)}%`, top: `${y(p.kg)}%` }} />
        ))}
      </div>
      <ul className="marcas">
        <li>
          <i />
          Tu peso
        </li>
        {r.limites.configurados && (
          <li>
            <i className="plan" />
            El ritmo que elegiste
          </li>
        )}
      </ul>
    </>
  );
}

function Base({ r }: { r: Lectura }) {
  const oculto = useOculto();
  const d = r.datos;
  return (
    <section className="hoja" style={{ "--n": 5 } as CSSProperties} data-area="salud">
      <h2>
        En qué se basa <span>tu peso, en kg</span>
      </h2>
      {oculto ? (
        <p className="gris base-oculta">Tienes los datos ocultos: el peso sale tapado. Para verlo, toca el ojo de arriba.</p>
      ) : r.peso.puntos.length >= 2 ? (
        <Grafica r={r} />
      ) : (
        <p className="gris base-oculta">Con pesajes de varios días aparece aquí cómo va tu peso.</p>
      )}
      <p className="base-texto">
        {d.promedio_kcal !== null ? `Comiste ${kcal(d.promedio_kcal)} kcal al día en promedio. ` : ""}Anotaste {d.dias_anotados} de los últimos {d.ventana_dias} días.
      </p>
    </section>
  );
}

const DECIDIDO: Record<string, string> = { aceptada: "Tú la aceptaste", igual: "Tú la dejaste igual", otra: "Tú pusiste otra" };
function Anteriores({ r }: { r: Lectura }) {
  const titular = (h: Lectura["historial"][number]) => (h.decision === "igual" || h.antes === null || h.antes === h.valor ? `Se quedó en ${kcal(h.valor)}` : `${h.valor < h.antes ? "Bajó" : "Subió"} de ${kcal(h.antes)} a ${kcal(h.valor)}`);
  return (
    <section className="hoja" style={{ "--n": 7 } as CSSProperties} data-area="salud">
      <h2>Semanas anteriores</h2>
      {r.historial.length === 0 ? (
        <p className="gris">Aquí quedan tus decisiones de cada semana: las que aceptaste, las que dejaste igual y las que cambiaste.</p>
      ) : (
        <ul className="renglones">
          {r.historial.map((h) => (
            <li key={h.registro}>
              <span className="crece">
                <b>{titular(h)}</b>
                <small>{DECIDIDO[h.decision]}</small>
              </span>
              <span className="der">{h.desde ? diaMes(h.desde) : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const ritmoTexto = (kg: number) => (kg === 0 ? "Mantener" : `${kg < 0 ? "Bajar" : "Subir"} ${numero(Math.abs(kg))} kg por semana`);
function Limites({ r, escribe, cambiar }: { r: Lectura; escribe: boolean; cambiar: () => void }) {
  const l = r.limites;
  return (
    <section className="hoja" style={{ "--n": 5 } as CSSProperties} data-area="salud">
      <h2>
        Tus límites
        {escribe && (
          <button type="button" className="boton texto cambiar" onClick={cambiar}>
            Cambiar
          </button>
        )}
      </h2>
      <dl className="cuenta">
        <div>
          <dt>Tu ritmo</dt>
          <dd>{ritmoTexto(l.ritmo_kg_semana)}</dd>
        </div>
        <div>
          <dt>Nunca menos de</dt>
          <dd>{kcal(l.minimo)} kcal</dd>
        </div>
        <div>
          <dt>Cambio máximo por semana</dt>
          <dd>{kcal(l.cambio_max)} kcal</dd>
        </div>
        <div>
          <dt>Días anotados para proponer</dt>
          <dd>
            {r.datos.dias_necesarios} de {r.datos.ventana_dias}
          </dd>
        </div>
      </dl>
    </section>
  );
}

type Sentido = "bajar" | "mantener" | "subir";
/** La hoja corta de la primera vez y de «Cambiar»: el ritmo, el mínimo y el cambio máximo. */
function HojaDeLimites({ area, r, alCerrar }: { area: string; r: Lectura; alCerrar: () => void }) {
  const avisar = useAviso();
  const l = r.limites;
  const [sentido, setSentido] = useState<Sentido>(!l.configurados || l.ritmo_kg_semana < 0 ? "bajar" : l.ritmo_kg_semana > 0 ? "subir" : "mantener");
  const [cuanto, setCuanto] = useState(l.configurados && l.ritmo_kg_semana !== 0 ? String(Math.abs(l.ritmo_kg_semana)) : "0.4");
  const [minimo, setMinimo] = useState(String(l.minimo));
  const [maximo, setMaximo] = useState(String(l.cambio_max));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const tope = sentido === "bajar" ? 0.7 : 0.5;
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    const c = aNumero(cuanto);
    const m = aNumero(minimo);
    if (sentido !== "mantener" && (c === null || c < 0.1 || c > tope)) return setError(`Elige entre 0.1 y ${tope} kg por semana.`);
    if (m === null || !Number.isInteger(m) || m < 1500) return setError("Tu mínimo es un número entero de 1,500 kcal o más.");
    const ritmo = sentido === "mantener" ? 0 : (sentido === "bajar" ? -1 : 1) * Math.round(c! * 100) / 100;
    setOcupado(true);
    setError(null);
    try {
      const h = await accion<{ renglon: string | null }>("salud.definir_ritmo_de_comida", { area, ritmo, minimo: m, cambio_max: Number(maximo), version: r.meta!.version, motivo: "límites cambiados desde la web" });
      alCerrar();
      avisarCambioDeSalud();
      avisar("Límites guardados", h.renglon ? async () => { await accion("nucleo.deshacer", { renglon: h.renglon, motivo: "deshecho desde la web" }).catch((e: Error) => avisar(e.message)); avisarCambioDeSalud(); } : undefined);
    } catch (e) {
      setOcupado(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
      if (e instanceof ErrorDeAccion && e.codigo === "conflicto") avisarCambioDeSalud();
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Tu ritmo y tus límites" clase="captura captura-salud" area="salud">
      <form onSubmit={guardar} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="segmentos ancho" role="group" aria-label="Qué quieres con tu peso">
          {(["bajar", "mantener", "subir"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={sentido === s} onClick={() => setSentido(s)}>
              {s === "bajar" ? "Bajar" : s === "mantener" ? "Mantener" : "Subir"}
            </button>
          ))}
        </div>
        {sentido !== "mantener" && <Campo etiqueta="Kilos por semana" inputMode="decimal" value={cuanto} onChange={(e) => setCuanto(e.target.value)} ayuda={`De 0.1 a ${tope}.`} />}
        <Campo etiqueta="Nunca menos de (kcal al día)" inputMode="numeric" value={minimo} onChange={(e) => setMinimo(e.target.value)} ayuda="No puede ser menos de 1,500." />
        <Selector etiqueta="Cambio máximo por semana" value={maximo} onChange={(e) => setMaximo(e.target.value)}>
          {[50, 100, 150, 200].map((n) => (
            <option key={n} value={n}>
              {n} kcal
            </option>
          ))}
        </Selector>
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
