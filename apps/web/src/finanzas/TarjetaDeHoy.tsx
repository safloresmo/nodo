import { pesosToCents } from "@nodo/core";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useAccion } from "../lib/api.ts";
import { pesosEnteros } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { type Area, useAreas } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { LogoDeMarca } from "../ui/LogoDeMarca.tsx";
import { colorDeCuenta, legibleConBlanco } from "./color-de-cuenta.ts";
import { Gasto } from "./Gasto.tsx";
import "./tarjeta-de-hoy.css";

interface Tarjeta {
  cuenta: string;
  nombre: string;
  clase: string;
  moneda: string;
  terminacion: string | null;
  logo: string | null;
  estado: "mejor" | "sirve" | "evitar" | "descartada" | "faltan_datos" | "otra_moneda" | "debito";
  descarte: ("limite" | "vencido")[];
  faltan: ("dia_corte" | "dia_pago" | "limite")[];
  corte: string | null;
  corte_anterior: string | null;
  dias_al_corte: number | null;
  fecha_pago: string | null;
  dias: number | null;
  debe: string | null;
  limite: string | null;
  uso_pct: number | null;
  uso_con_compra_pct: number | null;
  libres: string | null;
}
interface Respuesta {
  hoy: string;
  monto: string;
  veredicto: "credito" | "debito" | "no_alcanza" | "sin_credito";
  motivo: "deuda_alta" | "sin_libre" | "descartadas" | "sin_debito" | null;
  recomendada: string | null;
  deuda_tarjetas: string;
  ingreso_mensual: string;
  sin_ingresos: boolean;
  libre: string;
  proximo_ingreso: { concepto: string; fecha: string } | null;
  hasta: string;
  sin_contar_otras_monedas: boolean;
  tarjetas: Tarjeta[];
}

/** Una tarjeta que corta hace menos de estos días «acaba de cortar». */
const DIAS_DE_RECIEN_CORTADA = 3;
const NOMBRE_DE_FALTA = { dia_corte: "el día de corte", dia_pago: "el día de pago", limite: "el límite" } as const;

const cents = (monto: string | null) => pesosToCents(monto ?? "") ?? 0;
const dinero = (monto: string | null) => pesosEnteros(cents(monto));
const parte = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-MX", { ...o, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const largo = (iso: string) => parte(iso, { day: "numeric", month: "long" });
/** «domingo 20», con el mes si no es el de hoy. */
const diaSemana = (iso: string, hoy: string) => parte(iso, iso.slice(0, 7) === hoy.slice(0, 7) ? { weekday: "long", day: "numeric" } : { weekday: "long", day: "numeric", month: "long" });
const dias = (n: number) => (n === 1 ? "1 día" : `${n} días`);

function Tarjeta({ t }: { t: Tarjeta }) {
  const color = colorDeCuenta({ nombre: t.nombre, clase: t.clase, logo: t.logo });
  return (
    <div className={`tarjeta-cuenta${color ? "" : " sin-marca"}`} style={color ? ({ "--tarjeta": legibleConBlanco(color) } as CSSProperties) : undefined}>
      <div className="tarjeta-arriba">
        {t.logo && <LogoDeMarca clave={t.logo} nombre={t.nombre} {...(color ? { tema: "oscuro" as const } : {})} />}
        <span className="tarjeta-nombre">{t.nombre}</span>
      </div>
      <div className="medio">
        <svg className="chip" viewBox="0 0 38 28" aria-hidden="true">
          <rect x=".5" y=".5" width="37" height="27" rx="5" />
          <path d="M1 10H12M1 18H12M26 10H37M26 18H37M12 1V27M26 1V27M12 14H26" fill="none" />
        </svg>
        <svg className="ondas" viewBox="0 0 22 22" aria-hidden="true">
          <path d="M5 7.5C6.5 9.6 6.5 12.4 5 14.5M9.5 5C12.2 8.6 12.2 13.4 9.5 17M14 2.5C17.8 7.6 17.8 14.4 14 19.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </div>
      <div className="tarjeta-pie">
        <span>{t.clase === "credito" ? "Crédito" : "Débito"}</span>
        {t.terminacion && <span className="numero" aria-label={`Terminación ${t.terminacion}`}>•••• {t.terminacion}</span>}
      </div>
    </div>
  );
}

