import { type FormEvent, useId, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { fechaLarga, hoyLocal, monedaTexto, pesos } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { Frasco, type MesDelFrasco } from "./FondoDibujos.tsx";
import { CuentaDelFondo, Entrega, ParaFinanzas } from "./FondoFinanzas.tsx";
import { type ConfigLeida, type EmpleoDeNomina, type Fondo, type LecturaDeFondo, MESES, centavos, cuandoEntrega, estimadoDe, periodoDe, ponerEmpresa } from "./fondo.ts";
import "./toca.css";
import "./fondo.css";

// «Tu fondo de ahorro»: lo que el empleo te retiene para entregártelo junto, normalmente a fin de año. Todo lo calcula el servidor
// (fondo_de_ahorro) y es lo que dicen tus recibos; lo de la empresa va estimado mientras los recibos no lo traigan. Preparado
// quiere decir que está guardado pero aún no empieza: no estima, no propone descuentos y no cuenta en ningún total.

export const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
const MOTIVO = "desde Tu fondo de ahorro";
/** «miércoles, 15 de diciembre», y con el año si no es este. */
export const fecha = (iso: string, hoy: string = hoyLocal()) => (iso.slice(0, 4) === hoy.slice(0, 4) ? fechaLarga(iso) : `${fechaLarga(iso)} de ${iso.slice(0, 4)}`);

export function FondoDeAhorroDeArea({ areaId }: { areaId: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!area || area.modulo !== "trabajo") {
    return (
      <div className="pagina">
        <div className="estado">
          <p>Esta área no existe, no es de Trabajo o no tienes acceso a ella.</p>
        </div>
      </div>
    );
  }
  return <Pagina areaId={area.area} nombre={area.nombre} />;
}

/** Los pesos de un monto en centavos, tapados si están ocultos. */
export const M = ({ c, moneda }: { c: number; moneda: string }) => <Mascara texto={moneda === "MXN" ? pesos(c) : monedaTexto(c, moneda)} />;

function Pagina({ areaId, nombre }: { areaId: string; nombre: string }) {
  const nomina = useAccion<{ empleos: EmpleoDeNomina[] }>("trabajo.nomina", { area: areaId });
  const [elegido, setElegido] = useState("");
  const emp = nomina.datos?.empleos.find((e) => e.empleo === elegido) ?? nomina.datos?.empleos[0];
  const lectura = useAccion<LecturaDeFondo>(emp ? "trabajo.fondo_de_ahorro" : null, { area: areaId, ...(emp ? { empleo: emp.empleo } : {}) });
  const anterior = useAccion<LecturaDeFondo>(emp && lectura.datos ? "trabajo.fondo_de_ahorro" : null, { area: areaId, ...(emp ? { empleo: emp.empleo } : {}), anio: Number((lectura.datos?.hoy ?? "2000").slice(0, 4)) - 1 });
  const titulo = useId();
  const recargar = () => {
    lectura.recargar();
    anterior.recargar();
    nomina.recargar();
  };
  const f = lectura.datos?.empleos[0];
  return (
    <div className="pagina toca fondo" data-area="trabajo">
      <Atras a={`/a/${areaId}`} nombre={nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina" id={titulo}>
          Tu fondo de ahorro
        </h1>
      </div>
      {nomina.error && <ErrorCarga que="tu nómina" error={nomina.error} reintentar={nomina.recargar} />}
      {!nomina.error && !nomina.datos && <Cargando que="tu fondo de ahorro" />}
      {nomina.datos && !emp && (
        <section className="hoja fondo-vacio">
          <p className="toca-cifra chica">Primero crea tu empleo</p>
          <p className="gris">El fondo de ahorro se guarda por empleo. Crea el tuyo en Trabajo y vuelve aquí.</p>
          <Link href={`/a/${areaId}`} className="boton pri">
            Ir a Trabajo
          </Link>
        </section>
      )}
      {emp && nomina.datos && nomina.datos.empleos.length > 1 && (
        <Selector etiqueta="Empleo" value={emp.empleo} onChange={(e) => setElegido(e.target.value)}>
          {nomina.datos.empleos.map((e) => (
            <option key={e.empleo} value={e.empleo}>
              {e.nombre}
            </option>
          ))}
        </Selector>
      )}
      {lectura.error && <ErrorCarga que="tu fondo de ahorro" error={lectura.error} reintentar={lectura.recargar} />}
      {emp && !lectura.error && !lectura.datos && <Cargando que="tu fondo de ahorro" />}
      {emp && lectura.datos && f && <Contenido areaId={areaId} emp={emp} f={f} hoy={lectura.datos.hoy} antes={anterior.datos?.empleos[0]} alCambiar={recargar} />}
    </div>
  );
}

/** Los meses del ciclo que termina en la entrega, de abajo (el más viejo) hacia arriba, con lo que puso cada quien. */
export function mesesDelCiclo(f: Fondo, hoy: string, aportaciones: Fondo["aportaciones"]): MesDelFrasco[] {
  const mesHoy = Number(hoy.slice(5, 7));
  const anioHoy = Number(hoy.slice(0, 4));
  const fin = f.proxima_entrega?.mes ?? mesHoy;
  const anioFin = f.proxima_entrega?.fecha ? Number(f.proxima_entrega.fecha.slice(0, 4)) : fin < mesHoy ? anioHoy + 1 : anioHoy;
  const ultima = f.entregas.filter((x) => x.fecha <= hoy).at(-1)?.fecha ?? "";
  const porMes = new Map<string, MesDelFrasco>();
  for (const a of aportaciones) {
    if (a.fecha <= ultima) continue;
    const k = a.fecha.slice(0, 7);
    const v = porMes.get(k) ?? { tuyo: 0, empresa: 0 };
    v.tuyo += centavos(a.trabajador);
    v.empresa += centavos(a.empresa);
    porMes.set(k, v);
  }
  // doce meses que terminan en el de la entrega; si ya hay recibos del mes siguiente a la última entrega, el ciclo empieza ahí
  const nFin = anioFin * 12 + fin - 1;
  const nPrimero = Math.min(nFin - 11, ...[...porMes.keys()].map((k) => Number(k.slice(0, 4)) * 12 + Number(k.slice(5, 7)) - 1));
  return Array.from({ length: Math.min(14, nFin - nPrimero + 1) }, (_, i) => {
    const n = nPrimero + i;
    return porMes.get(`${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`) ?? { tuyo: 0, empresa: 0 };
  });
}

type Hoja = "config" | "empezar" | "pausar" | "entrega" | null;

function Contenido({ areaId, emp, f, hoy, antes, alCambiar }: { areaId: string; emp: EmpleoDeNomina; f: Fondo; hoy: string; antes: Fondo | undefined; alCambiar: () => void }) {
  const nivel = useNivel(areaId);
  const oculto = useOculto();
  const [hoja, setHoja] = useState<Hoja>(null);
  const [noPregunta, setNoPregunta] = useState(false);
  const [todos, setTodos] = useState(false);
  const cfg = f.configuracion.historial[0] ?? null;
  const moneda = f.moneda;
  const aportaciones = [...(antes?.aportaciones ?? []), ...f.aportaciones];
  const meses = mesesDelCiclo(f, hoy, aportaciones);
  const hayDatos = meses.some((m) => m.tuyo + m.empresa > 0);
  const periodo = periodoDe(emp);
  const m = (c: number) => <M c={c} moneda={moneda} />;
  const proximo = emp.proximo_pago && emp.proximo_pago.fecha >= hoy ? emp.proximo_pago.fecha : hoy;
  const primerPago = f.estado === "por_empezar" && f.empieza ? f.empieza : proximo;
  const est = cfg ? estimadoDe(cfg, emp, primerPago) : null;
  const saldo = f.saldo && f.saldo.recibos > 0 ? f.saldo : null;
  const total = saldo ? centavos(saldo.total) : 0;
  const cerrar = () => setHoja(null);
  const mesEntrega = f.proxima_entrega ? cuandoEntrega(f.proxima_entrega.mes, f.proxima_entrega.dia) : null;

  return (
    <>
      <section className="hoja toca-heroe fondo-heroe" aria-label="Cómo va tu fondo">
        <div className="toca-heroe-texto">
          <p className="toca-etiqueta">Tu fondo de ahorro de {emp.nombre}</p>
          {f.estado === "sin_configurar" && (
            <>
              <p className="toca-cifra chica">Aún no lo tienes preparado</p>
              <p className="gris">Si tu empleo va a retenerte una parte del sueldo para entregártela junta, déjalo preparado aquí. No cuenta en nada hasta que empiece.</p>
            </>
          )}
          {f.estado === "preparado" && cfg && (
            <>
              <p className="toca-cifra chica">Preparado, aún no empieza</p>
              <p className="gris">
                {cfg.porcentaje_trabajador === null ? "Sin porcentaje todavía" : `${cfg.porcentaje_trabajador} % de tu sueldo`}, {ponerEmpresa(cfg)}, se entrega {cuandoEntrega(cfg.entrega_mes, cfg.entrega_dia)}. No cuenta en ningún total hasta que te empiecen a retener.
              </p>
            </>
          )}
          {f.estado === "por_empezar" && f.empieza && (
            <>
              <p className="toca-cifra chica">Empieza el {fecha(f.empieza)}</p>
              <p className="gris">Hasta entonces no hay nada que sumar. Ese día te propondré el descuento en cada recibo.</p>
            </>
          )}
          {(f.estado === "en_marcha" || f.estado === "pausado") && saldo && (
            <>
              <p className="toca-cifra">{m(total)}</p>
              <p className="gris">
                {f.estado === "pausado" && cfg?.hasta ? `En pausa: el último descuento fue el ${fechaLarga(cfg.hasta)}. ` : ""}
                Llevas {m(centavos(saldo.trabajador))} tuyos{centavos(saldo.empresa) > 0 ? <> y {m(centavos(saldo.empresa))} de la empresa{saldo.estimado ? " (estimado)" : ""}</> : ""}, en {saldo.recibos} {saldo.recibos === 1 ? "recibo" : "recibos"}.
              </p>
              {f.proxima_entrega && (
                <p className="fondo-entrega">
                  Se entrega {f.proxima_entrega.fecha ? `el ${fecha(f.proxima_entrega.fecha)}` : mesEntrega}
                  {f.proxima_entrega.en_dias !== null ? (f.proxima_entrega.en_dias <= 0 ? ": ya toca" : `, en ${f.proxima_entrega.en_dias} ${f.proxima_entrega.en_dias === 1 ? "día" : "días"}`) : ""}.
                </p>
              )}
            </>
          )}
          {f.estado === "en_marcha" && !saldo && (
            <>
              <p className="toca-cifra chica">Ya empezó: falta tu primer recibo con el descuento</p>
              <p className="gris">Cuando lo captures aquí aparece lo que llevas.</p>
            </>
          )}
          {f.estado === "pausado" && !saldo && cfg?.hasta && (
            <>
              <p className="toca-cifra chica">En pausa desde el {fechaLarga(cfg.hasta)}</p>
              <p className="gris">No hay descuentos que sumar.</p>
            </>
          )}
          {f.estado === "entregado" && f.entregas.length > 0 && (
            <>
              <p className="toca-cifra chica">Ya te lo entregaron</p>
              <p className="gris">
                El {fechaLarga(f.entregas.at(-1)!.fecha)} recibiste {m(centavos(f.entregas.at(-1)!.monto))}
                {centavos(f.entregas.at(-1)!.diferencia) !== 0 ? <>: {m(Math.abs(centavos(f.entregas.at(-1)!.diferencia)))} {centavos(f.entregas.at(-1)!.diferencia) > 0 ? "más" : "menos"} de lo que llevabas</> : ""}.
              </p>
            </>
          )}
          {nivel.escribe && (
            <div className="toca-botones">
              {(f.estado === "sin_configurar" || f.estado === "preparado") && f.estado === "sin_configurar" && (
                <button type="button" className="boton pri" onClick={() => setHoja("config")}>
                  Preparar mi fondo
                </button>
              )}
              {f.estado === "preparado" && (
                <>
                  <button type="button" className="boton pri" onClick={() => setHoja("empezar")}>
                    Ya empezó mi retención
                  </button>
                  <button type="button" className="boton" onClick={() => setHoja("config")}>
                    Cambiar lo preparado
                  </button>
                </>
              )}
              {f.estado === "por_empezar" && (
                <>
                  <button type="button" className="boton" onClick={() => setHoja("config")}>
                    Cambiar
                  </button>
                </>
              )}
              {(f.estado === "en_marcha" || f.estado === "pausado") && (
                <>
                  <button type="button" className={`boton${f.proxima_entrega?.en_dias !== null && f.proxima_entrega !== null && (f.proxima_entrega.en_dias ?? 1) <= 0 ? " pri" : ""}`} onClick={() => setHoja("entrega")}>
                    Ya me lo entregaron
                  </button>
                  <button type="button" className="boton" onClick={() => setHoja("config")}>
                    Cambiar
                  </button>
                  {f.estado === "en_marcha" ? (
                    <button type="button" className="boton" onClick={() => setHoja("pausar")}>
                      Pausar o apagar
                    </button>
                  ) : (
                    <button type="button" className="boton" onClick={() => setHoja("empezar")}>
                      Retomar la retención
                    </button>
                  )}
                </>
              )}
              {f.estado === "entregado" && (
                <button type="button" className="boton" onClick={() => setHoja("config")}>
                  Cambiar
                </button>
              )}
            </div>
          )}
        </div>
        <div className="fondo-dibujo">
          <Frasco meses={meses} oculto={oculto} />
          <ul className="fondo-leyenda" aria-label="Qué significa cada color">
            {oculto ? (
              <li>
                <i className="neutro" aria-hidden="true" /> Cada renglón es un mes
              </li>
            ) : (
              <>
                <li>
                  <i className="tuyo" aria-hidden="true" /> Lo tuyo
                </li>
                <li>
                  <i className="empresa" aria-hidden="true" /> De la empresa
                </li>
              </>
            )}
          </ul>
          {!hayDatos && <p className="gris fondo-nota">Cada renglón será un mes, hasta el de la entrega.</p>}
        </div>
      </section>

      {f.pregunta_si_empezo && !noPregunta && nivel.escribe && f.saldo?.desde && (
        <section className="hoja fondo-pregunta" aria-label="Tu fondo de ahorro empezó">
          <p>
            <b>¿Ya empezó tu fondo de ahorro?</b> Tus recibos ya traen el descuento, desde el {fechaLarga(f.saldo.desde)}.
          </p>
          <div className="toca-botones">
            <SiEmpezo areaId={areaId} empleo={emp.empleo} desde={f.saldo.desde} alCambiar={alCambiar} />
            <button type="button" className="boton" onClick={() => setNoPregunta(true)}>
              Todavía no
            </button>
          </div>
        </section>
      )}

      {cfg && f.estado !== "sin_configurar" && (
        <div className="toca-dos">
          <section className="hoja" aria-label="Cómo lo tienes">
            <h2>Cómo lo tienes</h2>
            <ul className="toca-renglones">
              <li>
                <span className="crece">
                  <b>Te descuentan</b>
                </span>
                <span className="monto">{cfg.porcentaje_trabajador === null ? "Sin decir" : `${cfg.porcentaje_trabajador} %`}</span>
              </li>
              <li>
                <span className="crece">
                  <b>La empresa</b>
                </span>
                <span className="monto der-texto">{empresaCorta(cfg)}</span>
              </li>
              <li>
                <span className="crece">
                  <b>Te lo entregan</b>
                </span>
                <span className="monto der-texto">{cuandoEntrega(cfg.entrega_mes, cfg.entrega_dia)}</span>
              </li>
              <li>
                <span className="crece">
                  <b>Empieza</b>
                </span>
                <span className="monto der-texto">{f.empieza ? fecha(f.empieza) : "Sin fecha todavía"}</span>
              </li>
            </ul>
          </section>
          <section className="hoja" aria-label="Lo que cambia">
            <h2>{f.estado === "en_marcha" || f.estado === "pausado" ? "Hasta la entrega" : f.estado === "entregado" ? "Para la siguiente entrega" : "Cuando empiece"}</h2>
            <VistaPrevia est={est} emp={emp} moneda={moneda} cfg={cfg} primerPago={primerPago} llevas={f.estado === "en_marcha" && saldo ? { tuyo: centavos(saldo.trabajador), empresa: centavos(saldo.empresa) } : null} />
          </section>
        </div>
      )}

      {(f.estado === "en_marcha" || f.estado === "pausado" || f.estado === "entregado") && (aportaciones.length > 0 || f.entregas.length > 0) && (
        <section className="hoja" aria-label="Recibos y entregas">
          <h2>{aportaciones.some((a) => a.fecha > (f.entregas.filter((x) => x.fecha <= hoy).at(-1)?.fecha ?? "")) ? "Por recibo" : "Entregas"}</h2>
          <ul className="toca-renglones">
            {[...aportaciones]
              .filter((a) => a.fecha > (f.entregas.filter((x) => x.fecha <= hoy).at(-1)?.fecha ?? ""))
              .sort((a, b) => (a.fecha < b.fecha ? 1 : -1))
              .slice(0, todos ? undefined : 6)
              .map((a) => (
                <li key={a.recibo}>
                  <span className="crece">
                    <b>{fechaLarga(a.fecha)}</b>
                    <small>
                      {m(centavos(a.trabajador))} tuyos{centavos(a.empresa) > 0 ? <> · {m(centavos(a.empresa))} de la empresa{a.empresa_estimada ? " (estimado)" : ""}</> : ""}
                    </small>
                  </span>
                  <span className="monto">{m(centavos(a.trabajador) + centavos(a.empresa))}</span>
                </li>
              ))}
            {[...f.entregas].reverse().map((x) => (
              <li key={x.fecha} className="apagado">
                <span className="crece">
                  <b>Entrega del {fechaLarga(x.fecha)}</b>
                  <small>
                    Llevabas {m(centavos(x.saldo))}
                    {centavos(x.diferencia) !== 0 ? <> · {centavos(x.diferencia) > 0 ? "recibiste" : "faltaron"} {m(Math.abs(centavos(x.diferencia)))} {centavos(x.diferencia) > 0 ? "más" : "menos"}</> : ""}
                  </small>
                </span>
                <span className="monto">{m(centavos(x.monto))}</span>
              </li>
            ))}
          </ul>
          {!todos && aportaciones.filter((a) => a.fecha > (f.entregas.filter((x) => x.fecha <= hoy).at(-1)?.fecha ?? "")).length > 6 && (
            <button type="button" className="boton" onClick={() => setTodos(true)}>
              Ver todos los recibos
            </button>
          )}
        </section>
      )}

      {nivel.escribe && cfg && f.estado !== "sin_configurar" && f.estado !== "preparado" && <ParaFinanzas emp={emp} f={f} hoy={hoy} est={est} alCambiar={alCambiar} />}
      {nivel.escribe && cfg && (f.estado === "en_marcha" || f.estado === "pausado" || f.estado === "entregado") && <CuentaDelFondo areaId={areaId} emp={emp} f={f} alCambiar={alCambiar} />}

      <p className="toca-aviso fondo-isr">
        <span>
          <b>Esto no es el ISR.</b> El ISR que te retienen no se te regresa solo: si te sobró, sale como saldo a favor en tu declaración anual.
        </span>
        <ImpuestosEnlace />
      </p>
      <p className="toca-aviso">
        <span>Siempre es un estimado: lo tuyo es lo que dicen tus recibos y lo de la empresa se estima hasta que los recibos lo traigan. No es asesoría fiscal.</span>
      </p>

      <Configurar abierto={hoja === "config"} onCerrar={cerrar} areaId={areaId} emp={emp} f={f} cfg={cfg} hoy={hoy} alGuardar={alCambiar} />
      <Empezar abierto={hoja === "empezar"} onCerrar={cerrar} areaId={areaId} emp={emp} f={f} cfg={cfg} proximo={proximo} alGuardar={alCambiar} />
      <Pausar abierto={hoja === "pausar"} onCerrar={cerrar} areaId={areaId} emp={emp} cfg={cfg} hoy={hoy} alGuardar={alCambiar} />
      <Entrega abierto={hoja === "entrega"} onCerrar={cerrar} areaId={areaId} emp={emp} f={f} hoy={hoy} alGuardar={alCambiar} />
    </>
  );
}

const empresaCorta = (c: ConfigLeida) => (c.empresa_iguala ? "Pone lo mismo" : c.porcentaje_empresa === 0 ? "No pone nada" : c.porcentaje_empresa !== null ? `Pone ${c.porcentaje_empresa} %` : "No sé");

function ImpuestosEnlace() {
  const { areas } = useAreas();
  const imp = areas.find((a) => a.modulo === "impuestos");
  return imp ? (
    <Link href={`/a/${imp.area}`} className="boton texto">
      Ver Impuestos
    </Link>
  ) : null;
}

/** «Cada semana te llegarán $X menos» y lo que recibirías en la entrega, siempre estimado. */
export function VistaPrevia({ est, emp, moneda, cfg, primerPago, llevas }: { est: ReturnType<typeof estimadoDe> | null; emp: EmpleoDeNomina; moneda: string; cfg: Pick<ConfigLeida, "entrega_mes" | "empresa_iguala" | "porcentaje_empresa">; primerPago: string; llevas: { tuyo: number; empresa: number } | null }) {
  const m = (c: number) => <M c={c} moneda={moneda} />;
  const periodo = periodoDe(emp);
  if (!est || est.por_pago === null)
    return <p className="gris">{emp.sueldo_fijo ? "Escribe el porcentaje que te descuentan para ver cuánto te llegará menos." : "Sin un sueldo fijo en tu empleo no puedo estimar cuánto te llegará menos. Lo que sí dicen tus recibos se suma solo."}</p>;
  const anio = est.entrega ? Number(est.entrega.slice(0, 4)) : null;
  const sabeEmpresa = est.empresa !== null;
  return (
    <div className="fondo-previa">
      <p className="fondo-previa-linea">
        <span>{periodo.cada[0]!.toUpperCase() + periodo.cada.slice(1)} te llegarán</span> <b>{m(est.por_pago)} menos</b>
      </p>
      {est.total !== null && est.entrega && cfg.entrega_mes !== null ? (
        <p className="fondo-previa-linea">
          <span>
            En {MESES[cfg.entrega_mes - 1]} de {anio} {llevas ? "tendrías" : "recibirías"} cerca de
          </span>{" "}
          <b>{m(est.total + (llevas ? llevas.tuyo + llevas.empresa : 0))}</b>
          <small>
            {sabeEmpresa ? (
              <>
                {m(est.tuyo! + (llevas?.tuyo ?? 0))} tuyos{est.empresa! + (llevas?.empresa ?? 0) > 0 ? <> y {m(est.empresa! + (llevas?.empresa ?? 0))} de la empresa</> : ""}
              </>
            ) : (
              <>Solo lo tuyo: no sé si la empresa pone algo, así que no cuento lo suyo</>
            )}
            {" · "}
            {est.pagos} {est.pagos === 1 ? "pago" : "pagos"} desde el {fecha(primerPago)}
          </small>
        </p>
      ) : (
        <p className="gris">Con el mes de entrega puedo decirte cuánto recibirías.</p>
      )}
      <p className="gris fondo-nota">Estimado, con tu sueldo fijo de ahora.</p>
    </div>
  );
}

/** «Sí, ya empezó» desde la pregunta: la retención arranca el día del primer recibo con ahorro. */
function SiEmpezo({ areaId, empleo, desde, alCambiar }: { areaId: string; empleo: string; desde: string; alCambiar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function si() {
    setOcupado(true);
    try {
      const r = await accion<{ lote: string }>("trabajo.definir_fondo_de_ahorro", { area: areaId, empleo, desde, motivo: MOTIVO });
      avisar("Listo: tu fondo de ahorro empezó", () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshacer: empezó el fondo" }).then(alCambiar, (e) => avisar(mensajeDe(e))));
      alCambiar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <button type="button" className="boton pri" disabled={ocupado} onClick={() => void si()}>
      Sí, ya empezó
    </button>
  );
}

type Empresa = "iguala" | "otro" | "nada" | "nose";
const empresaDe = (c: ConfigLeida | null): Empresa => (!c ? "nose" : c.empresa_iguala ? "iguala" : c.porcentaje_empresa === 0 ? "nada" : c.porcentaje_empresa !== null ? "otro" : "nose");

/** Los números de un campo: «10», «10.5», «10,5». */
const numeroDe = (t: string): number | null => {
  const n = Number(t.trim().replace(",", "."));
  return t.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
};

function Configurar({ abierto, onCerrar, areaId, emp, f, cfg, hoy, alGuardar }: { abierto: boolean; onCerrar: () => void; areaId: string; emp: EmpleoDeNomina; f: Fondo; cfg: ConfigLeida | null; hoy: string; alGuardar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={f.estado === "sin_configurar" ? "Preparar tu fondo de ahorro" : "Cambiar tu fondo de ahorro"} clase="toca-ficha" area="trabajo">
      <FormaDeConfig onCerrar={onCerrar} areaId={areaId} emp={emp} f={f} cfg={cfg} hoy={hoy} alGuardar={alGuardar} />
    </Dialogo>
  );
}

function FormaDeConfig({ onCerrar, areaId, emp, f, cfg, hoy, alGuardar }: { onCerrar: () => void; areaId: string; emp: EmpleoDeNomina; f: Fondo; cfg: ConfigLeida | null; hoy: string; alGuardar: () => void }) {
  const avisar = useAviso();
  const [pct, setPct] = useState(cfg?.porcentaje_trabajador === null || cfg === null ? "" : String(cfg.porcentaje_trabajador));
  const [empresa, setEmpresa] = useState<Empresa>(empresaDe(cfg));
  const [otro, setOtro] = useState(cfg?.porcentaje_empresa ? String(cfg.porcentaje_empresa) : "");
  const [mes, setMes] = useState(cfg?.entrega_mes ? String(cfg.entrega_mes) : "");
  const [dia, setDia] = useState(cfg?.entrega_dia ? String(cfg.entrega_dia) : "");
  const dated = f.estado !== "sin_configurar" && f.estado !== "preparado";
  const [desde, setDesde] = useState(dated ? (f.empieza ?? "") : "");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const p = numeroDe(pct);
  const pe = empresa === "otro" ? numeroDe(otro) : empresa === "nada" ? 0 : null;
  const formulario = { porcentaje_trabajador: p, empresa_iguala: empresa === "iguala", porcentaje_empresa: pe, entrega_mes: mes ? Number(mes) : null, entrega_dia: dia && mes ? Number(dia) : null };
  const primerPago = desde || (emp.proximo_pago && emp.proximo_pago.fecha >= hoy ? emp.proximo_pago.fecha : hoy);
  const est = p !== null ? estimadoDe(formulario, emp, primerPago) : null;
  const valido = p !== null && (empresa !== "otro" || pe !== null) && (!dia || (Number(dia) >= 1 && Number(dia) <= 31)) && (!dated || desde !== "");

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!valido || p === null) return;
    setOcupado(true);
    setError("");
    try {
      const r = await accion<{ lote: string; estado: string }>("trabajo.definir_fondo_de_ahorro", {
        area: areaId,
        empleo: emp.empleo,
        porcentaje_trabajador: p,
        ...(empresa === "iguala" ? { empresa_iguala: true } : { empresa_iguala: false, porcentaje_empresa: pe }),
        entrega_mes: formulario.entrega_mes,
        entrega_dia: formulario.entrega_dia,
        ...(desde ? { desde } : {}),
        motivo: MOTIVO,
      });
      onCerrar();
      avisar(desde ? "Guardado: tu fondo de ahorro" : "Guardado: tu fondo queda preparado", () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshacer un cambio del fondo" }).then(alGuardar, (e) => avisar(mensajeDe(e))));
      alGuardar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  const nombreDelMes = (n: number) => MESES[n - 1]![0]!.toUpperCase() + MESES[n - 1]!.slice(1);
  return (
    <form className="toca-formulario fondo-forma" onSubmit={(ev) => void guardar(ev)} noValidate>
      <Campo etiqueta="Cuánto te descuentan, en %" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} placeholder="10" error={pct.trim() !== "" && p === null ? "Un número entre 0 y 100." : null} />
      <fieldset className="fondo-empresa">
        <legend>La empresa</legend>
        <div className="segmentos ancho fondo-segmentos" role="group" aria-label="Qué pone la empresa">
          {([["iguala", "Pone lo mismo"], ["otro", "Pone otro %"], ["nada", "No pone nada"], ["nose", "No sé"]] as const).map(([v, t]) => (
            <button key={v} type="button" className={empresa === v ? "activo" : ""} aria-pressed={empresa === v} onClick={() => setEmpresa(v)}>
              {t}
            </button>
          ))}
        </div>
        {empresa === "otro" && <Campo etiqueta="Lo que pone la empresa, en %" inputMode="decimal" value={otro} onChange={(e) => setOtro(e.target.value)} placeholder="5" error={otro.trim() !== "" && pe === null ? "Un número entre 0 y 100." : null} />}
        {empresa === "nose" && <p className="gris">Si no sabes, solo cuento lo tuyo. Lo de la empresa se corrige solo cuando tu recibo lo traiga.</p>}
      </fieldset>
      <div className="toca-fechas">
        <Selector etiqueta="Mes en que te lo entregan" value={mes} onChange={(e) => setMes(e.target.value)}>
          <option value="">Aún no sé</option>
          {MESES.map((_, i) => (
            <option key={i} value={i + 1}>
              {nombreDelMes(i + 1)}
            </option>
          ))}
        </Selector>
        <Campo etiqueta="Día (si lo sabes)" inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value.replace(/\D/g, "").slice(0, 2))} disabled={!mes} />
      </div>
      <Campo etiqueta={dated ? "Empieza el" : "Empieza el (déjalo vacío si aún no)"} type="date" value={desde} onChange={(e) => setDesde(e.target.value)} ayuda={dated ? "El día del primer pago con descuento." : "Puede ser una fecha futura. Sin fecha queda preparado y no cuenta en nada."} />
      <div className="fondo-previa-caja" aria-live="polite">
        <p className="toca-grupo">{desde ? `Si empieza el ${fechaLarga(desde)}` : "Cuando empiece, en tu próximo pago"}</p>
        <VistaPrevia est={est} emp={emp} moneda={f.moneda} cfg={formulario} primerPago={primerPago} llevas={null} />
      </div>
      {error && (
        <p role="alert" className="toca-error">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado || !valido}>
          {desde ? "Guardar" : "Dejarlo preparado"}
        </button>
      </div>
    </form>
  );
}

function Empezar({ abierto, onCerrar, areaId, emp, f, cfg, proximo, alGuardar }: { abierto: boolean; onCerrar: () => void; areaId: string; emp: EmpleoDeNomina; f: Fondo; cfg: ConfigLeida | null; proximo: string; alGuardar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Ya empezó mi retención" clase="toca-ficha" area="trabajo">
      {cfg && <FormaDeEmpezar onCerrar={onCerrar} areaId={areaId} emp={emp} f={f} cfg={cfg} proximo={proximo} alGuardar={alGuardar} />}
    </Dialogo>
  );
}

function FormaDeEmpezar({ onCerrar, areaId, emp, f, cfg, proximo, alGuardar }: { onCerrar: () => void; areaId: string; emp: EmpleoDeNomina; f: Fondo; cfg: ConfigLeida; proximo: string; alGuardar: () => void }) {
  const avisar = useAviso();
  const [desde, setDesde] = useState(proximo);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const hoy = hoyLocal();
  const est = estimadoDe(cfg, emp, desde || proximo);
  const m = (c: number) => <M c={c} moneda={f.moneda} />;
  async function confirmar(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    setError("");
    try {
      const r = await accion<{ lote: string; estado: string }>("trabajo.definir_fondo_de_ahorro", { area: areaId, empleo: emp.empleo, desde, motivo: MOTIVO });
      onCerrar();
      avisar(r.estado === "por_empezar" ? "Listo: tu fondo empieza ese día" : "Listo: tu fondo de ahorro empezó", () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshacer: empezó el fondo" }).then(alGuardar, (e) => avisar(mensajeDe(e))));
      alGuardar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <form className="toca-formulario fondo-forma" onSubmit={(ev) => void confirmar(ev)}>
      <Campo etiqueta="¿Desde qué pago?" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} ayuda={emp.proximo_pago ? "Por omisión, tu próximo pago." : "El día del primer pago con descuento."} />
      <div className="fondo-antes-despues">
        <section aria-label="Antes">
          <p className="toca-grupo">Antes</p>
          <p>{f.estado === "pausado" ? "En pausa: no se descuenta." : "Preparado: no cuenta en nada."}</p>
        </section>
        <section aria-label="Después">
          <p className="toca-grupo">Después</p>
          <p>
            {cfg.porcentaje_trabajador === null ? "Te descontarán" : `Te descontarán ${cfg.porcentaje_trabajador} %`}
            {est.por_pago !== null ? <> ({m(est.por_pago)} {periodoDe(emp).cada.replace("cada", "por")})</> : ""} desde el {fechaLarga(desde || proximo)}
            {desde && desde > hoy ? ": ese día te propongo el descuento en cada recibo y te ofrezco ajustar lo esperado en Finanzas." : ": desde ahora te propongo el descuento en cada recibo y te ofrezco ajustar lo esperado en Finanzas."}
          </p>
          {est.total !== null && cfg.entrega_mes !== null && (
            <p className="gris">
              En {MESES[cfg.entrega_mes - 1]} recibirías cerca de {m(est.total)} (estimado).
            </p>
          )}
        </section>
      </div>
      {error && (
        <p role="alert" className="toca-error">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado || !desde}>
          Sí, empezó
        </button>
      </div>
    </form>
  );
}

function Pausar({ abierto, onCerrar, areaId, emp, cfg, hoy, alGuardar }: { abierto: boolean; onCerrar: () => void; areaId: string; emp: EmpleoDeNomina; cfg: ConfigLeida | null; hoy: string; alGuardar: () => void }) {
  const avisar = useAviso();
  const [hasta, setHasta] = useState(hoy);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  async function confirmar(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    setError("");
    try {
      const r = await accion<{ lote: string }>("trabajo.definir_fondo_de_ahorro", { area: areaId, empleo: emp.empleo, hasta, motivo: MOTIVO });
      onCerrar();
      avisar("Listo: tu fondo quedó en pausa", () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshacer la pausa del fondo" }).then(alGuardar, (e) => avisar(mensajeDe(e))));
      alGuardar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Pausar o apagar tu fondo" clase="toca-ficha" area="trabajo">
      <form className="toca-formulario fondo-forma" onSubmit={(ev) => void confirmar(ev)}>
        <p>Si cambiaste de empleo o te dejaron de retener, dime hasta qué día hubo descuento. Lo que ya llevas se queda.</p>
        <Campo etiqueta="Último día con descuento" type="date" value={hasta} min={cfg?.desde} onChange={(e) => setHasta(e.target.value)} />
        {error && (
          <p role="alert" className="toca-error">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado || !hasta}>
            Pausarlo
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

