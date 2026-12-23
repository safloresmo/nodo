import { CostosEnPortada } from "../dinero/LoQueTeCuesta.tsx";
import { MasDeFinanzas } from "./MasDeFinanzas.tsx";
import { Link } from "wouter";
import { pesosToCents } from "@nodo/core";
import { useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { conMenos, diaMes, hoyLocal, masDias, pesos } from "../lib/formato.ts";
import { useOculto } from "../lib/useOculto.ts";
import { Mascara } from "../lib/Mascara.tsx";
import type { Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { dinero as sinCentavos, m } from "./FormasDelPlan.tsx";
import { diasDeTira } from "./dibujos.ts";
import { PlanDeDinero } from "./PlanDeDinero.tsx";
import "./finanzas.css";
import "./portada.css";

interface Renglon {
  tipo: "cargo_fijo" | "pago" | "tarjeta" | "meta";
  concepto: string;
  fecha: string | null;
  monto: string;
}
interface Conviene {
  plan: string;
  hasta: string;
  dias: number;
  dias_mes: number;
  base: string;
  apartar: string;
  gasto: string;
  cargos: string;
  queda: string;
  monto: string;
  por_dia: string;
  limitado: boolean;
  ahorro: { meta: string; llevas: string; falta: string };
}
interface Puedes {
  hasta: string;
  proximo_ingreso: { concepto: string; fecha: string } | null;
  dias: number;
  disponible: string;
  ahorro: string;
  restas: Renglon[];
  puedes: string;
  faltarian: string;
  por_juntar: string;
  por_dia: string | null;
  sin_contar_otras_monedas: boolean;
  proximo_pago: { fecha: string; monto: string; conceptos: string[] } | null;
  conviene: Conviene | null;
}

const dinero = (monto: string) => pesos(pesosToCents(monto) ?? 0);
const centavos = (monto: string) => pesosToCents(monto) ?? 0;
/** Último día del mes de una fecha. */
const finDelMes = (iso: string) => {
  const [anio, mes] = iso.split("-");
  const ultimo = new Date(Date.UTC(Number(anio), Number(mes), 0)).getUTCDate();
  return `${anio}-${mes}-${String(ultimo).padStart(2, "0")}`;
};
const menos = (monto: string) => (centavos(monto) === 0 ? sinCentavos(monto) : conMenos(`-${sinCentavos(monto)}`));

/** De hoy al último pago que se resta: una barra por día; baja cuando cae un pago y la última es la cifra de arriba. */
function TiraDeDias({ p }: { p: Puedes }) {
  const oculto = useOculto();
  const hoy = hoyLocal();
  const base = centavos(p.disponible);
  if (base <= 0 || p.restas.length === 0) return null;
  const dias = diasDeTira(base, p.restas.map((r) => ({ concepto: r.concepto, fecha: r.fecha, monto: centavos(r.monto) })), hoy);
  const pagos = dias.flatMap((d) => d.pagos.map((x) => ({ ...x, fecha: d.fecha })));
  const sinFecha = p.restas.filter((r) => !r.fecha);
  const minimo = Math.min(...dias.map((d) => d.queda));
  const piso = Math.min(minimo, base) - (base - Math.min(minimo, base)) * 0.6;
  const rango = Math.max(base - piso, 1);
  const alto = (v: number) => (oculto ? 55 : Math.max(4, Math.min(100, ((v - piso) / rango) * 100)));
  const cobro = p.proximo_ingreso?.fecha;
  const poca = dias.length <= 16;
  return (
    <div className="fin-tira" role="group" aria-label="Lo que te queda libre, día por día">
      <div className="fin-tira-dias" style={{ gridTemplateColumns: `repeat(${dias.length}, minmax(0, ${poca ? 44 : 22}px))` }}>
        {dias.map((d, i) => (
          <div key={d.fecha} className={`fin-dia${d.pagos.length ? " pago" : ""}${d.queda < 0 ? " neg" : ""}${d.fecha === cobro ? " cobro" : ""}`} title={`${diaMes(d.fecha)}${d.pagos.length ? `: ${d.pagos.map((x) => x.concepto).join(", ")}` : ""}`}>
            <span className="fin-dia-barra" style={{ height: `${alto(d.queda)}%` }} />
            <span className="fin-dia-marca" />
            <span className="fin-dia-n" aria-hidden="true">{i === 0 ? "hoy" : poca || d.pagos.length || d.fecha === cobro || i === dias.length - 1 ? Number(d.fecha.slice(8)) : ""}</span>
          </div>
        ))}
      </div>
      <ul className="fin-tira-pagos">
        {pagos.map((r, i) => (
          <li key={`${r.concepto}-${i}`}>
            <time dateTime={r.fecha}>{diaMes(r.fecha)}</time>
            <span>{r.concepto}</span>
            <Mascara className="dinero" texto={conMenos(`-${m(r.monto)}`)} />
          </li>
        ))}
        {sinFecha.map((r, i) => (
          <li key={`s-${i}`}>
            <time>desde hoy</time>
            <span>{r.tipo === "meta" ? `Apartado para ${r.concepto}` : r.concepto}</span>
            <Mascara className="dinero" texto={conMenos(`-${sinCentavos(r.monto)}`)} />
          </li>
        ))}
      </ul>
      <p className="pie">
        {cobro && <>Tu próximo ingreso cae el {diaMes(cobro)}. </>}
        Al {diaMes(dias.at(-1)!.fecha)} te quedan <Mascara texto={dinero2(dias.at(-1)!.queda)} /> libres; lo más bajo fue <Mascara texto={dinero2(minimo)} />. Las barras no empiezan en cero: así se ve cada pago.
      </p>
    </div>
  );
}
const dinero2 = (v: number) => (v < 0 ? `−${m(-v)}` : m(v));

/** Lo que conviene gastar para cumplir el plan, o lo que hay libre si todavía no hay plan. Solo lectura. */
export function PuedesGastar({ areaId }: { areaId: string }) {
  const lectura = useAccion<{ puedes_gastar: Puedes | null }>("finanzas.resumen", { area: areaId, campos: ["puedes_gastar"] });
  const [abierto, setAbierto] = useState(false);
  const p = lectura.datos?.puedes_gastar;
  if (!p || (p.disponible === "0.00" && p.ahorro === "0.00" && p.restas.length === 0)) return null;
  const falta = centavos(p.faltarian);
  const conAhorro = centavos(p.ahorro) > 0;
  const porJuntar = centavos(p.por_juntar);
  const enTarjetas = p.restas.filter((r) => r.tipo === "tarjeta" || r.tipo === "pago").reduce((a, r) => a + centavos(r.monto), 0);
  const c = falta > 0 ? null : p.conviene;
  const queda = c ? centavos(c.queda) : 0;
  const pasado = c !== null && queda < 0;
  const limite = p.proximo_ingreso ? "tu próximo pago" : "fin de mes";
  const hasta = p.proximo_ingreso ? `${p.proximo_ingreso.concepto}, ${diaMes(p.proximo_ingreso.fecha)}` : diaMes(p.hasta);
  const restas = [...p.restas].sort((a, b) => (a.fecha ?? "9999") < (b.fecha ?? "9999") ? -1 : (a.fecha ?? "9999") > (b.fecha ?? "9999") ? 1 : 0);
  const titulo = falta > 0
    ? `Puedes gastar hasta ${p.proximo_ingreso ? "tu próximo ingreso" : "fin de mes"}`
    : pasado
      ? "Este mes ya te pasaste de tu plan"
      : c
        ? `Te conviene gastar hasta el ${diaMes(c.hasta)}`
        : `Tienes libre hasta ${p.proximo_ingreso ? "tu próximo ingreso" : "fin de mes"}`;
  const sinAsignar = c && c.plan === "base_cero" ? centavos(c.base) - centavos(c.apartar) - centavos(c.gasto) - centavos(c.cargos) - queda : 0;
  return (
    <section className="hoja fin-puedes" data-area="finanzas" aria-label="Cuánto te conviene gastar">
      <p className="fin-puedes-titulo">{titulo}</p>
      {falta > 0 ? (
        <p className="fin-puedes-cifra neg">
          Te faltarían <Mascara texto={sinCentavos(p.faltarian)} /> antes de {limite}
        </p>
      ) : pasado && c ? (
        <p className="fin-puedes-cifra neg">
          <Mascara texto={m(Math.abs(queda))} /> de más
        </p>
      ) : (
        <p className="fin-puedes-cifra">
          <Mascara texto={sinCentavos(c ? c.monto : p.puedes)} />
        </p>
      )}
      <div className="fin-puedes-lado">
        {falta > 0 ? (
          <p className="gris fin-puedes-linea">
            {p.proximo_ingreso ? `Hasta que entre ${hasta}.` : `Hasta el ${diaMes(p.hasta)}: aún no sé cuándo es tu próximo ingreso. Anótalo como ingreso recurrente para afinarlo.`}
          </p>
        ) : pasado && c ? (
          <p className="fin-puedes-linea">Hasta el {diaMes(finDelMes(c.hasta))}, lo mejor es gastar solo en lo necesario.</p>
        ) : porJuntar > 0 ? (
          <p className="fin-puedes-linea">
            Lo que tienes ya está comprometido: te falta juntar <Mascara texto={m(porJuntar)} /> para pagar tus tarjetas.
          </p>
        ) : c ? (
          <p className="fin-puedes-linea">
            Unos <Mascara texto={sinCentavos(c.por_dia)} /> al día. {c.limitado ? (p.restas.length > 0 ? "Es lo que queda después de apartar tus próximos pagos." : "Es lo que tienes a la mano.") : "Así cumples tu plan y ahorras."}
          </p>
        ) : (
          <p className="gris fin-puedes-linea">Es lo que tienes, no lo que conviene gastar. Elige un plan y te digo cuánto.</p>
        )}
        {!c && falta === 0 && enTarjetas > 0 && porJuntar === 0 && (
          <p className="gris fin-puedes-linea">
            Ya le resté <Mascara texto={m(enTarjetas)} /> de tus próximos pagos de deudas.
          </p>
        )}
        {!c && falta === 0 && conAhorro && (
          <p className="gris fin-puedes-linea">
            Tu ahorro de <Mascara texto={sinCentavos(p.ahorro)} /> no está contado aquí.
          </p>
        )}
        {!p.proximo_ingreso && falta === 0 && !pasado && <p className="gris fin-puedes-linea">Aún no sé cuándo es tu próximo ingreso. Anótalo como ingreso recurrente para afinarlo.</p>}
        {falta > 0 && conAhorro && (
          <p className="gris fin-puedes-linea">
            Aparte tienes <Mascara texto={sinCentavos(p.ahorro)} /> en ahorro.
          </p>
        )}
        {c && (
          <dl className="fin-conviene">
            <div>
              <dt>Ahorro de este mes</dt>
              <dd>
                {centavos(c.ahorro.falta) > 0 ? <>Te faltan <Mascara texto={sinCentavos(c.ahorro.falta)} />{centavos(c.ahorro.llevas) > 0 && <> de <Mascara texto={sinCentavos(c.ahorro.meta)} /></>}</> : <>Ya llegaste a <Mascara texto={sinCentavos(c.ahorro.meta)} /></>}
              </dd>
            </div>
            <div>
              <dt>Tienes a la mano</dt>
              <dd><Mascara texto={sinCentavos(p.disponible)} /></dd>
            </div>
            {p.proximo_pago && (
              <div>
                <dt>Tarjetas y deudas, {diaMes(p.proximo_pago.fecha)}</dt>
                <dd><Mascara texto={sinCentavos(p.proximo_pago.monto)} /></dd>
              </div>
            )}
          </dl>
        )}
      </div>
      <div className="fin-puedes-botones">
        <button type="button" className="boton" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
          {abierto ? "Ocultar" : "¿De dónde sale?"}
        </button>
        <Link href={`/a/${areaId}/movimientos`} className="boton enlace-boton">
          Ver movimientos
        </Link>
      </div>
      {falta === 0 && !c && <TiraDeDias p={p} />}
      {abierto && (c ? (
        <div className="fin-puedes-desglose">
          <ul className="fin-desglose">
            <li>
              <span>{c.plan === "paga_primero" ? "Ingresos recibidos" : "Ingresos del mes"}</span>
              <Mascara className="dinero" texto={sinCentavos(c.base)} />
            </li>
            <li>
              <span>Para ahorro y deudas</span>
              <Mascara className="dinero" texto={menos(c.apartar)} />
            </li>
            {sinAsignar > 0 && (
              <li>
                <span>Sin asignar</span>
                <Mascara className="dinero" texto={conMenos(`-${m(sinAsignar)}`)} />
              </li>
            )}
            <li>
              <span>Ya gastaste este mes</span>
              <Mascara className="dinero" texto={menos(c.gasto)} />
            </li>
            <li>
              <span>Cargos fijos que faltan</span>
              <Mascara className="dinero" texto={menos(c.cargos)} />
            </li>
            <li className="fin-desglose-total">
              <span>Queda para el mes</span>
              <Mascara className={queda < 0 ? "dinero neg" : "dinero"} texto={conMenos(sinCentavos(c.queda))} />
            </li>
          </ul>
          <p className="pie">
            {c.limitado && p.restas.length > 0 && <>Hoy solo te conviene usar <Mascara texto={sinCentavos(c.monto)} />: tienes <Mascara texto={sinCentavos(p.disponible)} /> a la mano y <Mascara texto={m(Math.min(centavos(p.disponible), p.restas.reduce((t, r) => t + centavos(r.monto), 0)))} /> ya están apartados para lo que viene. </>}
            Lo que queda se reparte entre los {c.dias_mes} días que faltan del mes. Pagar la tarjeta no se resta porque esas compras ya cuentan como gasto.
            {p.sin_contar_otras_monedas && " Solo cuenta pesos: tus cuentas en dólares no se cuentan."}
          </p>
        </div>
      ) : (
        <div className="fin-puedes-desglose">
          <ul className="fin-desglose">
            <li>
              <span>Tienes en efectivo y cuentas</span>
              <Mascara className="dinero" texto={sinCentavos(p.disponible)} />
            </li>
            {restas.map((r, i) => (
              <li key={`${r.tipo}-${r.concepto}-${i}`}>
                <span>
                  {r.tipo === "meta" ? `Apartado para ${r.concepto}` : r.concepto}
                  {r.fecha && <small> · {diaMes(r.fecha)}</small>}
                </span>
                <Mascara className="dinero" texto={conMenos(`-${sinCentavos(r.monto)}`)} />
              </li>
            ))}
            {restas.length === 0 && <li className="gris"><span>No vence nada antes de esa fecha.</span></li>}
            <li className="fin-desglose-total">
              <span>Tienes libre</span>
              <Mascara className={falta > 0 ? "dinero neg" : "dinero"} texto={conMenos(sinCentavos(p.puedes))} />
            </li>
          </ul>
          <p className="pie">
            Es distinto de «Libre después de deudas»: aquello resta toda tu deuda, como si la pagaras hoy; esto resta lo que vence antes de la fecha de arriba, el siguiente pago de cada tarjeta y lo que apartaste para metas dentro de tus cuentas.
            {p.sin_contar_otras_monedas && " Solo cuenta pesos: tus cuentas en dólares no se cuentan."}
          </p>
        </div>
      ))}
    </section>
  );
}

interface Repetido {
  clave: string;
  comercio: string;
  monto: string;
  veces: number;
  ultima_fecha: string;
  cuenta: string;
  siguiente_fecha: string;
}
interface Repeticiones {
  cargos_repetidos: { parecen_fijos: Repetido[]; total_mes: string; subieron: { recurrente: string; nombre: string; antes: string; ahora: string }[] };
  cuentas: { cuenta: string; nombre: string }[];
}

const llaveNoFijo = (areaId: string) => `nodo.fin.no-fijo.${areaId}`;
const leerNoFijos = (areaId: string): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(llaveNoFijo(areaId)) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** Cargos que se repiten cada mes sin estar como fijos, y fijos que subieron. Nada se crea solo: el botón pide confirmación. */
export function CargosQueSeRepiten({ area }: { area: Area }) {
  const lectura = useAccion<Repeticiones>("finanzas.resumen", { area: area.area, campos: ["cargos_repetidos", "cuentas"] });
  const { escribe } = useNivel(area.area);
  const avisar = useAviso();
  const [noFijos, setNoFijos] = useState(() => leerNoFijos(area.area));
  const [pidiendo, setPidiendo] = useState<Repetido | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const r = lectura.datos?.cargos_repetidos;
  if (!r) return null;
  const lista = r.parecen_fijos.filter((c) => !noFijos.includes(c.clave));
  if (lista.length === 0 && r.subieron.length === 0) return null;
  const total = lista.reduce((a, c) => a + (pesosToCents(c.monto) ?? 0), 0);
  const cuentaDe = (id: string) => lectura.datos?.cuentas.find((c) => c.cuenta === id)?.nombre ?? "su cuenta";

  function noEsFijo(c: Repetido) {
    const nuevos = [...noFijos, c.clave];
    setNoFijos(nuevos);
    try {
      localStorage.setItem(llaveNoFijo(area.area), JSON.stringify(nuevos));
    } catch {
      // sin almacenamiento, solo se oculta mientras la página siga abierta
    }
  }
  async function hacerFijo(c: Repetido) {
    const coleccion = area.colecciones.find((x) => x.clave === "recurrentes")?.coleccion;
    if (!coleccion) return;
    setOcupado(true);
    try {
      await accion("nucleo.crear_registro", { coleccion, datos: { nombre: c.comercio, monto: c.monto, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: c.siguiente_fecha, cuenta: c.cuenta, estado: "activo" }, unidad: "pesos", motivo: "cargo fijo creado desde «Parece que esto se repite»" });
      setPidiendo(null);
      avisar(`«${c.comercio}» ya es un cargo fijo`);
      lectura.recargar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo crear el cargo fijo.");
    }
    setOcupado(false);
  }

  return (
    <section className="hoja fin-repite" data-area="finanzas" aria-label="Parece que esto se repite">
      {lista.length > 0 && (
        <>
          <h2>Parece que esto se repite</h2>
          <ul className="fin-repite-lista">
            {lista.map((c) => (
              <li key={c.clave}>
                <div className="fin-renglon">
                  <strong>{c.comercio}</strong>
                  <Mascara className="fin-cifra" texto={`${dinero(c.monto)} al mes`} />
                </div>
                <p className="gris">{c.veces} meses seguidos, el último el {diaMes(c.ultima_fecha)}.</p>
                {escribe && (
                  <div className="acciones-registro">
                    <button type="button" className="boton" onClick={() => setPidiendo(c)}>
                      Hacerlo fijo
                    </button>
                    <button type="button" className="boton" onClick={() => noEsFijo(c)}>
                      No es fijo
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className="pie">
            Sumarían <Mascara texto={`${pesos(total)} al mes`} />. No se crea nada hasta que lo pidas, y un cargo fijo no mueve dinero: solo te avisa cuándo toca.
          </p>
        </>
      )}
      {r.subieron.length > 0 && (
        <>
          <h2>Subió de precio</h2>
          <ul className="fin-repite-lista">
            {r.subieron.map((s) => (
              <li key={s.recurrente}>
                <div className="fin-renglon">
                  <strong>{s.nombre}</strong>
                  <Mascara className="fin-cifra neg" texto={`${dinero(s.antes)} → ${dinero(s.ahora)}`} />
                </div>
                <p className="gris">El último cargo fue más caro que el anterior. Si ya es el precio nuevo, ajusta su monto en el cargo fijo.</p>
              </li>
            ))}
          </ul>
        </>
      )}
      {pidiendo && (
        <Confirmar
          abierto
          titulo="¿Crear este cargo fijo?"
          texto={`«${pidiendo.comercio}», ${dinero(pidiendo.monto)} cada mes desde ${cuentaDe(pidiendo.cuenta)}, el próximo el ${diaMes(pidiendo.siguiente_fecha)}. No registra ningún gasto ni mueve dinero.`}
          accion="Sí, crear"
          ocupado={ocupado}
          onConfirmar={() => void hacerFijo(pidiendo)}
          onCerrar={() => setPidiendo(null)}
        />
      )}
    </section>
  );
}

interface CostoDeFijos {
  costo_de_fijos: { por_moneda: { moneda: string; cuantos: number; al_mes: string; al_anio: string }[]; sin_monto: number; terminan_antes_de_un_anio: number };
}

/** Cuánto cuestan al mes y al año los cargos fijos activos, una línea por moneda; sin cargos no sale nada. */
export function CostoDeSuscripciones({ area }: { area: Area }) {
  const lectura = useAccion<CostoDeFijos>("finanzas.resumen", { area: area.area, campos: ["costo_de_fijos"] });
  const c = lectura.datos?.costo_de_fijos;
  if (!c || c.por_moneda.length === 0) return null;
  const cifra = (monto: string, moneda: string) => {
    const centavos = pesosToCents(monto) ?? 0;
    return moneda === "MXN" ? pesos(centavos) : `${pesos(centavos)} ${moneda}`;
  };
  return (
    <section className="hoja fin-repite" data-area="finanzas" aria-label="Cuánto cuestan tus cargos fijos">
      <h2>Tus cargos fijos cuestan</h2>
      <ul className="fin-repite-lista">
        {c.por_moneda.map((m) => (
          <li key={m.moneda}>
            <div className="fin-renglon">
              <strong>{m.cuantos === 1 ? "1 cargo" : `${m.cuantos} cargos`}</strong>
              <Mascara className="fin-cifra" texto={`${cifra(m.al_mes, m.moneda)} al mes · ${cifra(m.al_anio, m.moneda)} al año`} />
            </div>
          </li>
        ))}
      </ul>
      <p className="pie">
        Suma tus cargos fijos activos según cada frecuencia (la semana cuenta 52 veces al año y la quincena 24), cada moneda aparte. No suma los pausados, los cancelados ni los que ya terminaron, ni lo que solo parece repetirse y aún no es un cargo fijo.
        {c.terminan_antes_de_un_anio > 0 && ` ${c.terminan_antes_de_un_anio === 1 ? "Uno termina" : `${c.terminan_antes_de_un_anio} terminan`} antes de un año.`}
        {c.sin_monto > 0 && ` ${c.sin_monto === 1 ? "Un cargo sin monto no entra" : `${c.sin_monto} cargos sin monto no entran`}.`}
      </p>
    </section>
  );
}

/** Lo que Finanzas pone en su tablero principal, después del patrimonio neto: el plan, cuánto gastar y lo que se repite. */
export function PanelFinanzas({ area }: { area: Area }) {
  return (
    <>
      <PlanDeDinero area={area} />
      <PuedesGastar areaId={area.area} />
      <CostosEnPortada areaId={area.area} />
      <MasDeFinanzas areaId={area.area} escribe={area.nivel !== "leer"} />
      <CargosQueSeRepiten area={area} />
      <CostoDeSuscripciones area={area} />
    </>
  );
}