function razones(r: Respuesta, t: Tarjeta | undefined, monto: number): string[] {
  const m = (c: number) => pesosEnteros(c);
  const libre = cents(r.libre);
  const sinNada = [
    ...(r.sin_ingresos ? ["No sé cuánto te entra al mes: faltan ingresos recurrentes en pesos, así que no comparé tu deuda con tu ingreso."] : []),
    ...(r.sin_contar_otras_monedas ? ["Las cuentas en otra moneda no se comparan."] : []),
  ];
  const libres = `Tienes ${m(libre)} libres${monto ? (monto <= libre ? `. Si gastas ${m(monto)}, te quedan ${m(libre - monto)} hasta el ${largo(r.hasta)}` : `, y la compra es de ${m(monto)}`) : ""}.`;
  const espera = r.proximo_ingreso ? [`Si puedes esperar, el ${largo(r.proximo_ingreso.fecha)} te entra «${r.proximo_ingreso.concepto}» y la compra pesa menos.`] : [];
  if (r.veredicto === "credito" && t) {
    const debe = cents(t.debe);
    const corte = t.corte_anterior! < r.hoy && t.dias_al_corte !== 0 ? `Cortó el ${diaSemana(t.corte_anterior!, r.hoy)}. Lo de hoy entra hasta el corte del ${largo(t.corte!)}.` : `Corta hoy. Lo de hoy entra a ese corte.`;
    const deuda = `${debe ? `Debes ${m(debe)} ahí.` : "No debes nada ahí."}${monto ? ` Con esta compra serían ${m(debe + monto)} de un límite de ${m(cents(t.limite))}.` : ` Tu límite es de ${m(cents(t.limite))}.`}`;
    return [corte, deuda, `Tienes ${m(libre)} libres en débito${monto ? ", así que la puedes pagar completa" : ""}.`, ...sinNada];
  }
  const aviso = (x: Tarjeta) => (x.estado === "descartada" ? `${x.nombre}: ${x.descarte.includes("vencido") ? "tiene un pago vencido." : `con la compra usarías el ${x.uso_con_compra_pct} % de su límite.`}` : x.estado === "faltan_datos" ? `${x.nombre}: faltan datos para compararla.` : null);
  if (r.motivo === "deuda_alta") return [`Debes ${m(cents(r.deuda_tarjetas))} en tus tarjetas y al mes te entran ${m(cents(r.ingreso_mensual))}.`, libres, ...espera, ...sinNada];
  if (r.motivo === "sin_libre") return [libres, "La compra no cabe en lo que tienes libre después de lo que ya vence: usar crédito solo la dejaría para después.", ...espera, ...sinNada];
  return [...r.tarjetas.map(aviso).filter((x): x is string => x !== null), libres, ...sinNada];
}

function titulo(r: Respuesta, t: Tarjeta | undefined): { dicho: string; gris: string } {
  if (r.veredicto === "credito" && t) return { dicho: `Hoy conviene ${t.nombre}`, gris: `Pagas hasta el ${largo(t.fecha_pago!)}: ${dias(t.dias!)} sin intereses, si ese día pagas todo.` };
  if (r.veredicto === "debito") return { dicho: `Hoy mejor con débito${r.proximo_ingreso ? ", o espera al próximo ingreso" : ""}`, gris: r.motivo === "deuda_alta" ? "Tus tarjetas ya deben casi lo que te entra en un mes." : "Ninguna de tus tarjetas de crédito conviene para esta compra hoy." };
  const porque = { sin_libre: "La compra es más de lo que tienes libre.", deuda_alta: "Debes mucho en tarjetas y tu débito no cubre la compra.", descartadas: "Ninguna tarjeta conviene y tu débito no cubre la compra.", sin_debito: "Ninguna tarjeta de crédito conviene y no tienes una cuenta de débito." } as const;
  return { dicho: "Hoy no alcanza", gris: `${porque[r.motivo ?? "sin_libre"]} No uses crédito para cubrirla.` };
}

