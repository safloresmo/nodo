import { pesosToCents } from "@nodo/core";
import { type ReactNode, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { SelectorDeForma } from "../bloques/graficas/Comunes.tsx";
import { conMenos } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import type { Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { OfertaPlegable } from "../ui/OfertaPlegable.tsx";
import { SinActualizar } from "./comun.tsx";
import { Anillos, type Forma, MesesAnteriores, PlanYReal, type PartePlan, Ritmo, type RitmoWeb, c, dinero, estadoDeParte, m, rotulo, useForma } from "./FormasDelPlan.tsx";
import "./finanzas.css";

type Tipo = "50_30_20" | "70_20_10" | "80_20" | "a_tu_medida" | "paga_primero" | "base_cero" | "sobres";
interface Renglon {
  clave: string;
  nombre: string;
  porcentaje: number;
  meta: string | null;
  llevas: string;
  diferencia: string | null;
  ritmo: RitmoWeb | null;
}
interface Categoria {
  categoria: string;
  version: number;
  nombre: string;
  clase: "necesidad" | "gusto" | null;
  grupo_libre: boolean;
  gasto_mes: string;
  sugerencia: "necesidad" | "gusto" | null;
}
interface Ahorro {
  traspasos: string;
  pagos_desde_ahorro: string;
  deuda: { pagos: string; compras_con_credito: string; bajo: string };
  sin_pareja: number;
}
interface Base {
  ingreso: { recibido: string; esperado: string; base: string; sin_ligar: boolean };
  ahorro: Ahorro;
  sin_contar_otras_monedas: boolean;
}
interface PorPorcentajes extends Base {
  tipo: "50_30_20" | "70_20_10" | "80_20" | "a_tu_medida";
  sin_ingreso: boolean;
  renglones: Renglon[];
  por_clasificar: { llevas: string; sin_categoria: string; categorias: { categoria: string; nombre: string; gasto_mes: string }[] } | null;
  categorias: Categoria[];
}
interface PagaPrimero extends Base {
  tipo: "paga_primero";
  regla: { porcentaje: number | null; monto: string | null };
  cobros: { fecha: string; importe: string; apartar: string }[];
  apartar: string;
  apartado: string;
  falta: string;
  recordar: { fecha: string; importe: string; apartar: string } | null;
}
interface CategoriaTope {
  categoria: string;
  version: number;
  nombre: string;
  tope: string | null;
  gasto_mes: string;
  mes_pasado: string;
}
interface Topes extends Base {
  sin_ingreso: boolean;
  categorias: CategoriaTope[];
  topes: string;
  sin_topes: boolean;
}
interface BaseCero extends Topes {
  tipo: "base_cero";
  ahorro_previsto: string;
  por_asignar: string;
}
interface Sobres extends Topes {
  tipo: "sobres";
  sobres: { categoria: string; nombre: string; tope: string; gasto: string; restante: string; ritmo: RitmoWeb | null }[];
  sin_sobre: string;
}
type Lectura = PorPorcentajes | PagaPrimero | BaseCero | Sobres;
export interface Plan {
  disponible: boolean;
  version: number | null;
  elegido: { gasto: Tipo; porcentajes: number[] | null; ahorro_previsto: string | null } | null;
  lectura: Lectura | null;
  estrategia: { elegida: "bola_de_nieve" | "avalancha" | null; pago_extra: string | null; lectura: unknown };
}

const NOMBRES: Record<Tipo, string> = { "50_30_20": "50/30/20", "70_20_10": "70/20/10", "80_20": "80/20", a_tu_medida: "A tu medida", paga_primero: "Págate primero", base_cero: "Base cero", sobres: "Sobres" };
const OPCIONES: { tipo: Tipo; frase: string; conviene: string }[] = [
  { tipo: "50_30_20", frase: "50 % necesidades, 30 % gustos, 20 % ahorro y deudas.", conviene: "Conviene si quieres un orden simple." },
  { tipo: "70_20_10", frase: "70 % vivir, 20 % ahorro, 10 % deudas.", conviene: "Conviene si tienes deudas que atender." },
  { tipo: "80_20", frase: "Gastas hasta 80 % y apartas 20 %.", conviene: "Conviene si no quieres clasificar gastos." },
  { tipo: "a_tu_medida", frase: "Tú pones los tres porcentajes.", conviene: "Conviene si el 50/30/20 no te queda." },
  { tipo: "paga_primero", frase: "Apartas una parte de cada cobro.", conviene: "Conviene si ahorrar se te suele olvidar." },
  { tipo: "base_cero", frase: "Ingreso menos topes y ahorro: todo asignado.", conviene: "Conviene si te gusta planear el mes." },
  { tipo: "sobres", frase: "Un tope por categoría y lo que queda en cada una.", conviene: "Conviene si te pasas en pocas cosas." },
];
/** «Plan 50/30/20», pero «Base cero» y «Sobres» a secas. */
const titulo = (t: Tipo) => (t === "base_cero" || t === "sobres" ? NOMBRES[t] : `Plan ${NOMBRES[t]}`);
const MOTIVO = "plan elegido desde Finanzas";

/** La tarjeta del plan para tu dinero. Ningún plan viene activado; nada se mueve solo. */
export function PlanDeDinero({ area }: { area: Area }) {
  const lectura = useAccion<{ plan: Plan }>("finanzas.resumen", { area: area.area, campos: ["plan"] });
  const { escribe } = useNivel(area.area);
  const [eligiendo, setEligiendo] = useState<false | "lista" | "base_cero">(false);
  const p = lectura.datos?.plan;
  if (!p) return null;
  const recargar = () => lectura.recargar();
  const selector = eligiendo && <Selector area={area} plan={p} pasoInicial={eligiendo === "base_cero" ? "base_cero" : null} alCerrar={() => setEligiendo(false)} alElegir={() => (setEligiendo(false), recargar())} />;

  if (!p.disponible)
    return (
      <OfertaPlegable clave={`plan.${area.area}`} titulo="Un plan para tu dinero">
        {(ahoraNo) => (
          <section className="hoja fin-plan" data-area="finanzas" aria-label="Elige un plan para tu dinero">
            <h2>Elige un plan para tu dinero</h2>
            <SinActualizar area={area} alActualizar={recargar} />
            {ahoraNo}
          </section>
        )}
      </OfertaPlegable>
    );

  if (!p.elegido || !p.lectura)
    return (
      <>
        <OfertaPlegable clave={`plan.${area.area}`} titulo="Un plan para tu dinero">
          {(ahoraNo) => (
            <section className="hoja fin-plan" data-area="finanzas" aria-label="Elige un plan para tu dinero">
              <h2>Elige un plan para tu dinero</h2>
              <p className="gris">Un plan dice cuánto de lo que ganas va a cada cosa. Es opcional y lo cambias o lo dejas cuando quieras.</p>
              <div className="acciones-registro">
                {escribe ? (
                  <button type="button" className="boton pri" onClick={() => setEligiendo("lista")}>
                    Ver planes
                  </button>
                ) : (
                  <p className="gris">Quien puede escribir en esta área puede elegir uno.</p>
                )}
                {ahoraNo}
              </div>
            </section>
          )}
        </OfertaPlegable>
        {selector}
      </>
    );

  return (
    <>
      <section className="hoja fin-plan" data-area="finanzas" aria-label={titulo(p.elegido.gasto)}>
        <CuerpoDelPlan titulo={titulo(p.elegido.gasto)} area={area} p={p} lectura={p.lectura} escribe={escribe} recargar={recargar} alCambiar={(paso) => setEligiendo(paso ?? "lista")} />
      </section>
      {selector}
    </>
  );
}

function Detalle({ l }: { l: Lectura }) {
  const a = l.ahorro;
  const ahorra = l.tipo !== "base_cero" && l.tipo !== "sobres";
  return (
    <div className="fin-plan-detalle">
      {l.tipo === "base_cero" && <p>Por asignar es tu ingreso del mes (recibido más lo que falta por llegar) menos la suma de tus topes y tu ahorro previsto. No usa lo que ya gastaste.</p>}
      {l.tipo === "sobres" && <p>Cada categoría con tope es un sobre. Van primero los que están por acabarse. Lo que no tiene tope se suma en «Sin sobre».</p>}
      {ahorra && (
        <ul className="fin-desglose">
          <li>
            <span>Pasaste a ahorro, inversión o retiro (neto)</span>
            <Mascara className="dinero" texto={dinero(a.traspasos)} />
          </li>
          {c(a.pagos_desde_ahorro) > 0 && (
            <li>
              <span>Ya restado: deuda pagada con tu ahorro</span>
              <Mascara className="dinero" texto={dinero(a.pagos_desde_ahorro)} />
            </li>
          )}
          <li>
            <span>Pagaste a tarjetas y préstamos</span>
            <Mascara className="dinero" texto={dinero(a.deuda.pagos)} />
          </li>
          <li>
            <span>Compraste con crédito este mes</span>
            <Mascara className="dinero" texto={dinero(a.deuda.compras_con_credito)} />
          </li>
          <li className="fin-desglose-total">
            <span>Deuda que bajó de verdad</span>
            <Mascara className="dinero" texto={dinero(a.deuda.bajo)} />
          </li>
        </ul>
      )}
      <p className="pie">
        {ahorra && "Lo que sacas de ahorro resta. Pagar la tarjeta de compras de este mismo mes no cuenta: esas compras ya fueron gasto. Una compra a meses cuenta completa el mes en que la haces."}
        {ahorra && a.sin_pareja > 0 && ` ${a.sin_pareja} ${a.sin_pareja === 1 ? "traspaso no se pudo emparejar" : "traspasos no se pudieron emparejar"} y no se cuentan.`}
        {l.sin_contar_otras_monedas && " Solo cuenta pesos: tus cuentas en dólares no se cuentan."}
        {l.ingreso.sin_ligar && " Registraste ingresos sin ligarlos a un ingreso recurrente: si alguno es el que esperabas, se cuenta dos veces."}
      </p>
    </div>
  );
}

const GASTO_DE: Record<string, string> = { necesidades: "necesidades", gustos: "gustos", vivir: "vivir", gastar: "gastos" };

/** Una parte del plan en un solo renglón: nombre, lo que queda a la derecha, la barra y «llevas de te toca». */
function Parte({ nombre, llevas, meta, ahorra, gasto, ritmo }: { nombre: string; llevas: number; meta: number | null; ahorra: boolean; gasto?: string; ritmo?: RitmoWeb | null }) {
  const { estado, pasado } = estadoDeParte({ llevas, meta, ahorra, gasto });
  const ancho = meta ? Math.min(100, Math.max(0, (llevas / meta) * 100)) : 0;
  return (
    <div className="fin-plan-parte">
      <div className="fin-plan-cab">
        <strong>{nombre}</strong>
        {estado && <Mascara className={pasado ? "neg" : undefined} texto={estado} />}
      </div>
      <span className="fila-pista" aria-hidden="true">
        <i className={pasado ? "pasada" : undefined} style={{ width: `${ancho}%` }} />
      </span>
      <p className="gris fin-plan-det">{meta === null ? <Mascara texto={`Llevas ${m(llevas)}`} /> : <Mascara texto={`${m(llevas)} de ${m(meta)}`} />}</p>
      <Ritmo ritmo={ritmo} />
    </div>
  );
}

const ingresoTexto = (i: Base["ingreso"]) => (c(i.esperado) > 0 ? ` (${dinero(i.recibido)} recibido, ${dinero(i.esperado)} por llegar)` : "");

function CuerpoDelPlan({ titulo, area, p, lectura: l, escribe, recargar, alCambiar }: { titulo: string; area: Area; p: Plan; lectura: Lectura; escribe: boolean; recargar: () => void; alCambiar: (paso?: "base_cero") => void }) {
  const [menu, setMenu] = useState(false);
  const [detalle, setDetalle] = useState(false);
  const [clasificando, setClasificando] = useState(false);
  const [poniendo, setPoniendo] = useState(false);
  const [dejando, setDejando] = useState(false);
  const [meses, setMeses] = useState(false);
  const porc = l.tipo === "paga_primero" || l.tipo === "base_cero" || l.tipo === "sobres" ? null : l;
  const topes = l.tipo === "base_cero" || l.tipo === "sobres" ? l : null;
  const sinClasificar = porc ? porc.categorias.filter((x) => x.clase === null) : [];
  const pc = porc?.por_clasificar ?? null;
  const hayPorClasificar = pc !== null && (c(pc.llevas) !== 0 || pc.categorias.length > 0);
  const todoEnCero = porc ? porc.renglones.every((r) => c(r.llevas) === 0) && !hayPorClasificar : l.tipo === "paga_primero" && l.cobros.length === 0;
  const opcion = (texto: string, f: () => void) => (
    <button type="button" className="boton" onClick={() => (setMenu(false), f())}>
      {texto}
    </button>
  );
  const ingreso = l.tipo === "paga_primero" ? null : (l as PorPorcentajes | Topes).ingreso;
  const sinIngreso = l.tipo === "paga_primero" ? false : (l as PorPorcentajes | Topes).sin_ingreso;
  const sobres = l.tipo === "sobres" ? l : null;
  // las formas solo se ofrecen cuando dicen algo: con ingreso y algo llevado, o de dos a cinco sobres (más no se lee)
  const ofrecidas: Forma[] = porc && !porc.sin_ingreso && !todoEnCero ? ["barras", "anillos", "plan_y_real"] : sobres && !sobres.sin_topes && sobres.sobres.length >= 2 && sobres.sobres.length <= 5 ? ["barras", "anillos"] : ["barras"];
  const [forma, elegirForma] = useForma(ofrecidas);
  const selectorDeForma = ofrecidas.length > 1 && <SelectorDeForma formas={ofrecidas} valor={forma} onChange={(f) => elegirForma(f as Forma)} />;
  const partes: PartePlan[] = porc
    ? porc.renglones.map((r) => ({ clave: r.clave, nombre: r.nombre, porcentaje: r.porcentaje, llevas: c(r.llevas), meta: r.meta === null ? null : c(r.meta), ahorra: ["ahorro", "deudas"].includes(r.clave), gasto: GASTO_DE[r.clave] ?? r.nombre.toLowerCase(), ritmo: r.ritmo }))
    : [];
  return (
    <>
      <div className="fin-plan-cabecera">
        <h2>{titulo}</h2>
        {ingreso && (
          <p className="fin-plan-ingreso">
            {sinIngreso ? "Anota tu ingreso del mes para ver cuánto te toca." : <Mascara texto={`Tu ingreso del mes: ${dinero(ingreso.base)}${ingresoTexto(ingreso)}`} />}
          </p>
        )}
        {l.tipo === "paga_primero" && <p className="fin-plan-ingreso">Apartas {l.regla.monto !== null ? <Mascara texto={`${dinero(l.regla.monto)} de cada ingreso`} /> : `${l.regla.porcentaje} % de cada ingreso`}.</p>}

        {selectorDeForma}
      </div>
      {porc && !todoEnCero && forma === "barras" && (
        <div className="fin-plan-partes">
          {partes.map((p) => (
            <Parte key={p.clave} nombre={rotulo(p)} llevas={p.llevas} meta={p.meta} ahorra={p.ahorra} {...(p.gasto ? { gasto: p.gasto } : {})} ritmo={p.ritmo} />
          ))}
        </div>
      )}
      {porc && !todoEnCero && forma === "anillos" && <Anillos partes={partes} porClasificar={pc ? c(pc.llevas) : 0} />}
      {porc && !todoEnCero && forma === "plan_y_real" && <PlanYReal partes={partes} porcentajes={porc.renglones.map((r) => r.porcentaje)} base={c(porc.ingreso.base)} porClasificar={pc ? c(pc.llevas) : 0} />}
      {porc && todoEnCero && <p className="gris">Aún no llevas nada este mes.</p>}

      {l.tipo === "paga_primero" &&
        (l.cobros.length === 0 ? (
          <p className="gris">Aún no cobras este mes.</p>
        ) : (
          <>
            {l.recordar && (
              <p className="fin-plan-recordar" role="status">
                <Mascara texto={`Cobraste ${dinero(l.recordar.importe)}: aparta ${dinero(l.recordar.apartar)}.`} /> Hazlo tú con un traspaso a tu ahorro.
              </p>
            )}
            <Parte nombre="Apartado este mes" llevas={c(l.apartado)} meta={c(l.apartar)} ahorra gasto="" />
          </>
        ))}

      {topes && topes.sin_topes && <p className="gris">Aún no pones topes a tus categorías.</p>}
      {l.tipo === "base_cero" && (!l.sin_topes || c(l.ahorro_previsto) > 0) && (
        <ul className="fin-desglose">
          <li>
            <span>Topes de tus categorías</span>
            <Mascara className="dinero" texto={conMenos(`-${dinero(l.topes)}`)} />
          </li>
          <li>
            <span>Ahorro previsto</span>
            <Mascara className="dinero" texto={conMenos(`-${dinero(l.ahorro_previsto)}`)} />
          </li>
          <li className="fin-desglose-total">
            <Mascara className={c(l.por_asignar) < 0 ? "neg" : undefined} texto={c(l.por_asignar) < 0 ? `Asignaste ${pesosM(-c(l.por_asignar))} de más` : c(l.por_asignar) === 0 ? "Todo asignado" : `Por asignar ${dinero(l.por_asignar)}`} />
          </li>
        </ul>
      )}
      {sobres && !sobres.sin_topes && (
        <>
          {forma === "anillos" ? (
            <Anillos partes={sobres.sobres.map((x) => ({ clave: x.categoria, nombre: x.nombre, llevas: c(x.gasto), meta: c(x.tope), ahorra: false, ritmo: x.ritmo }))} />
          ) : (
            <>
              <div className="fin-plan-partes">
                {sobres.sobres.slice(0, 5).map((x) => (
                  <Parte key={x.categoria} nombre={x.nombre} llevas={c(x.gasto)} meta={c(x.tope)} ahorra={false} ritmo={x.ritmo} />
                ))}
              </div>
              {sobres.sobres.length > 5 && (
                <details className="fin-plan-mas">
                  <summary>Ver {sobres.sobres.length - 5} más</summary>
                  {sobres.sobres.slice(5).map((x) => (
                    <Parte key={x.categoria} nombre={x.nombre} llevas={c(x.gasto)} meta={c(x.tope)} ahorra={false} ritmo={x.ritmo} />
                  ))}
                </details>
              )}
            </>
          )}
          {c(sobres.sin_sobre) !== 0 && (
            <p className="gris">
              Sin sobre: <Mascara texto={dinero(sobres.sin_sobre)} />
            </p>
          )}
        </>
      )}

      <div className="fin-plan-pie">
        {hayPorClasificar && pc && (
          <p className="fin-plan-clasificar">
            <strong>Por clasificar:</strong> <Mascara texto={dinero(pc.llevas)} />
            {c(pc.sin_categoria) !== 0 && (
              <>
                {" "}
                · Sin categoría: <Mascara texto={dinero(pc.sin_categoria)} />. <Link href={`/a/${area.area}/colecciones`}>Ver los movimientos</Link>
              </>
            )}
            {c(pc.llevas) > 0 && <span className="gris"> Mientras no lo clasifiques, se descuenta de lo que puedes gastar.</span>}
          </p>
        )}

        <div className="acciones-registro">
          {escribe && sinClasificar.length > 0 && (
            <button type="button" className="boton pri" onClick={() => setClasificando(true)}>
              Clasificar
            </button>
          )}
          {escribe && topes && topes.sin_topes && (
            <button type="button" className="boton pri" onClick={() => setPoniendo(true)}>
              Poner topes
            </button>
          )}
          {porc && (
            <button type="button" className="boton" onClick={() => setMeses(true)}>
              Ver meses anteriores
            </button>
          )}
          <button type="button" className="boton" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            Opciones
          </button>
        </div>
      </div>
      {menu && (
        <div className="fin-plan-menu">
          {escribe && porc && porc.categorias.length > 0 && sinClasificar.length === 0 && opcion("Cambiar clasificación", () => setClasificando(true))}
          {escribe && topes && !topes.sin_topes && opcion("Cambiar topes", () => setPoniendo(true))}
          {escribe && l.tipo === "base_cero" && opcion("Cambiar ahorro previsto", () => alCambiar("base_cero"))}
          {opcion(detalle ? "Ocultar cómo se calcula" : "Cómo se calcula", () => setDetalle(!detalle))}
          {escribe && opcion("Cambiar de plan", () => alCambiar())}
          {escribe && opcion("Dejar de usarlo", () => setDejando(true))}
        </div>
      )}
      {detalle && <Detalle l={l} />}
      {clasificando && porc && <Clasificar area={area} categorias={porc.categorias} alCerrar={() => setClasificando(false)} alGuardar={() => (setClasificando(false), recargar())} />}
      {poniendo && topes && <PonerTopes area={area} categorias={topes.categorias} alCerrar={() => setPoniendo(false)} alGuardar={() => (setPoniendo(false), recargar())} />}
      {meses && porc && <MesesAnteriores area={area.area} plan={NOMBRES[porc.tipo]} alCerrar={() => setMeses(false)} />}
      {dejando && <DejarElPlan area={area} version={p.version} alCerrar={() => setDejando(false)} alDejar={() => (setDejando(false), recargar())} />}
    </>
  );
}

const pesosM = (centavos: number) => m(centavos);

/** Un tope por categoría. Lo gastado el mes pasado se ve como sugerencia: nada se guarda hasta «Guardar». */
function PonerTopes({ area, categorias, alCerrar, alGuardar }: { area: Area; categorias: CategoriaTope[]; alCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const [valores, setValores] = useState<Record<string, string>>(() => Object.fromEntries(categorias.map((x) => [x.categoria, x.tope ? String(c(x.tope) / 100) : ""])));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const hayMesPasado = categorias.some((x) => c(x.mes_pasado) > 0 && !valores[x.categoria]);
  const actual = (x: CategoriaTope) => (x.tope ? c(x.tope) : null);
  const nuevo = (x: CategoriaTope): number | null | "mal" => {
    const v = (valores[x.categoria] ?? "").trim();
    if (v === "") return null;
    const cents = pesosToCents(v);
    return cents === null || cents <= 0 ? "mal" : cents;
  };
  const cambios = categorias.filter((x) => nuevo(x) !== actual(x));

  async function guardar() {
    const coleccion = area.colecciones.find((x) => x.clave === "categorias")?.coleccion;
    if (!coleccion) return;
    if (cambios.some((x) => nuevo(x) === "mal")) return setError("Escribe un monto en pesos mayor que cero, o déjalo vacío.");
    setOcupado(true);
    setError(null);
    try {
      for (const x of cambios) {
        const t = nuevo(x) as number | null;
        await accion("nucleo.cambiar_registro", { coleccion, registro: x.categoria, version: x.version, campos: { tope_mensual: t === null ? null : (valores[x.categoria] ?? "").trim() }, motivo: "tope puesto desde el plan", unidad: "pesos" });
      }
      avisar(cambios.length === 1 ? "Tope guardado" : `${cambios.length} topes guardados`);
      alGuardar();
    } catch (e) {
      setError(e instanceof ErrorDeAccion && e.codigo === "conflicto" ? "Alguien cambió una categoría a la vez. Vuelve a abrir la lista." : e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Topes por categoría" area="finanzas">
      <p className="gris">Cuánto quieres gastar al mes en cada una. Déjala vacía si no quieres tope.</p>
      {hayMesPasado && (
        <button type="button" className="boton" onClick={() => setValores({ ...valores, ...Object.fromEntries(categorias.filter((x) => c(x.mes_pasado) > 0 && !valores[x.categoria]).map((x) => [x.categoria, String(c(x.mes_pasado) / 100)])) })}>
          Usar lo del mes pasado
        </button>
      )}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <ul className="fin-plan-categorias">
        {categorias.map((x) => (
          <li key={x.categoria}>
            <Campo etiqueta={x.nombre} inputMode="decimal" autoComplete="off" placeholder="Sin tope" value={valores[x.categoria] ?? ""} onChange={(e) => setValores({ ...valores, [x.categoria]: e.target.value })} />
            {c(x.mes_pasado) > 0 && <p className="gris fin-plan-det">Mes pasado: <Mascara texto={dinero(x.mes_pasado)} /></p>}
          </li>
        ))}
      </ul>
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" disabled={ocupado || cambios.length === 0} onClick={() => void guardar()}>
          Guardar
        </button>
      </div>
    </Dialogo>
  );
}

function DejarElPlan({ area, version, alCerrar, alDejar }: { area: Area; version: number | null; alCerrar: () => void; alDejar: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const avisar = useAviso();
  async function dejar() {
    setOcupado(true);
    try {
      await accion("finanzas.elegir_plan", { area: area.area, plan: "ninguno", ...(version ? { version } : {}), motivo: MOTIVO });
      avisar("Dejaste el plan. Tus movimientos, categorías y metas siguen igual.");
      alDejar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo dejar el plan.");
      setOcupado(false);
    }
  }
  return <Confirmar abierto titulo="¿Dejar de usar el plan?" texto="No se borra nada: tus movimientos, categorías, topes y metas siguen igual. Puedes elegir otro plan cuando quieras." accion="Sí, dejarlo" ocupado={ocupado} onConfirmar={() => void dejar()} onCerrar={alCerrar} />;
}

/** Los planes, uno por uno, con una frase y para quién conviene. «A tu medida» y «Págate primero» piden sus números. */
function Selector({ area, plan, pasoInicial, alCerrar, alElegir }: { area: Area; plan: Plan; pasoInicial: Tipo | null; alCerrar: () => void; alElegir: () => void }) {
  const avisar = useAviso();
  const [paso, setPaso] = useState<Tipo | null>(pasoInicial);
  const [ahorro, setAhorro] = useState(plan.elegido?.ahorro_previsto ? String(c(plan.elegido.ahorro_previsto) / 100) : "");
  const [medida, setMedida] = useState(plan.elegido?.porcentajes?.map(String) ?? ["50", "30", "20"]);
  const [como, setComo] = useState<"porcentaje" | "monto">("porcentaje");
  const [cuanto, setCuanto] = useState("10");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const suma = medida.reduce((a, x) => a + (Number(x) || 0), 0);

  async function elegir(tipo: Tipo, extra: Record<string, unknown> = {}) {
    setOcupado(true);
    setError(null);
    try {
      await accion("finanzas.elegir_plan", { area: area.area, plan: tipo, ...extra, ...(plan.version ? { version: plan.version } : {}), motivo: MOTIVO });
      avisar(`Elegiste el plan ${NOMBRES[tipo]}`);
      alElegir();
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo elegir el plan.");
      setOcupado(false);
    }
  }
  const guardarMedida = () => {
    const nums = medida.map(Number);
    if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 100)) return setError("Escribe tres números enteros de 0 a 100.");
    if (suma !== 100) return setError(`Suman ${suma}: tienen que sumar 100.`);
    void elegir("a_tu_medida", { porcentajes: nums });
  };
  const guardarApartar = () => void elegir("paga_primero", { apartar: como === "porcentaje" ? { porcentaje: Number(cuanto) } : { monto: cuanto.trim() } });
  const guardarBaseCero = () => void elegir("base_cero", ahorro.trim() ? { ahorro_previsto: ahorro.trim() } : {});
  const etiquetas = ["Necesidades (%)", "Gustos (%)", "Ahorro y deudas (%)"];

  let contenido: ReactNode;
  if (paso === "a_tu_medida")
    contenido = (
      <form className="formulario" noValidate onSubmit={(e) => (e.preventDefault(), guardarMedida())}>
        {etiquetas.map((t, i) => (
          <Campo key={t} etiqueta={t} inputMode="numeric" autoComplete="off" value={medida[i]} onChange={(e) => setMedida(medida.map((x, j) => (j === i ? e.target.value : x)))} />
        ))}
        <p className={suma === 100 ? "gris" : "neg"}>Suman {suma} de 100.</p>
        <div className="acciones">
          <button type="button" className="boton" onClick={() => setPaso(null)}>
            Atrás
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            Elegir
          </button>
        </div>
      </form>
    );
  else if (paso === "base_cero")
    contenido = (
      <form className="formulario" noValidate onSubmit={(e) => (e.preventDefault(), guardarBaseCero())}>
        <Campo etiqueta="Ahorro previsto del mes (pesos, opcional)" inputMode="decimal" autoComplete="off" value={ahorro} onChange={(e) => setAhorro(e.target.value)} />
        <div className="acciones">
          <button type="button" className="boton" onClick={() => (pasoInicial ? alCerrar() : setPaso(null))}>
            Atrás
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            Elegir
          </button>
        </div>
      </form>
    );
  else if (paso === "paga_primero")
    contenido = (
      <form className="formulario" noValidate onSubmit={(e) => (e.preventDefault(), guardarApartar())}>
        <div className="fin-plan-como" role="group" aria-label="Cómo apartar">
          <button type="button" className="boton" aria-pressed={como === "porcentaje"} onClick={() => setComo("porcentaje")}>
            Un porcentaje
          </button>
          <button type="button" className="boton" aria-pressed={como === "monto"} onClick={() => setComo("monto")}>
            Un monto fijo
          </button>
        </div>
        <Campo etiqueta={como === "porcentaje" ? "Porcentaje de cada ingreso" : "Pesos de cada ingreso"} inputMode="decimal" autoComplete="off" value={cuanto} onChange={(e) => setCuanto(e.target.value)} />
        <div className="acciones">
          <button type="button" className="boton" onClick={() => setPaso(null)}>
            Atrás
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            Elegir
          </button>
        </div>
      </form>
    );
  else
    contenido = (
      <ul className="fin-plan-opciones">
        {OPCIONES.map((o) => {
          const es = plan.elegido?.gasto === o.tipo;
          return (
            <li key={o.tipo}>
              <button type="button" className="fin-plan-fila" disabled={ocupado} aria-current={es ? "true" : undefined} onClick={() => (o.tipo === "a_tu_medida" || o.tipo === "paga_primero" || o.tipo === "base_cero" ? (setError(null), setPaso(o.tipo)) : void elegir(o.tipo))}>
                <strong>
                  {NOMBRES[o.tipo]}
                  {es && <span className="fin-plan-marca"> · Tu plan</span>}
                </strong>
                <span>{o.frase}</span>
                <span className="gris">{o.conviene}</span>
              </button>
            </li>
          );
        })}
      </ul>
    );
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={plan.elegido ? "Cambiar de plan" : "Planes para tu dinero"} area="finanzas">
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      {contenido}
      {!paso && (
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cerrar
          </button>
        </div>
      )}
    </Dialogo>
  );
}

/** Cada categoría de gasto, «Necesidad» o «Gusto». Lo que sugiere el nombre se marca como sugerencia y nada se guarda hasta «Guardar». */
function Clasificar({ area, categorias, alCerrar, alGuardar }: { area: Area; categorias: Categoria[]; alCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const [elegidas, setElegidas] = useState<Record<string, "necesidad" | "gusto">>(() => Object.fromEntries(categorias.filter((x) => x.clase).map((x) => [x.categoria, x.clase!])));
  const [ocupado, setOcupado] = useState(false);
  const cambios = categorias.filter((x) => elegidas[x.categoria] && elegidas[x.categoria] !== x.clase);
  const hayDeNombre = categorias.some((x) => x.clase === null && x.sugerencia);
  const orden = [...categorias].sort((a, b) => Number(a.clase !== null) - Number(b.clase !== null));

  async function guardar() {
    const coleccion = area.colecciones.find((x) => x.clave === "categorias")?.coleccion;
    if (!coleccion) return;
    setOcupado(true);
    try {
      for (const x of cambios) {
        const clase = elegidas[x.categoria]!;
        await accion("nucleo.cambiar_registro", { coleccion, registro: x.categoria, version: x.version, campos: { necesidad: clase === "necesidad", ...(x.grupo_libre ? { grupo: clase === "necesidad" ? "Necesidades" : "Gustos" } : {}) }, motivo: "categoría clasificada desde el plan", unidad: "pesos" });
      }
      avisar(cambios.length === 1 ? "Categoría guardada" : `${cambios.length} categorías guardadas`);
      alGuardar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion && e.codigo === "conflicto" ? "Alguien cambió una categoría a la vez. Vuelve a abrir la lista." : e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Clasificar categorías" area="finanzas">
      <p className="gris">Elige si cada categoría es una necesidad o un gusto. Puedes cambiarla después.</p>
      {hayDeNombre && (
        <button type="button" className="boton" onClick={() => setElegidas({ ...elegidas, ...Object.fromEntries(categorias.filter((x) => x.clase === null && x.sugerencia).map((x) => [x.categoria, x.sugerencia!])) })}>
          Usar las sugerencias
        </button>
      )}
      <ul className="fin-plan-categorias">
        {orden.map((x) => (
          <li key={x.categoria}>
            <div className="fin-renglon">
              <strong>{x.nombre}</strong>
              <Mascara className="fin-cifra" texto={dinero(x.gasto_mes)} />
            </div>
            <div className="fin-plan-como" role="group" aria-label={`Clase de ${x.nombre}`}>
              {(["necesidad", "gusto"] as const).map((k) => (
                <button key={k} type="button" className="boton" aria-pressed={elegidas[x.categoria] === k} onClick={() => setElegidas({ ...elegidas, [x.categoria]: k })}>
                  {k === "necesidad" ? "Necesidad" : "Gusto"}
                  {x.clase === null && x.sugerencia === k && !elegidas[x.categoria] ? " (sugerida)" : ""}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" disabled={ocupado || cambios.length === 0} onClick={() => void guardar()}>
          Guardar
        </button>
      </div>
    </Dialogo>
  );
}
