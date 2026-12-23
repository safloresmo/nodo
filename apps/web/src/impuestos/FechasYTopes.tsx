import { useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargando } from "../ui/Estados.tsx";
import { FormaPerfil } from "./PanelImpuestos.tsx";
import { Vaso, type EstadoDeVaso } from "./Vaso.tsx";
import { CabeceraDeEjercicio, Hoja, aniosPosibles, diaMes, diaSemana, dias, fechaConDia, peso, plural, restan, useEjercicio } from "./comun.tsx";
import "./impuestos.css";

interface Hito {
  clave: string;
  titulo: string;
  detalle: string;
  fecha: string | null;
  hasta: string | null;
  estado: "firme" | "por_publicarse" | "pasada";
  en_dias: number | null;
  fase: "falta" | "abre" | "abierto" | "hoy" | null;
  referencia: { ejercicio: number; fecha: string } | null;
  fundamento: string;
}
interface Limite {
  limite: "porcentaje" | "monto" | "umas";
  valor: string;
  porcentaje: number | null;
  umas: number | null;
  base: string | null;
  sobre: "total" | "acumulable" | "acumulable_anterior" | null;
  uma: string | null;
  manda: boolean;
}
interface VasoDeTope {
  clave: string;
  nombre: string;
  nota: string | null;
  estado: EstadoDeVaso;
  tope: string | null;
  llevas: string;
  caben: string | null;
  de_mas: string;
  nivel: number;
  limites: Limite[];
  renglones: { concepto: string; monto: string }[];
  falta: string | null;
  fundamento: string | null;
}
interface Renglon {
  clave: string;
  titulo: string;
  detalle: string;
  valor: string;
  fundamento: string | null;
}
interface Regla {
  clase: string;
  regla: string | null;
  ejercicio: number;
  heredada: boolean;
  nombre: string | null;
  valor: string | null;
  fecha: string | null;
  porcentaje: number | null;
  umas: number | null;
  metodo: string | null;
  renglones: number | null;
  fundamento: string | null;
  fuente: string | null;
  comprobado_el: string | null;
}
interface Vista {
  hoy: string;
  ejercicio: number;
  ejercicios: number[];
  perfil: { desde_ejercicio: number; regimenes: string[] } | null;
  calendario: Hito[];
  vasos: VasoDeTope[];
  sin_reglas: boolean;
  faltan: { clave: string; titulo: string; detalle: string; estado: "por_publicarse" | "por_confirmar" }[];
  sabidas: { clave: string; titulo: string; detalle: string; vigente_de: number }[];
  regreso_por_100: number | null;
  lo_que_toca: { te_toca: Renglon[]; no_te_toca: Renglon[]; nota: string } | null;
  reglas: Regla[];
}
interface Ajustes {
  ajustes: { apagados: string[] };
}

const TIPO_DE_AVISO = "impuestos_regla";
const AVISO_ERROR = "No se pudo. Inténtalo otra vez.";