function Fila({ t, r, area }: { t: Tarjeta; r: Respuesta; area: string }) {
  const credito = t.clase === "credito";
  const pocoDespuesDeCortar = t.corte_anterior && r.hoy > t.corte_anterior && (Date.parse(`${r.hoy}T00:00:00Z`) - Date.parse(`${t.corte_anterior}T00:00:00Z`)) / 86_400_000 <= DIAS_DE_RECIEN_CORTADA;
  let etiqueta = "";
  let chica = "";
  let tono = "";
  if (t.estado === "mejor") (etiqueta = "La mejor para hoy"), (tono = "si");
  else if (t.estado === "sirve") etiqueta = "También sirve";
  else if (t.estado === "evitar") etiqueta = r.veredicto === "no_alcanza" ? "Hoy no" : "Solo si es urgente";
  else if (t.estado === "descartada") (etiqueta = "Hoy no"), (tono = "no");
  else if (t.estado === "faltan_datos") etiqueta = "Faltan datos";
  else if (t.estado === "otra_moneda") etiqueta = "Otra moneda";
  else etiqueta = cents(t.libres) >= cents(r.monto) ? "Siempre es buena opción" : "Hoy no";
  if (t.estado === "faltan_datos") chica = `${t.faltan.length > 1 ? "Faltan" : "Falta"} ${new Intl.ListFormat("es", { type: "conjunction" }).format(t.faltan.map((f) => NOMBRE_DE_FALTA[f]))}.`;
  else if (t.estado === "otra_moneda") chica = `Solo comparo cuentas en pesos (${t.moneda}).`;
  else if (!credito) chica = "Sale hoy de tu cuenta y no queda nada por pagar.";
  else if (t.estado === "descartada") chica = t.descarte.includes("vencido") ? "Tiene un pago vencido. Págalo primero." : `${(t.uso_pct ?? 0) >= 80 ? `Ya usas el ${t.uso_pct} %` : `Con la compra usarías el ${t.uso_con_compra_pct} %`} de su límite. Primero bájala.`;
  else chica = `${dias(t.dias!)} para pagar${t.estado === "evitar" ? ", pero suma a lo que ya debes" : pocoDespuesDeCortar ? ". Acaba de cortar" : `. Corta el ${diaSemana(t.corte!, r.hoy)}`}.`;
  return (
    <article>
      <Tarjeta t={t} />
      <p className={`veredicto ${tono}`}>{etiqueta}</p>
      <p className="chica">{chica}</p>
      {t.estado === "faltan_datos" && (
        <Link className="enlace-texto" href={`/a/${area}/colecciones`}>
          Completar datos
        </Link>
      )}
      {credito && t.limite && (
        <div>
          <p className="debe">
            <span>Debes</span>
            <b className="num"><Mascara texto={`${dinero(t.debe)} de ${dinero(t.limite)}`} /></b>
          </p>
          <div className="barra fina" role="img" aria-label={`Usas el ${t.uso_pct} % del límite`}>
            <i style={{ width: `${Math.min(100, t.uso_pct ?? 0)}%`, ...((t.uso_pct ?? 0) >= 80 ? { background: "var(--rojo)" } : {}) }} />
          </div>
        </div>
      )}
      {!credito && (
        <div>
          <p className="debe">
            <span>Libres</span>
            <b className="num"><Mascara texto={dinero(t.libres)} /></b>
          </p>
        </div>
      )}
    </article>
  );
}

function Contenido({ r, area, anotar }: { r: Respuesta; area: Area; anotar: (cuenta: string | null) => void }) {
  const monto = cents(r.monto);
  const recomendada = r.tarjetas.find((t) => t.cuenta === r.recomendada);
  const { dicho, gris } = titulo(r, recomendada);
  const debitos = r.tarjetas.filter((t) => t.clase !== "credito");
  const deDebito = debitos.find((t) => cents(t.libres) >= monto) ?? debitos[0];
  const conFecha = r.tarjetas.filter((t) => t.fecha_pago && t.estado !== "descartada" && t.estado !== "faltan_datos");
  const maximo = Math.max(1, ...conFecha.map((t) => t.dias ?? 0));
  const lineas = [...debitos.filter((t) => t === deDebito).map((t) => ({ t, dias: 0 })), ...conFecha.map((t) => ({ t, dias: t.dias! })).sort((a, b) => a.dias - b.dias)];
  if (r.veredicto === "sin_credito") {
    return (
      <section className="hoja" data-area="finanzas">
        <p className="dicho">No tienes tarjetas de crédito en esta área</p>
        <p className="gris">Cuando añadas una cuenta de clase «crédito» con su día de corte, su día de pago y su límite, aquí verás cuál conviene usar cada día.</p>
        <Link className="enlace-texto" href={`/a/${area.area}/colecciones`}>Añadir una tarjeta</Link>
      </section>
    );
  }
  return (
    <div className="doce">
      <section className="hoja" style={{ "--n": 7 } as CSSProperties} data-area="finanzas">
        <div className={`hoy-tarjeta${recomendada ? "" : " sin-tarjeta"}`}>
          {recomendada && <Tarjeta t={recomendada} />}
          <div className="texto">
            <p className="dicho" role="status">{dicho}</p>
            <p className="gris">{gris}</p>
          </div>
          <ul className="razones">
            {razones(r, recomendada, monto).map((x) => (
              <li key={x}><Mascara texto={x} /></li>
            ))}
          </ul>
          {(recomendada || (r.veredicto !== "credito" && deDebito)) && (
            <div className="botones">
              {recomendada && (
                <button type="button" className="boton pri" onClick={() => anotar(recomendada.cuenta)}>
                  {r.veredicto === "debito" ? "Anotar con débito" : "Anotar el gasto"}
                </button>
              )}
              {r.veredicto === "credito" && deDebito && (
                <button type="button" className="boton" onClick={() => anotar(deDebito.cuenta)}>
                  Mejor con débito
                </button>
              )}
            </div>
          )}
        </div>
      </section>
      <section className="hoja" style={{ "--n": 5 } as CSSProperties} data-area="finanzas">
        <h2>
          Cuándo saldría el dinero <span>si compras hoy</span>
        </h2>
        <div className="linea-pagos">
          {lineas.map(({ t, dias: d }) => {
            const c = colorDeCuenta({ nombre: t.nombre, clase: t.clase, logo: t.logo });
            return (
              <div className="fila-pago" key={t.cuenta}>
                <p>
                  {t.nombre}
                  <span>{d === 0 ? "hoy mismo" : `${largo(t.fecha_pago!)}, ${dias(d)}`}</span>
                </p>
                <div className="pista">
                  <i style={{ width: `${(d / maximo) * 100}%`, "--c": c ? legibleConBlanco(c) : "var(--acento)" } as CSSProperties} />
                  {d > 0 && t.dias_al_corte! >= 0 && <s style={{ left: `${Math.min(100, (t.dias_al_corte! / maximo) * 100)}%` }} />}
                </div>
              </div>
            );
          })}
          <p className="chica">La raya vertical es el corte. Pagar después no lo hace más barato: solo te da tiempo.</p>
        </div>
      </section>
      <section className="hoja" style={{ "--n": 12 } as CSSProperties} data-area="finanzas">
        <h2>Tus tarjetas hoy</h2>
        <div className="mis-tarjetas">
          {r.tarjetas.map((t) => (
            <Fila key={t.cuenta} t={t} r={r} area={area.area} />
          ))}
        </div>
      </section>
    </div>
  );
}

/** «Qué tarjeta usar hoy»: la de crédito con más días para pagar, o débito si conviene, con el porqué. Solo lee: anotar el gasto abre la hoja de siempre. */
export function TarjetaDeHoy({ areaId }: { areaId: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!area || area.modulo !== "finanzas") {
    return (
      <div className="pagina">
        <div className="estado">
          <p>Esta área no existe, no es de Finanzas o no tienes acceso a ella.</p>
        </div>
      </div>
    );
  }
  return <Pagina area={area} />;
}

function Pagina({ area }: { area: Area }) {
  const avisar = useAviso();
  const [texto, setTexto] = useState("");
  const [pedido, setPedido] = useState("");
  const [anotando, setAnotando] = useState<string | null>(null);
  useEffect(() => {
    const espera = setTimeout(() => setPedido(texto), 300);
    return () => clearTimeout(espera);
  }, [texto]);
  const centavos = pesosToCents(pedido.replace(/[$,\s]/g, ""));
  const lectura = useAccion<Respuesta>("finanzas.que_tarjeta", { area: area.area, ...(centavos && centavos > 0 ? { monto: pedido.replace(/[$,\s]/g, "") } : {}) });
  // al cambiar el monto se sigue viendo lo anterior hasta que llega lo nuevo
  const ultima = useRef<Respuesta | undefined>(undefined);
  if (lectura.datos) ultima.current = lectura.datos;
  const vista = { ...lectura, datos: lectura.datos ?? ultima.current };
  const r = vista.datos;
  const montoDeLaHoja = r ? cents(r.monto) : 0;
  return (
    <div className="pagina tarjeta-de-hoy">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Qué tarjeta usar hoy</h1>
        <div className="cuanto-campo">
          <label htmlFor="cuanto-gastar">¿Cuánto vas a gastar?</label>
          <input id="cuanto-gastar" inputMode="decimal" autoComplete="off" placeholder="$0" value={texto} onChange={(e) => setTexto(e.target.value)} />
        </div>
      </div>
      <Cargable lectura={vista} que="tus tarjetas">
        {(datos) => <Contenido r={datos} area={area} anotar={setAnotando} />}
      </Cargable>
      {anotando && r && (
        <Gasto
          area={area}
          desde={{ clase: "gasto", monto: montoDeLaHoja || null, concepto: null, cuenta: anotando, cuentaDudosa: false, categoria: null, fecha: null, dudas: [] }}
          alCerrar={() => setAnotando(null)}
          alGuardar={() => {
            setAnotando(null);
            lectura.recargar();
            avisar("Gasto anotado");
          }}
        />
      )}
    </div>
  );
}