function Camino({ hitos, ejercicio }: { hitos: Hito[]; ejercicio: number }) {
  const sigue = hitos.find((h) => h.estado === "firme")?.clave;
  return (
    <ol className="imp-camino">
      {hitos.map((h) => {
        const periodo = h.hasta !== null;
        const clase = [h.clave === sigue ? "sigue" : "", h.estado === "por_publicarse" ? "duda" : "", h.estado === "pasada" ? "ya" : "", periodo ? "abre" : ""].filter(Boolean).join(" ");
        const cuando =
          h.estado === "por_publicarse" ? "por publicarse" : h.estado === "pasada" ? "ya pasó" : h.fase === "hoy" ? "es hoy" : h.fase === "abierto" ? restan(h.en_dias ?? 0, "queda") : `${periodo ? "abre en" : "en"} ${dias(h.en_dias ?? 0)}`;
        return (
          <li key={h.clave} className={clase}>
            <time dateTime={h.fecha ?? undefined}>
              {h.fecha === null ? (
                <>
                  Por publicarse<small>{h.referencia ? `con los de ${h.referencia.ejercicio} fue el ${diaMes(h.referencia.fecha)}` : `regla de ${ejercicio}`}</small>
                </>
              ) : periodo && h.hasta ? (
                <>
                  {Number(h.fecha.slice(8))} al {diaMes(h.hasta)}
                  <small>todo el mes</small>
                </>
              ) : (
                <>
                  {diaMes(h.fecha)}
                  <small>
                    {diaSemana(h.fecha)}
                    {Number(h.fecha.slice(0, 4)) !== ejercicio ? `, ${h.fecha.slice(0, 4)}` : ""}
                  </small>
                </>
              )}
            </time>
            <i aria-hidden="true" />
            <div>
              <b>{h.titulo}</b>
              <p>{h.estado === "por_publicarse" ? `${h.referencia ? `Así fue con los de ${h.referencia.ejercicio}. ` : ""}Falta la regla de este año` : h.detalle}</p>
              <span>{cuando}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function textoDeVaso(v: VasoDeTope): { grande: string; chico: string } {
  if (v.estado === "sin_tope") return { grande: "Sin tope todavía", chico: v.falta ?? "" };
  if (v.estado === "no_se_sabe") return { grande: "No se sabe", chico: v.falta ?? "" };
  if (v.estado === "lleno") return { grande: "Lleno", chico: v.de_mas !== "0.00" ? `llevas ${peso(v.llevas)}; ${peso(v.de_mas)} ya no cuentan` : `llevas ${peso(v.llevas)} de ${peso(v.tope!)}` };
  if (v.estado === "vacio") return { grande: `Caben ${peso(v.caben!)}`, chico: `sin usar, de ${peso(v.tope!)}` };
  return { grande: `Caben ${peso(v.caben!)}`, chico: `llevas ${peso(v.llevas)} de ${peso(v.tope!)}` };
}

function HojaDeTope({ v, ejercicio, hayMas, alCerrar }: { v: VasoDeTope; ejercicio: number; hayMas: boolean; alCerrar: () => void }) {
  const max = Math.max(1, ...v.limites.map((l) => Number(l.valor)));
  const nombreDe = (l: Limite) =>
    l.limite === "porcentaje" ? { t: `${l.porcentaje} % de ${l.sobre === "total" ? "lo que ganaste" : l.sobre === "acumulable_anterior" ? `lo que ganaste en ${ejercicio - 1}` : "lo que paga impuesto"}`, d: `${peso(l.base ?? "0")}${l.sobre === "total" ? " contando lo exento" : ""}` } : l.limite === "umas" ? { t: `${l.umas} UMA del año`, d: `${l.umas} por ${peso(l.uma ?? "0")}` } : { t: "Un tope fijo", d: "Lo fija la regla del ejercicio" };
  return (
    <>
      <p className="imp-sub-grande">{v.limites.length > 1 ? `Manda el más chico de estos ${v.limites.length}` : v.limites.length === 1 ? "Este es el tope" : v.estado === "sin_tope" ? "Sin tope todavía" : "No se sabe todavía"}</p>
      {v.falta && <p className="imp-aviso">{v.falta}.</p>}
      <div className="imp-dos-topes" role="img" aria-label={v.limites.map((l) => `${nombreDe(l).t}, ${peso(l.valor)}`).join("; ")}>
        {v.limites.map((l) => (
          <div key={l.limite} className={l.manda ? "manda" : ""}>
            <p>
              <b>{nombreDe(l).t}</b>
              <small>{nombreDe(l).d}</small>
            </p>
            <span>
              <i style={{ width: `${(Number(l.valor) / max) * 100}%` }} />
            </span>
            <strong>{peso(l.valor)}</strong>
          </div>
        ))}
      </div>
      <ul className="imp-renglones">
        {v.renglones.map((r, i) => (
          <li key={`${r.concepto}-${i}`}>
            <span className="imp-crece">
              <b>{r.concepto}</b>
            </span>
            <span className="imp-der">{peso(r.monto)}</span>
          </li>
        ))}
        <li className="imp-total-fila">
          <span className="imp-crece">
            <b>Llevas</b>
          </span>
          <span className="imp-der">
            <b>{peso(v.llevas)}</b>
            {v.caben !== null && <small>caben {peso(v.caben)}</small>}
          </span>
        </li>
      </ul>
      <p className="imp-aviso">
        {hayMas && v.clave === "global" ? "Retiro, ahorro especial y colegiaturas van aparte, cada uno con su tope. " : ""}
        {v.fundamento ? `${v.fundamento}. ` : ""}Ejercicio {ejercicio}.
      </p>
      <button type="button" className="boton imp-cerrar" onClick={alCerrar}>
        Cerrar
      </button>
    </>
  );
}

function Reglas({ reglas, ejercicio, alCerrar }: { reglas: Regla[]; ejercicio: number; alCerrar: () => void }) {
  const titulo = (r: Regla) =>
    ({ uma: "Valor de la UMA", tarifa: "Tabla del impuesto anual", tope_global: "Tope de gastos personales", tope_de_tipo: `Tope de ${r.nombre ?? "un tipo de gasto"}`, regimen: `Cómo se calcula ${r.nombre ?? "un régimen"}`, regla_anual: { correccion_de_recibos: "Corregir recibos", devolucion_automatica: "Devolución automática", limite_para_declarar: "Desde cuánto se declara", limite_para_efirma: "Desde cuánto se pide e.firma" }[r.regla ?? ""] ?? "Regla del SAT" })[r.clase] ?? r.clase;
  const detalle = (r: Regla) =>
    r.clase === "tope_global" || r.clase === "tope_de_tipo" ? [r.porcentaje !== null ? `${r.porcentaje} % de lo que ganaste` : null, r.umas !== null ? `${r.umas} UMA` : null].filter(Boolean).join(" o, si es menos, ") || "Un monto fijo" : r.clase === "regimen" ? (r.metodo ?? "").replace(/_/g, " ") : r.clase === "tarifa" ? "Por tramos" : "";
  const valor = (r: Regla) => (r.fecha ? fechaConDia(r.fecha) : r.valor !== null ? peso(r.valor) : r.renglones !== null ? `${r.renglones} ${plural(r.renglones, "renglón", "renglones")}` : "");
  return (
    <>
      {reglas.length === 0 ? (
        <p className="imp-aviso">Todavía no hay reglas cargadas para {ejercicio}.</p>
      ) : (
        <ul className="imp-renglones imp-reglas">
          {reglas.map((r, i) => (
            <li key={`${r.clase}-${r.regla ?? ""}-${r.nombre ?? ""}-${i}`}>
              <span className="imp-crece">
                <b>{titulo(r)}</b>
                <small>{detalle(r)}</small>
              </span>
              <span className="imp-fuente">
                <b>{valor(r)}</b>
                <small>
                  {r.heredada ? `Regla de ${r.ejercicio}, todavía no hay la de ${ejercicio}. ` : ""}
                  {r.fundamento ?? r.fuente ?? "Sin fundamento anotado"}
                  {r.comprobado_el ? `. Comprobada el ${r.comprobado_el}` : ""}
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="imp-aviso">La ley dice «cinco salarios mínimos» en retiro; el SAT lo aplica como 5 UMA, y así se calcula aquí.</p>
      <button type="button" className="boton imp-cerrar" onClick={alCerrar}>
        Cerrar
      </button>
    </>
  );
}

function AvisoDeReglas() {
  const avisar = useAviso();
  const lectura = useAccion<Ajustes>("nucleo.listar_dispositivos");
  const [ocupado, setOcupado] = useState(false);
  if (!lectura.datos) return null;
  const apagados = lectura.datos.ajustes.apagados;
  const activo = !apagados.includes(TIPO_DE_AVISO);
  const cambiar = async () => {
    setOcupado(true);
    try {
      await accion("nucleo.ajustar_avisos", { apagados: activo ? [...apagados, TIPO_DE_AVISO] : apagados.filter((x) => x !== TIPO_DE_AVISO) });
      lectura.recargar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
    }
  };
  return (
    <button type="button" className="imp-interruptor" aria-pressed={activo} disabled={ocupado} onClick={() => void cambiar()}>
      <span>
        Avisarme cuando se publiquen
        <small>Un aviso por cada regla</small>
      </span>
      <i aria-hidden="true" />
    </button>
  );
}

export function FechasYTopes({ areaId }: { areaId: string }) {
  const [ejercicio, poner] = useEjercicio(areaId);
  const lectura = useAccion<Vista>("impuestos.fechas_y_topes", { area: areaId, ejercicio });
  const nivel = useNivel(areaId);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [perfil, setPerfil] = useState(false);
  const resumen = useAccion<{ perfil: { desde_ejercicio: number; regimenes: string[]; rfc: string | null; presenta_anual: string | null } | null; catalogo: { regimenes: string[] } }>(perfil ? "impuestos.resumen_impuestos" : null, { area: areaId, ejercicio, campos: ["perfil", "catalogo"] });
  const v = lectura.datos;
  if (lectura.error) return <p className="imp-aviso">No se pudo leer Impuestos. Inténtalo otra vez.</p>;
  if (!v) return <Cargando que="tus fechas y topes" />;

  const anios = aniosPosibles(v.ejercicios, ejercicio);
  const cierre = v.calendario.find((h) => h.clave === "cierre");
  const siguiente = v.calendario.find((h) => h.estado === "firme" && h.fecha);
  const vaso = v.vasos.find((x) => x.clave === abierta);
  const cabecera = v.sin_reglas ? `${ejercicio} todavía no tiene topes` : !cierre || cierre.estado === "pasada" ? `El ejercicio ${ejercicio} ya cerró` : cierre.fase === "hoy" ? `Hoy es el último día para que un gasto cuente en ${ejercicio}` : `${restan(cierre.en_dias ?? 0, "queda").replace(/^./, (x) => x.toUpperCase())} para que un gasto cuente en ${ejercicio}`;
  const subcabecera = v.sin_reglas
    ? `${v.faltan.length ? `Falta que se ${plural(v.faltan.length, "publique", "publiquen")} ${v.faltan.length} de sus reglas. ` : ""}Mientras, guarda tus facturas: se suman solas cuando haya con qué calcular.`
    : siguiente?.fecha
      ? `Tu siguiente fecha es el ${fechaConDia(siguiente.fecha)}.${siguiente.clave === "cierre" ? " No tienes que pagar nada: solo pide las facturas que te falten." : ""}`
      : "Ya no quedan fechas firmes de este ejercicio.";

  return (
    <section className="imp-pagina" aria-label="Fechas y topes">
      <CabeceraDeEjercicio anios={anios} ejercicio={ejercicio} alCambiar={poner} hoy={v.hoy} incompleto={v.sin_reglas || v.faltan.length > 0} alReglas={() => setAbierta("reglas")} />

      <Hoja>
        <div className="imp-cab-fechas">
          <p className="imp-dicho">{cabecera}</p>
          <p className="imp-gris">{subcabecera}</p>
        </div>
        {!v.sin_reglas && <Camino hitos={v.calendario} ejercicio={ejercicio} />}
      </Hoja>

      <h2 className="imp-titulo-grupo">{v.sin_reglas ? "Tus topes" : "Lo que todavía cabe"}</h2>
      <Hoja>
        <ul className={`imp-topes${v.sin_reglas ? " sin-nivel" : ""}`}>
          {v.vasos.map((t) => {
            const x = textoDeVaso(t);
            return (
              <li key={t.clave} className={`imp-tope ${t.estado}`}>
                <Vaso estado={t.estado} nivel={t.nivel} />
                <div>
                  <h3>
                    <button type="button" className="imp-nombre" onClick={() => setAbierta(t.clave)} aria-label={`Cómo sale el tope de ${t.nombre}`}>
                      {t.nombre}
                    </button>
                  </h3>
                  {t.nota && <p className="imp-chica">{t.nota}</p>}
                  <p className="imp-queda">
                    <b>{x.grande}</b>
                    {x.chico && <small>{x.chico}</small>}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
        {!v.sin_reglas && (
          <div className="imp-aparte">
            <span className="imp-crece">
              <b>El borde del vaso es el tope, no una meta</b>
              <small>{v.regreso_por_100 !== null ? `De cada $100 que deduces te regresan unos $${v.regreso_por_100}: gastar solo para deducir te cuesta $${100 - v.regreso_por_100}.` : "Gastar solo para deducir casi nunca conviene: lo que regresa siempre es menos de lo que gastas."}</small>
            </span>
            <button type="button" className="boton" onClick={() => setAbierta("global")}>
              Cómo sale mi tope
            </button>
          </div>
        )}
      </Hoja>

      {!v.sin_reglas && (
        <div className="imp-doce">
          {v.lo_que_toca ? (
            <>
              <Hoja titulo="Lo que te toca">
                <ul className="imp-renglones">
                  {v.lo_que_toca.te_toca.map((r) => (
                    <li key={r.clave}>
                      <span className="imp-crece">
                        <b>{r.titulo}</b>
                        <small>{r.detalle}</small>
                      </span>
                      <span className="imp-der">
                        {r.valor}
                        {r.fundamento && <small>{r.fundamento}</small>}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="imp-aviso">El SAT puede dispensar la declaración a quien tuvo un solo patrón. Eso lo publica cada año y aquí no se da por hecho. Si te sale a favor, solo se recupera presentándola.</p>
                <AvisoDeReglas />
              </Hoja>
              <Hoja titulo="Lo que no te toca">
                {v.lo_que_toca.no_te_toca.length > 0 && (
                  <ul className="imp-renglones">
                    {v.lo_que_toca.no_te_toca.map((r) => (
                      <li key={r.clave}>
                        <span className="imp-crece">
                          <b>{r.titulo}</b>
                          <small>{r.detalle}</small>
                        </span>
                        <span className="imp-der">
                          {r.valor}
                          {r.fundamento && <small>{r.fundamento}</small>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="imp-aviso">{v.lo_que_toca.no_te_toca.length ? v.lo_que_toca.nota : `${v.lo_que_toca.nota} Con ese perfil, todo lo de arriba te toca.`}</p>
                {nivel.escribe && (
                  <button type="button" className="boton imp-abajo" onClick={() => setPerfil(true)}>
                    Cambió algo
                  </button>
                )}
              </Hoja>
            </>
          ) : (
            <Hoja titulo="Lo que te toca">
              <p className="imp-aviso">Dinos tu régimen y aquí verás qué te toca y qué no. Sin él no se afirma nada.</p>
              {nivel.escribe && (
                <button type="button" className="boton pri" onClick={() => setPerfil(true)}>
                  Elegir mi régimen
                </button>
              )}
              <AvisoDeReglas />
            </Hoja>
          )}
        </div>
      )}

      {v.sin_reglas && (
        <div className="imp-doce">
          {v.faltan.length > 0 && (
            <Hoja titulo="Lo que falta" extra={`${v.faltan.length}`}>
              <ul className="imp-renglones">
                {v.faltan.map((f) => (
                  <li key={f.clave}>
                    <span className="imp-crece">
                      <b>{f.titulo}</b>
                      <small>{f.detalle}</small>
                    </span>
                    <span className="imp-der">{f.estado === "por_confirmar" ? "Por confirmar" : "Por publicarse"}</span>
                  </li>
                ))}
              </ul>
            </Hoja>
          )}
          <Hoja titulo="Lo que ya se sabe">
            {v.sabidas.length > 0 ? (
              <ul className="imp-renglones">
                {v.sabidas.map((s) => (
                  <li key={s.clave}>
                    <span className="imp-crece">
                      <b>{s.titulo}</b>
                      <small>{s.detalle}</small>
                    </span>
                    <span className="imp-der">
                      <b className="imp-bien">{s.vigente_de === ejercicio ? "Vigente" : `De ${s.vigente_de}`}</b>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="imp-aviso">Todavía no hay reglas de topes cargadas.</p>
            )}
            <AvisoDeReglas />
          </Hoja>
        </div>
      )}
      <p className="imp-pie">Nodo no usa las cifras de {ejercicio - 1} como si fueran de {ejercicio}. Quien cuida las reglas las aprueba con su fuente antes de que cuenten.</p>

      <Dialogo abierto={abierta === "reglas"} onCerrar={() => setAbierta(null)} titulo="Con qué reglas se calculó" clase="imp-ficha">
        <Reglas reglas={v.reglas} ejercicio={ejercicio} alCerrar={() => setAbierta(null)} />
      </Dialogo>
      <Dialogo abierto={vaso !== undefined} onCerrar={() => setAbierta(null)} titulo={vaso ? `Tope de ${vaso.nombre.toLowerCase()}` : ""} clase="imp-ficha">
        {vaso && <HojaDeTope v={vaso} ejercicio={ejercicio} hayMas={v.vasos.length > 1} alCerrar={() => setAbierta(null)} />}
      </Dialogo>
      <Dialogo abierto={perfil} onCerrar={() => setPerfil(false)} titulo="Tu perfil fiscal" clase="imp-ficha">
        {resumen.datos ? (
          <FormaPerfil
            areaId={areaId}
            ejercicio={ejercicio}
            actual={resumen.datos.perfil}
            catalogo={resumen.datos.catalogo.regimenes}
            alGuardar={() => {
              setPerfil(false);
              lectura.recargar();
            }}
            alCancelar={() => setPerfil(false)}
          />
        ) : (
          <Cargando que="tu perfil" />
        )}
      </Dialogo>
    </section>
  );
}
