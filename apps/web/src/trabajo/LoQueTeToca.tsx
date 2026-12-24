import { type FormEvent, type ReactNode, useId, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { montoTexto, numero, pesosEnteros } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { DibujoDeBloques, DibujoDeMitades, DibujoDeReparto } from "./TocaDibujos.tsx";
import { EditarEmpleo } from "./EditarEmpleo.tsx";
import { type AguinaldoYVacaciones, TarjetaAguinaldo } from "./TarjetaAguinaldo.tsx";
import "./toca.css";

// «Lo que te toca» en Trabajo: aguinaldo y vacaciones, utilidades (PTU) y lo que toca si te vas. Todo lo calcula el servidor
// (lo_que_te_toca); aquí solo se cuenta. Es un estimado antes de impuestos y no es asesoría legal ni fiscal.

interface Renglon {
  clave: string;
  grupo: "siempre" | "despido" | "aparte";
  monto: string | null;
  estado: "ok" | "no_toca" | "falta_dato" | "depende";
  articulo: string;
  razon: string | null;
  base: { dias?: number; trabajados?: number; por_dia?: string; anios?: number; porcentaje?: number; desde?: string; hasta?: string; pagado?: string; pagado_el?: string | null; devengados?: number; proporcionales?: number; criterio?: boolean };
}
interface Ptu {
  ejercicio: number;
  estado: "falta_empresa" | "faltan_tus_datos" | "falta_tope_confianza" | "otra_moneda" | "ok";
  faltan: string[];
  fecha_limite: string;
  fecha_limite_empresa: string;
  fecha_limite_persona: string;
  por_dias: string | null;
  por_sueldo: string | null;
  valor_del_dia: string | null;
  por_cada_peso: number | null;
  sueldo_que_cuenta: string | null;
  total: string | null;
  topado: boolean;
  tres_meses: string | null;
  promedio_3_anios: string | null;
  maximo: string | null;
  maximo_origen: "tres_meses" | "promedio" | null;
  exento: string | null;
  avisos: string[];
  no_toca: { texto: string; articulo: string }[];
}
interface Salida {
  motivo: "renuncia" | "despido";
  periodo: "Semanal" | "Catorcenal" | "Quincenal" | "Mensual";
  estado: "ok" | "falta_ingreso" | "falta_sueldo" | "fechas_mal";
  anios: number;
  sueldo_diario: string | null;
  salario_integrado: string | null;
  renglones: Renglon[];
  total_siempre: string | null;
  total_despido: string | null;
  total: string | null;
  no_incluye: string[];
  exento: { limite: string; monto: string; anios: number } | null;
  reclamar: { plazo: string; articulo: string; hasta: string };
  avisos: string[];
}
interface Comparacion {
  renglones: { clave: "finiquito" | "tres_meses" | "prima_antiguedad"; ofrecen: string; no_viene: boolean; estimado: string | null; falta: string | null; sobra: string; sin_prestaciones: boolean; articulo: string }[];
  ofrecen: string;
  estimado: string;
  falta: string;
  resultado: "menos" | "igual_o_mejor";
  mensaje: string | null;
  incompleta: boolean;
}
interface Valor {
  ejercicio: number;
  monto: string;
  fundamento: string | null;
  fuente: string | null;
  comprobado_el: string | null;
}
interface Entrada {
  a_repartir: string | null;
  dias_todos: number | null;
  sueldos_todos: string | null;
  mis_dias: number | null;
  mi_sueldo: string | null;
  confianza: boolean;
  sindicalizado_max_diario: string | null;
  promedio_3_anios: string | null;
  patron: "empresa" | "persona";
  guardado: boolean;
  mis_dias_de: "tuyo" | "fechas";
  mi_sueldo_de: "tuyo" | "recibos" | null;
}
interface Toca {
  hoy: string;
  empleo: string;
  nombre: string;
  moneda: string;
  empleos: { empleo: string; nombre: string }[];
  falta_de_empleo: "ingreso" | "sueldo" | null;
  ejercicio: number;
  al_dia: { parametros: boolean; reparto: boolean };
  utilidades: { entrada: Entrada; de_recibos: { recibos: number; sueldo: string } | null; calculo: Ptu; pagado: { recibo: string; fecha: string; monto: string } | null; puede_registrar_pago: boolean; falta_uma: number | null };
  si_te_vas: { entrada: { motivo: "renuncia" | "despido"; ultimo_dia: string; ingreso: string | null }; calculo: Salida; comparacion: Comparacion | null; parametros: { salario_minimo: Valor | null; uma: Valor | null; falta_salario_minimo: number | null; falta_uma: number | null } };
  reglas: { clave: string; titulo: string; texto: string; valor: string | null; fuente: string }[];
  aviso: string;
}
interface Resumen {
  hoy: string;
  empleos: { empleo: string; nombre: string; moneda: string; sueldo_fijo?: boolean; aguinaldo_y_vacaciones?: AguinaldoYVacaciones }[];
}

const MOTIVO = "desde Lo que te toca";
const PESTANAS = [
  ["", "Aguinaldo y vacaciones"],
  ["utilidades", "Utilidades"],
  ["si-te-vas", "Si te vas"],
] as const;
const fechaLarga = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" });
const fechaDia = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "long" });
const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
/** Los totales van en pesos enteros, como en el diseño; el sueldo diario y lo que se ofrece, exactos y sin «.00» si son redondos. */
const pesosCortos = (m: string, moneda: string) => (moneda === "MXN" ? pesosEnteros(Math.round(Number(m) * 100)) : montoTexto(String(Math.round(Number(m))), moneda));
const exactos = (m: string, moneda: string) => montoTexto(m, moneda).replace(/\.00(?= |$)/, "");
const articulos = (a: string) => `${/ y |, | a /.test(a) ? "artículos" : "artículo"} ${a}`;
const mesesDeSueldo = (total: number, tresMeses: number): string => {
  const m = total / (tresMeses / 3);
  if (m < 0.5) return "Es menos de medio mes de sueldo.";
  if (m < 0.85) return "Es más de medio mes de sueldo.";
  if (m < 0.98) return "Es un poco menos de un mes de sueldo.";
  if (m <= 1.02) return "Es un mes de sueldo.";
  return `Son ${numero(Math.round(m * 10) / 10)} meses de sueldo.`;
};

export function LoQueTeTocaDeArea({ areaId, pestana }: { areaId: string; pestana?: string | undefined }) {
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
  return <Pagina areaId={area.area} nombre={area.nombre} administras={area.administras} pestana={pestana === "utilidades" || pestana === "si-te-vas" ? pestana : ""} />;
}

function Pagina({ areaId, nombre, administras, pestana }: { areaId: string; nombre: string; administras: boolean; pestana: "" | "utilidades" | "si-te-vas" }) {
  const [empleo, setEmpleo] = useState("");
  const [motivoDeSalida, setMotivoDeSalida] = useState<"renuncia" | "despido">("despido");
  const [ultimoDia, setUltimoDia] = useState("");
  const [ingreso, setIngreso] = useState("");
  const [oferta, setOferta] = useState<Record<string, string> | null>(null);
  const [dialogo, setDialogo] = useState<"datos" | "pago" | "reglas" | "oferta" | null>(null);
  const entrada = { area: areaId, ...(empleo ? { empleo } : {}), salida: { motivo: motivoDeSalida, ...(ultimoDia ? { ultimo_dia: ultimoDia } : {}), ...(ingreso ? { ingreso } : {}) }, ...(oferta ? { oferta } : {}) };
  const lectura = useAccion<Toca>(pestana === "" ? null : "trabajo.lo_que_te_toca", entrada);
  const resumen = useAccion<Resumen>(pestana === "" ? "trabajo.resumen_trabajo" : null, { area: areaId, campos: ["empleos"] });
  const titulo = useId();
  const d = lectura.datos;
  const empleos = pestana === "" ? (resumen.datos?.empleos ?? []).map((e) => ({ empleo: e.empleo, nombre: e.nombre })) : (d?.empleos ?? []);
  const recargar = () => {
    lectura.recargar();
    resumen.recargar();
  };
  const anioDeLey = (d?.hoy ?? new Date().toISOString()).slice(0, 4);

  return (
    <div className="pagina toca" data-area="trabajo">
      <Atras a={`/a/${areaId}`} nombre={nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina" id={titulo}>
          Lo que te toca
        </h1>
      </div>
      {empleos.length > 1 && (
        <Selector etiqueta="Empleo" value={empleo || (pestana === "" ? resumen.datos?.empleos[0]?.empleo : d?.empleo) || ""} onChange={(e) => setEmpleo(e.target.value)}>
          {empleos.map((e) => (
            <option key={e.empleo} value={e.empleo}>
              {e.nombre}
            </option>
          ))}
        </Selector>
      )}
      <nav className="toca-pestanas" aria-label="Lo que te toca" data-pestanas>
        {PESTANAS.map(([ruta, texto]) => (
          <Link key={ruta} replace href={`/a/${areaId}/trabajo/toca${ruta ? `/${ruta}` : ""}`} aria-current={ruta === pestana ? "page" : undefined}>
            {texto}
          </Link>
        ))}
        <Link href={`/a/${areaId}/trabajo/fondo`}>Tu fondo de ahorro</Link>
      </nav>
      <p className="toca-aviso">
        <span>
          <b>Es un estimado</b> antes de impuestos, con la Ley Federal del Trabajo vigente en {anioDeLey}. No es asesoría legal ni fiscal.
        </span>
        {pestana !== "" && (
          <button type="button" className="boton" onClick={() => setDialogo("reglas")}>
            Ver reglas y fuentes
          </button>
        )}
      </p>

      {pestana === "" && <Aguinaldo areaId={areaId} lectura={resumen} empleo={empleo} />}
      {pestana !== "" && lectura.error && <ErrorCarga que="lo que te toca" error={lectura.error} reintentar={lectura.recargar} />}
      {pestana !== "" && !d && !lectura.error && <Cargando que="lo que te toca" />}
      {pestana !== "" && d && (
        <>
          {!d.al_dia.parametros && !d.al_dia.reparto && <SinActualizar areaId={areaId} administras={administras} alActualizar={recargar} />}
          {pestana === "utilidades" && <Utilidades d={d} areaId={areaId} abrir={setDialogo} />}
          {pestana === "si-te-vas" && (
            <SiTeVas
              d={d}
              areaId={areaId}
              motivo={motivoDeSalida}
              setMotivo={setMotivoDeSalida}
              ultimoDia={ultimoDia || d.si_te_vas.entrada.ultimo_dia}
              setUltimoDia={setUltimoDia}
              ingreso={ingreso || d.si_te_vas.entrada.ingreso || ""}
              setIngreso={setIngreso}
              abrir={setDialogo}
            />
          )}
          <DatosDelReparto abierto={dialogo === "datos"} d={d} areaId={areaId} onCerrar={() => setDialogo(null)} alGuardar={recargar} />
          <YaMePagaron abierto={dialogo === "pago"} d={d} areaId={areaId} onCerrar={() => setDialogo(null)} alGuardar={recargar} />
          <Reglas abierto={dialogo === "reglas"} d={d} areaId={areaId} onCerrar={() => setDialogo(null)} alGuardar={recargar} />
          <Oferta abierto={dialogo === "oferta"} d={d} oferta={oferta} setOferta={setOferta} onCerrar={() => setDialogo(null)} />
        </>
      )}
    </div>
  );
}

function SinActualizar({ areaId, administras, alActualizar }: { areaId: string; administras: boolean; alActualizar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function actualizar() {
    setOcupado(true);
    try {
      await accion("trabajo.actualizar_trabajo", { area: areaId, motivo: "puesta al día desde Lo que te toca" });
      alActualizar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <div className="hoja toca-ponerse-al-dia">
      <p>Esta área se hizo antes de «Lo que te toca»: puedes ver los cálculos, pero para guardar datos hay que ponerla al día.</p>
      {administras ? (
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void actualizar()}>
          Poner al día
        </button>
      ) : (
        <p className="gris">Pídeselo a quien administra el área.</p>
      )}
    </div>
  );
}

// ---------- aguinaldo y vacaciones: la tarjeta de siempre ----------

function Aguinaldo({ areaId, lectura, empleo }: { areaId: string; lectura: ReturnType<typeof useAccion<Resumen>>; empleo: string }) {
  if (lectura.error) return <ErrorCarga que="el aguinaldo" error={lectura.error} reintentar={lectura.recargar} />;
  const r = lectura.datos;
  if (!r) return <Cargando que="el aguinaldo" />;
  const e = r.empleos.find((x) => x.empleo === empleo) ?? r.empleos[0];
  if (!e?.aguinaldo_y_vacaciones) return <p className="estado">Aún no hay un empleo en esta área. Créalo desde «Editar el empleo».</p>;
  return (
    <div className="toca-aguinaldo">
      <TarjetaAguinaldo areaId={areaId} empleo={e.empleo} nombre={e.nombre} moneda={e.moneda} hoy={r.hoy} datos={e.aguinaldo_y_vacaciones} />
    </div>
  );
}

// ---------- utilidades ----------

function Utilidades({ d, areaId, abrir }: { d: Toca; areaId: string; abrir: (x: "datos" | "pago") => void }) {
  const nivel = useNivel(areaId);
  const u = d.utilidades;
  const c = u.calculo;
  const m = (x: string | null) => (x === null ? null : <Mascara texto={exactos(x, d.moneda)} />);
  const entero = (x: string | null) => (x === null ? null : <Mascara texto={pesosCortos(x, d.moneda)} />);
  const pagadoYa = u.pagado;
  const limite = fechaLarga(c.fecha_limite);
  const sueldoDe = u.entrada.mi_sueldo_de === "tuyo" ? "Los pusiste tú" : u.de_recibos ? `Salen de tus ${u.de_recibos.recibos} recibos de nómina` : "Aún no hay sueldo";
  const empresaCompleta = !c.faltan.some((f) => ["a_repartir", "dias_todos", "sueldos_todos"].includes(f)) && c.estado !== "falta_empresa";
  const tusDatosCompletos = u.entrada.mis_dias !== null && u.entrada.mi_sueldo !== null;
  const proporcion = c.total !== null && c.maximo !== null ? Math.min(1, Number(c.total) / Number(c.maximo)) : 0;

  const titulos: Record<Ptu["estado"], string> = { ok: "", falta_empresa: "Falta saber cuánto ganó la empresa", faltan_tus_datos: "Faltan tus días o tu sueldo", falta_tope_confianza: "Falta el tope de personal de confianza", otra_moneda: "Las utilidades se reparten en pesos" };
  const explica: Record<Ptu["estado"], string> = {
    ok: "",
    falta_empresa: "Sin ese dato cualquier número sería inventado. La empresa lo sabe cuando presenta su declaración, a más tardar en marzo.",
    faltan_tus_datos: "Con tus días trabajados y tu sueldo del año se calcula tu parte.",
    falta_tope_confianza: "Para personal de confianza el sueldo cuenta hasta el del sindicalizado que más gana, más 20 %. Falta ese sueldo.",
    otra_moneda: "Este empleo está en otra moneda, y las utilidades se calculan en pesos: usa lo que te diga la empresa.",
  };
  return (
    <>
      <section className="hoja toca-heroe" aria-label={`Utilidades de ${c.ejercicio}`}>
        <div className="toca-heroe-texto">
          <p className="toca-etiqueta">Utilidades de {c.ejercicio} (PTU)</p>
          {c.estado === "ok" && c.total !== null ? (
            <>
              <p className="toca-cifra">{entero(c.total)}</p>
              <p className="gris">{c.tres_meses !== null && mesesDeSueldo(Number(c.total), Number(c.tres_meses))} Te las deben pagar a más tardar el {limite}.</p>
            </>
          ) : (
            <>
              <p className="toca-cifra chica">{titulos[c.estado]}</p>
              <p className="gris">{explica[c.estado]}</p>
            </>
          )}
          {pagadoYa && (
            <p className="toca-pagado">
              Ya te las pagaron: {m(pagadoYa.monto)} el {fechaLarga(pagadoYa.fecha)}.
            </p>
          )}
          {nivel.escribe && (
            <div className="toca-botones">
              <button type="button" className="boton pri" onClick={() => abrir("datos")}>
                {c.estado === "falta_empresa" ? "Tengo el proyecto" : c.estado === "ok" ? "Cambiar los datos" : "Completar los datos"}
              </button>
              {c.estado === "ok" && !pagadoYa && u.puede_registrar_pago && (
                <button type="button" className="boton" onClick={() => abrir("pago")}>
                  Ya me pagaron
                </button>
              )}
            </div>
          )}
          {c.estado === "ok" && !pagadoYa && !u.puede_registrar_pago && <p className="gris">Para anotar el pago, quien administra el área activa la parte de nómina.</p>}
        </div>
        <ol className="toca-pasos">
          <li>
            <DibujoDeReparto pendiente={c.estado === "falta_empresa"} />
            <b>{c.estado === "falta_empresa" ? "Lo que se reparte" : (m(u.entrada.a_repartir) ?? "")}</b>
            <span>{c.estado === "falta_empresa" ? "Falta" : "La décima parte de lo que ganó la empresa es para todos"}</span>
          </li>
          <li>
            <DibujoDeMitades pendiente={c.estado === "falta_empresa"} />
            <b>{c.estado === "falta_empresa" ? "Días y sueldos de todos" : <>{m(u.entrada.a_repartir === null ? null : (Number(u.entrada.a_repartir) / 2).toFixed(2))} y {m(u.entrada.a_repartir === null ? null : (Number(u.entrada.a_repartir) / 2).toFixed(2))}</>}</b>
            <span>{c.estado === "falta_empresa" ? "Falta" : "Una mitad va por días y la otra por sueldo"}</span>
          </li>
          <li>
            <DibujoDeBloques pendiente={c.estado !== "ok"} />
            <b>{c.estado === "ok" ? <>{entero(c.por_dias)} y {entero(c.por_sueldo)}</> : "Tus días y tu sueldo"}</b>
            <span>{c.estado === "ok" ? "Tu parte de cada mitad" : u.entrada.mis_dias !== null && u.entrada.mi_sueldo !== null ? <>Ya están: {u.entrada.mis_dias} días y {m(u.entrada.mi_sueldo)}</> : "Falta"}</span>
          </li>
        </ol>
      </section>

      {c.estado === "ok" ? (
        <div className="toca-dos">
          <section className="hoja" aria-labelledby="toca-sale">
            <h2 id="toca-sale">De dónde sale</h2>
            <ul className="toca-renglones">
              <li>
                <i className="marca dias" aria-hidden="true" />
                <div className="crece">
                  <b>Por tus días</b>
                  <small>
                    {u.entrada.mis_dias} días por {m(c.valor_del_dia)}. Los {m(c.valor_del_dia)} salen de {m((Number(u.entrada.a_repartir) / 2).toFixed(2))} entre {numero(u.entrada.dias_todos ?? 0)} días de todos
                  </small>
                </div>
                <span className="monto">{entero(c.por_dias)}</span>
              </li>
              <li>
                <i className="marca sueldo" aria-hidden="true" />
                <div className="crece">
                  <b>Por tu sueldo</b>
                  <small>
                    {numero(Math.round((c.por_cada_peso ?? 0) * 10000) / 100)} centavos por cada peso de los {m(c.sueldo_que_cuenta)} que ganaste, sin aguinaldo ni extras
                  </small>
                </div>
                <span className="monto">{entero(c.por_sueldo)}</span>
              </li>
              <li className="suma">
                <div className="crece">
                  <b>{c.topado ? "Te tocarían, con el máximo" : "Te tocarían"}</b>
                </div>
                <span className="monto">{entero(c.total)}</span>
              </li>
            </ul>
            {c.avisos.map((a) => (
              <p key={a} className="gris">
                {a}
              </p>
            ))}
          </section>
          <section className="hoja" aria-labelledby="toca-maximo">
            <h2 id="toca-maximo" className="toca-doble">
              <span>{c.topado ? "Llegaste al máximo" : proporcion > 0.7 ? "Cerca del máximo" : "Lejos del máximo"}</span>
              <small className="gris">{c.maximo_origen === "promedio" ? "Tu promedio de 3 años" : "3 meses de sueldo"}</small>
            </h2>
            <div className="toca-barra" role="img" aria-label={`Te tocaría ${Math.round(proporcion * 100)} % del máximo`}>
              <span style={{ width: `${Math.round(proporcion * 100)}%` }} />
            </div>
            <p className="toca-extremos">
              <span>{entero(c.total)}</span>
              <span>{entero(c.maximo)}</span>
            </p>
            <p>{c.topado ? "Lo que te tocaría pasa del máximo, y se paga solo hasta ahí." : c.promedio_3_anios === null ? "Si tu promedio de los últimos tres años fuera mayor, contaría ese." : c.maximo_origen === "promedio" ? "Cuenta tu promedio de 3 años porque es mayor que 3 meses de sueldo." : "Cuenta 3 meses de sueldo porque es mayor que tu promedio de 3 años."}</p>
            <p className="gris">
              {c.exento !== null ? <>De esto, {entero(c.exento)} no pagan impuesto (15 UMA).</> : <>La parte que no paga impuesto son 15 UMA. Falta la UMA de {u.falta_uma ?? Number(c.fecha_limite.slice(0, 4))} para decir cuánto es.</>}
            </p>
          </section>
        </div>
      ) : (
        <div className="toca-dos">
          <section className="hoja" aria-labelledby="toca-sabe">
            <h2 id="toca-sabe">Lo que ya se sabe</h2>
            <ul className="toca-renglones">
              <li>
                <div className="crece">
                  <b>Lo más que te puede tocar</b>
                  <small>{c.maximo_origen === "promedio" ? "Tu promedio de tres años, que pasa de tres meses de sueldo" : "Tres meses de sueldo, salvo que tu promedio de tres años sea mayor"}</small>
                </div>
                <span className="monto">{c.maximo === null ? "Falta el sueldo" : entero(c.maximo)}</span>
              </li>
              <li>
                <div className="crece">
                  <b>Fecha límite de pago</b>
                  <small>{u.entrada.patron === "persona" ? `Si tu patrón es una persona. Si es una empresa, el ${fechaDia(c.fecha_limite_empresa)}` : `Si tu patrón es una empresa. Si es una persona, el ${fechaDia(c.fecha_limite_persona)}`}</small>
                </div>
                <span className="monto">{fechaDia(c.fecha_limite)}</span>
              </li>
            </ul>
          </section>
          <NoToca items={c.no_toca} />
        </div>
      )}

      <section className="hoja" aria-labelledby="toca-revisar">
        <h2 id="toca-revisar">Lo que conviene revisar</h2>
        <ul className="toca-renglones dos">
          <li>
            <div className="crece">
              <b>Tus días y tu sueldo</b>
              <small>{u.entrada.mis_dias_de === "fechas" ? "Los días salen de las fechas de tu empleo: confírmalos. " : ""}{sueldoDe}</small>
            </div>
            <span className={tusDatosCompletos ? "estado-ok" : "estado-falta"}>{tusDatosCompletos ? "Completos" : "Faltan"}</span>
          </li>
          <li>
            <div className="crece">
              <b>Los datos de la empresa</b>
              <small>Copiados del proyecto que puso a la vista</small>
            </div>
            <span className={empresaCompleta ? "estado-ok" : "estado-falta"}>{empresaCompleta ? "Completos" : "Faltan"}</span>
          </li>
          <li>
            <div className="crece">
              <b>Puedes opinar sobre el proyecto</b>
              <small>Desde que lo ponen a la vista</small>
            </div>
            <span className="monto">artículo 125</span>
          </li>
          <li>
            <div className="crece">
              <b>Si no las cobras</b>
              <small>Se suman al reparto del año siguiente</small>
            </div>
            <span className="monto">artículo 122</span>
          </li>
        </ul>
      </section>
    </>
  );
}

function NoToca({ items }: { items: { texto: string; articulo: string }[] }) {
  return (
    <section className="hoja" aria-labelledby="toca-no">
      <h2 id="toca-no">Puede que no toque</h2>
      <ul className="toca-lista">
        {items.map((i) => (
          <li key={i.texto}>
            {i.texto} <small className="gris">{i.articulo}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- si te vas ----------

function SiTeVas({ d, areaId, motivo, setMotivo, ultimoDia, setUltimoDia, ingreso, setIngreso, abrir }: { d: Toca; areaId: string; motivo: "renuncia" | "despido"; setMotivo: (m: "renuncia" | "despido") => void; ultimoDia: string; setUltimoDia: (f: string) => void; ingreso: string; setIngreso: (f: string) => void; abrir: (x: "oferta") => void }) {
  const s = d.si_te_vas.calculo;
  const p = d.si_te_vas.parametros;
  const m = (x: string | null) => (x === null ? null : <Mascara texto={exactos(x, d.moneda)} />);
  const entero = (x: string | null) => (x === null ? null : <Mascara texto={pesosCortos(x, d.moneda)} />);
  const despido = motivo === "despido";
  const completar = <EditarEmpleo areaId={areaId} empleo={d.empleo} principal />;
  const anioSalida = Number(ultimoDia.slice(0, 4));
  const faltas: Record<string, string> = { falta_ingreso: `Para calcularlo falta la fecha de ingreso de «${d.nombre}».`, falta_sueldo: `Para calcularlo falta el sueldo por periodo de «${d.nombre}». Un empleo que se paga por hora o por turno no tiene un sueldo fijo del que sacar lo que toca.`, fechas_mal: "El último día no puede ser antes de la fecha en que entraste." };
  const grupo = (g: Renglon["grupo"]) => s.renglones.filter((r) => r.grupo === g);

  const detalle = (r: Renglon): ReactNode => {
    const b = r.base;
    switch (r.clave) {
      case "ultimo_periodo":
        return <>Del {fechaDia(b.desde!)} al {fechaDia(b.hasta!)}, {b.dias} días por {m(b.por_dia ?? null)}</>;
      case "vacaciones":
        if (b.anios === 0) return <>{numero(b.dias ?? 0)} días, la parte de lo que llevas del primer año (artículo 79)</>;
        if (!b.proporcionales) return <>Los {numero(b.dias ?? 0)} días que ganas al cumplir {b.anios} años</>;
        return (
          <>
            {numero(b.devengados ?? 0)} días ganados y {numero(b.proporcionales)} de este año de servicio. Los proporcionales son un criterio, no una regla segura de la ley
          </>
        );
      case "prima_vacacional":
        return <>{b.porcentaje} % de esas vacaciones</>;
      case "aguinaldo":
        if (r.razon === "pagado") return <>Ya te lo pagaron completo{b.pagado_el ? ` el ${fechaDia(b.pagado_el)}` : ""}</>;
        if (b.pagado && Number(b.pagado) > 0) return <>Te tocan {b.dias} días por {m(b.por_dia ?? null)} y ya te pagaron {m(b.pagado)}</>;
        return <>{b.dias} días por {m(b.por_dia ?? null)}, por los {b.trabajados} días que llevas del año</>;
      case "tres_meses":
        return r.estado === "no_toca" ? "Es por un despido sin causa" : <>90 días por {m(b.por_dia ?? null)}, tu sueldo con prestaciones</>;
      case "prima_antiguedad":
        if (r.estado === "no_toca") return `Al renunciar pide 15 años; llevas ${b.anios}`;
        if (r.estado === "falta_dato") return r.razon === "otra_moneda" ? "El tope es en pesos y este empleo está en otra moneda" : `Falta el salario mínimo de ${anioSalida}`;
        return <>12 días por año, {numero(b.anios ?? 0)} años, a {m(b.por_dia ?? null)} por día</>;
      case "veinte_dias":
        return "Solo en ciertos casos: si no te pueden reinstalar o si tú te vas por una falta grave del patrón";
      default:
        return "Si hay juicio y lo ganas, hasta 12 meses";
    }
  };
  const titulo = (r: Renglon) =>
    ({ ultimo_periodo: { Quincenal: "Tu última quincena", Semanal: "Tu última semana", Catorcenal: "Tu última catorcena", Mensual: "Tu último mes" }[s.periodo], vacaciones: "Vacaciones", prima_vacacional: "Prima vacacional", aguinaldo: "Aguinaldo", tres_meses: "Tres meses de sueldo", prima_antiguedad: "Prima de antigüedad", veinte_dias: "20 días por año", sueldos_caidos: "Sueldos caídos" })[r.clave];
  const cifra = (r: Renglon): ReactNode => (r.estado === "falta_dato" ? "Falta un dato" : r.estado === "depende" && r.monto === null ? "Depende" : r.estado === "no_toca" ? "No toca" : entero(r.monto));
  const fila = (r: Renglon, i: number) => (
    <li key={r.clave} className={r.estado === "ok" ? undefined : "apagado"}>
      <i className={`marca g${i}`} aria-hidden="true" />
      <div className="crece">
        <b>{titulo(r)}</b>
        <small>{detalle(r)}</small>
      </div>
      <span className="der">
        <span className="monto">{cifra(r)}</span>
        <small>{articulos(r.articulo)}</small>
      </span>
    </li>
  );

  const barra = s.renglones.filter((r) => r.grupo !== "aparte" && r.monto !== null && Number(r.monto) > 0).map((r, i) => ({ clave: r.clave, valor: Number(r.monto), i }));

  return (
    <>
      <section className="hoja toca-salida">
        <div className="toca-formulario">
          <div className="segmentos ancho" role="group" aria-label="Por qué te vas">
            <button type="button" aria-pressed={!despido} onClick={() => setMotivo("renuncia")}>
              Renuncio
            </button>
            <button type="button" aria-pressed={despido} onClick={() => setMotivo("despido")}>
              Me despiden
            </button>
          </div>
          <div className="toca-fechas">
            <Campo etiqueta="Último día" type="date" value={ultimoDia} onChange={(e) => setUltimoDia(e.target.value)} />
            <Campo etiqueta="Entraste" type="date" value={ingreso} onChange={(e) => setIngreso(e.target.value)} />
          </div>
          {s.estado !== "ok" ? (
            <div className="toca-falta">
              <p>{faltas[s.estado]}</p>
              {s.estado !== "fechas_mal" && completar}
            </div>
          ) : (
            <>
              <p className="toca-etiqueta">{despido ? "Liquidación" : "Finiquito"}, antes de impuestos</p>
              <p className="toca-cifra">{entero(s.total)}</p>
              <p className="gris">
                {despido ? (
                  <>
                    {entero(s.total_siempre)} que te tocan siempre y {s.total_despido !== null && entero(s.total_despido)} por el despido sin causa.
                  </>
                ) : (
                  "Te toca aunque renuncies. Es lo que ya ganaste con tu trabajo."
                )}
                {s.no_incluye.includes("prima_antiguedad") && " El total no incluye la prima de antigüedad: falta un dato."}
              </p>
              <button type="button" className="boton pri" onClick={() => abrir("oferta")}>
                Comparar con lo que me ofrecen
              </button>
            </>
          )}
        </div>
        {s.estado === "ok" && (
          <>
            <DibujoDeBloques barra={barra} />
            <div className="toca-detalle">
              <h2 className="toca-grupo">Te toca siempre</h2>
              <ul className="toca-renglones">{grupo("siempre").map((r, i) => fila(r, i))}</ul>
              <h2 className="toca-grupo">{despido ? "Por el despido" : "Lo que no toca al renunciar"}</h2>
              <ul className="toca-renglones">{grupo("despido").map((r, i) => fila(r, i + 4))}</ul>
              {!despido && (
                <>
                  <h2 className="toca-grupo">Ten a la mano</h2>
                  <ul className="toca-renglones">
                    <li>
                      <div className="crece">
                        <b>Utilidades de {d.utilidades.calculo.ejercicio}</b>
                        <small>Se cobran aunque ya no trabajes ahí</small>
                      </div>
                      <span className="der">
                        <span className="monto">{d.utilidades.calculo.total === null ? "Pídelas a la empresa" : entero(d.utilidades.calculo.total)}</span>
                        {d.utilidades.calculo.total !== null && <small>a más tardar el {fechaDia(d.utilidades.calculo.fecha_limite)}</small>}
                      </span>
                    </li>
                    <li>
                      <div className="crece">
                        <b>Un año para reclamar</b>
                        <small>Lo que no te paguen</small>
                      </div>
                      <span className="der">
                        <span className="monto">1 año</span>
                        <small>artículo 516</small>
                      </span>
                    </li>
                  </ul>
                </>
              )}
            </div>
          </>
        )}
      </section>

      {s.estado === "ok" && (
        <>
          {despido && (
            <div className="toca-dos">
              <section className="hoja" aria-labelledby="toca-suma">
                <h2 id="toca-suma">Puede sumarse</h2>
                <ul className="toca-renglones">
                  {grupo("aparte").map((r) => (
                    <li key={r.clave}>
                      <div className="crece">
                        <b>{titulo(r)}</b>
                        <small>{detalle(r)}</small>
                      </div>
                      <span className="der">
                        <span className="monto">{r.monto === null ? "Depende" : entero(r.monto)}</span>
                        <small>{articulos(r.articulo)}</small>
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="gris">No están en el total porque no siempre tocan. Si hubo causa justificada, tampoco tocan los tres meses.</p>
              </section>
              <Reclamar s={s} />
            </div>
          )}
          {!despido && <Reclamar s={s} />}
          <p className="toca-pie">
            Se cuenta tu último periodo como no pagado: si ya te pagaron una parte, réstala. Falta el impuesto, que calcula tu patrón.{" "}
            {despido && (s.exento ? (
              <>
                De los {entero(s.total_despido)} por el despido, unos {entero(s.exento.monto)} no pagan (Ley del ISR, artículo 93, fracción XIII).
              </>
            ) : (
              <>Falta la UMA de {p.falta_uma ?? anioSalida} para decir qué parte del despido no paga impuesto.</>
            ))}{" "}
            Tu contrato puede darte más que la ley.
          </p>
        </>
      )}
    </>
  );
}

function Reclamar({ s }: { s: Salida }) {
  const despido = s.motivo === "despido";
  return (
    <section className="hoja" aria-labelledby="toca-reclamar">
      <h2 id="toca-reclamar">{despido ? "Tienes 2 meses para reclamar" : "Tienes 1 año para reclamar"}</h2>
      <p>
        {despido ? `Cuentan desde el día siguiente a tu salida (artículo 518). Primero se pide conciliación: es gratis y detiene el plazo.` : "Lo que no te paguen se puede reclamar durante un año (artículo 516). Primero se pide conciliación: es gratis y detiene el plazo."}
      </p>
      <ul className="toca-renglones">
        <li>
          <div className="crece">
            <b>Antes de firmar</b>
            <small>Lee el papel completo y pide que venga cada renglón</small>
          </div>
        </li>
        <li>
          <div className="crece">
            <b>Si no te cuadra</b>
            <small>La Procuraduría de la Defensa del Trabajo asesora gratis</small>
          </div>
        </li>
      </ul>
    </section>
  );
}

// ---------- ventanas ----------

const dinero = (v: string | null) => (v === null ? "" : String(Number(v)));
const aNumero = (v: string) => (v.trim() === "" ? null : Number(v.replace(/[$,\s]/g, "")));

function DatosDelReparto({ abierto, d, areaId, onCerrar, alGuardar }: { abierto: boolean; d: Toca; areaId: string; onCerrar: () => void; alGuardar: () => void }) {
  const e = d.utilidades.entrada;
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Datos del reparto" clase="toca-ficha" area="trabajo">
      {abierto && <FormaDeReparto d={d} e={e} areaId={areaId} onCerrar={onCerrar} alGuardar={alGuardar} />}
    </Dialogo>
  );
}

function FormaDeReparto({ d, e, areaId, onCerrar, alGuardar }: { d: Toca; e: Entrada; areaId: string; onCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const [repartir, setRepartir] = useState(dinero(e.a_repartir));
  const [diasTodos, setDiasTodos] = useState(e.dias_todos === null ? "" : String(e.dias_todos));
  const [sueldosTodos, setSueldosTodos] = useState(dinero(e.sueldos_todos));
  const [misDias, setMisDias] = useState(e.mis_dias === null ? "" : String(e.mis_dias));
  const [miSueldo, setMiSueldo] = useState(dinero(e.mi_sueldo));
  const [confianza, setConfianza] = useState(e.confianza);
  const [sindicalizado, setSindicalizado] = useState(dinero(e.sindicalizado_max_diario));
  const [promedio, setPromedio] = useState(dinero(e.promedio_3_anios));
  const [patron, setPatron] = useState<"empresa" | "persona">(e.patron);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      await accion("trabajo.definir_reparto_de_utilidades", {
        area: areaId,
        empleo: d.empleo,
        ejercicio: d.ejercicio,
        a_repartir: aNumero(repartir),
        dias_todos: aNumero(diasTodos),
        sueldos_todos: aNumero(sueldosTodos),
        mis_dias: aNumero(misDias),
        mi_sueldo: aNumero(miSueldo),
        confianza,
        sindicalizado_max_diario: confianza ? aNumero(sindicalizado) : null,
        promedio_3_anios: aNumero(promedio),
        patron,
        motivo: MOTIVO,
      });
      alGuardar();
      onCerrar();
    } catch (x) {
      setError(mensajeDe(x));
      avisar(mensajeDe(x));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <form onSubmit={(ev) => void guardar(ev)} className="toca-datos">
      <p className="gris">Están en el proyecto de reparto que la empresa debe poner a la vista. Si no lo encuentras, pídelo a la comisión de utilidades.</p>
      <div className="toca-campos">
        <fieldset>
          <legend>Lo de la empresa</legend>
          <Campo etiqueta="Lo que se reparte entre todos" ayuda="El 10 % de la utilidad" inputMode="decimal" value={repartir} onChange={(x) => setRepartir(x.target.value)} />
          <Campo etiqueta="Días de todos" inputMode="numeric" value={diasTodos} onChange={(x) => setDiasTodos(x.target.value)} />
          <Campo etiqueta="Sueldos de todos" inputMode="decimal" value={sueldosTodos} onChange={(x) => setSueldosTodos(x.target.value)} />
          <Selector etiqueta="Tu patrón es" value={patron} onChange={(x) => setPatron(x.target.value as "empresa" | "persona")} ayuda="Cambia la fecha límite de pago">
            <option value="empresa">Una empresa</option>
            <option value="persona">Una persona</option>
          </Selector>
        </fieldset>
        <fieldset>
          <legend>Lo tuyo</legend>
          <Campo etiqueta="Tus días" ayuda={e.mis_dias_de === "fechas" ? "Salen de las fechas de tu empleo: confírmalos" : "Los días que trabajaste en el año"} inputMode="numeric" value={misDias} onChange={(x) => setMisDias(x.target.value)} />
          <Campo etiqueta="Tu sueldo del año" ayuda="Sin aguinaldo ni extras" inputMode="decimal" value={miSueldo} onChange={(x) => setMiSueldo(x.target.value)} />
          <Campo etiqueta="Tu promedio de 3 años (si lo tienes)" ayuda="Lo que te repartieron en promedio los últimos tres años" inputMode="decimal" value={promedio} onChange={(x) => setPromedio(x.target.value)} />
          <label className="toca-casilla">
            <input type="checkbox" checked={confianza} onChange={(x) => setConfianza(x.target.checked)} />
            <span>
              Soy personal de confianza
              <small className="gris">Hay un tope para el sueldo que cuenta</small>
            </span>
          </label>
          {confianza && <Campo etiqueta="Salario diario del sindicalizado que más gana" inputMode="decimal" value={sindicalizado} onChange={(x) => setSindicalizado(x.target.value)} />}
        </fieldset>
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
        <button type="submit" className="boton pri" disabled={ocupado}>
          Guardar datos
        </button>
      </div>
    </form>
  );
}

function YaMePagaron({ abierto, d, areaId, onCerrar, alGuardar }: { abierto: boolean; d: Toca; areaId: string; onCerrar: () => void; alGuardar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Ya me pagaron" clase="toca-ficha" area="trabajo">
      {abierto && <FormaDePago d={d} areaId={areaId} onCerrar={onCerrar} alGuardar={alGuardar} />}
    </Dialogo>
  );
}

function FormaDePago({ d, areaId, onCerrar, alGuardar }: { d: Toca; areaId: string; onCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const [dinero, setDinero] = useState(d.utilidades.calculo.total ?? "");
  const [dia, setDia] = useState(d.hoy);
  const [ocupado, setOcupado] = useState(false);
  async function registrar(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    try {
      // el mismo recibo extraordinario de siempre: no hay otro camino que pueda contarlas dos veces
      const r = await accion<{ lote: string; neto: string }>("trabajo.registrar_recibo", {
        area: areaId,
        empleo: d.empleo,
        periodo_desde: dia,
        periodo_hasta: dia,
        fecha_pago: dia,
        tipo_nomina: "extraordinaria",
        percepciones: [{ tipo: "003", concepto: `Utilidades de ${d.ejercicio}`, importe: String(aNumero(String(dinero)) ?? 0) }],
        huella: `utilidades|${d.empleo}|${d.ejercicio}`,
        motivo: MOTIVO,
      });
      avisar(`Anotamos ${montoTexto(r.neto, d.moneda)} de utilidades`, () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshacer las utilidades anotadas" }).then(alGuardar, (x) => avisar(mensajeDe(x))));
      alGuardar();
      onCerrar();
    } catch (x) {
      avisar(mensajeDe(x));
    } finally {
      setOcupado(false);
    }
  }
  return (
      <form onSubmit={(ev) => void registrar(ev)}>
        <p className="gris">Se anota como un recibo extraordinario de nómina, con el concepto de utilidades. Si te equivocas, puedes deshacerlo.</p>
        <div className="toca-fechas">
          <Campo etiqueta="Cuánto te pagaron" inputMode="decimal" value={dinero} onChange={(x) => setDinero(x.target.value)} required />
          <Campo etiqueta="Día del pago" type="date" value={dia} onChange={(x) => setDia(x.target.value)} required />
        </div>
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            Anotar el pago
          </button>
        </div>
      </form>
  );
}

function Reglas({ abierto, d, areaId, onCerrar, alGuardar }: { abierto: boolean; d: Toca; areaId: string; onCerrar: () => void; alGuardar: () => void }) {
  const nivel = useNivel(areaId);
  const p = d.si_te_vas.parametros;
  const anio = Number(d.si_te_vas.entrada.ultimo_dia.slice(0, 4));
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Con qué reglas se calculó" clase="toca-ficha" area="trabajo">
      <ul className="toca-renglones reglas">
        {d.reglas.map((r) => (
          <li key={r.clave}>
            <div className="crece">
              <b>{r.titulo}</b>
              <small>{r.texto}</small>
              <small className="gris">{r.fuente}</small>
            </div>
            {r.valor && <span className="monto">{r.valor}</span>}
          </li>
        ))}
        <li>
          <div className="crece">
            <b>Salario mínimo general de {anio}</b>
            <small>{p.salario_minimo ? `${montoTexto(p.salario_minimo.monto, "MXN")} por día; el tope de la prima de antigüedad es el doble` : "Sin cargar todavía: la prima de antigüedad dice «Falta un dato»"}</small>
            {p.salario_minimo && <small className="gris">{[p.salario_minimo.fundamento, p.salario_minimo.fuente, p.salario_minimo.comprobado_el && `consultado el ${fechaLarga(p.salario_minimo.comprobado_el)}`].filter(Boolean).join(" · ")}</small>}
          </div>
        </li>
        <li>
          <div className="crece">
            <b>UMA de {anio}</b>
            <small>{p.uma ? `${montoTexto(p.uma.monto, "MXN")} por día` : "Sin cargar todavía: no se dice qué parte no paga impuesto"}</small>
            {p.uma && <small className="gris">{[p.uma.fundamento, p.uma.fuente, p.uma.comprobado_el && `consultado el ${fechaLarga(p.uma.comprobado_el)}`].filter(Boolean).join(" · ")}</small>}
          </div>
        </li>
      </ul>
      <p className="gris">Las cifras de cada año se cargan con su fuente y una persona las aprueba: Nodo no las usa solas.</p>
      {nivel.escribe && d.al_dia.parametros && (p.falta_salario_minimo !== null || p.falta_uma !== null) && <CargarValores d={d} areaId={areaId} anio={anio} alGuardar={alGuardar} />}
      <div className="acciones">
        <button type="button" className="boton pri" onClick={onCerrar}>
          Cerrar
        </button>
      </div>
    </Dialogo>
  );
}

function CargarValores({ d, areaId, anio, alGuardar }: { d: Toca; areaId: string; anio: number; alGuardar: () => void }) {
  const avisar = useAviso();
  const p = d.si_te_vas.parametros;
  const [minimo, setMinimo] = useState("");
  const [uma, setUma] = useState("");
  const [fundamento, setFundamento] = useState("");
  const [fuente, setFuente] = useState("");
  const [ocupado, setOcupado] = useState(false);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    try {
      const r = await accion<{ lote: string }>("trabajo.fijar_parametros_laborales", {
        area: areaId,
        ejercicio: anio,
        ...(p.falta_salario_minimo !== null && minimo ? { salario_minimo: minimo } : {}),
        ...(p.falta_uma !== null && uma ? { uma } : {}),
        ...(fundamento ? { fundamento } : {}),
        ...(fuente ? { fuente } : {}),
        comprobado_el: d.hoy,
        motivo: MOTIVO,
      });
      avisar(`Quedaron cargados los valores de ${anio}`, () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshacer los valores del año" }).then(alGuardar, (x) => avisar(mensajeDe(x))));
      alGuardar();
    } catch (x) {
      avisar(mensajeDe(x));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <form onSubmit={(ev) => void guardar(ev)} className="toca-cargar">
      <h3>Cargar lo de {anio}</h3>
      <div className="toca-fechas">
        {p.falta_salario_minimo !== null && <Campo etiqueta="Salario mínimo diario" inputMode="decimal" value={minimo} onChange={(x) => setMinimo(x.target.value)} />}
        {p.falta_uma !== null && <Campo etiqueta="UMA diaria" inputMode="decimal" value={uma} onChange={(x) => setUma(x.target.value)} />}
      </div>
      <Campo etiqueta="Decreto o resolución" value={fundamento} onChange={(x) => setFundamento(x.target.value)} />
      <Campo etiqueta="Dónde lo consultaste" value={fuente} onChange={(x) => setFuente(x.target.value)} />
      <button type="submit" className="boton" disabled={ocupado || (!minimo && !uma)}>
        Guardar
      </button>
    </form>
  );
}

function Oferta({ abierto, d, oferta, setOferta, onCerrar }: { abierto: boolean; d: Toca; oferta: Record<string, string> | null; setOferta: (o: Record<string, string> | null) => void; onCerrar: () => void }) {
  const avisar = useAviso();
  const [fin, setFin] = useState("");
  const [tres, setTres] = useState("");
  const [prima, setPrima] = useState("");
  const c = d.si_te_vas.comparacion;
  const despido = d.si_te_vas.entrada.motivo === "despido";
  const m = (x: string | null) => (x === null ? null : <Mascara texto={pesosCortos(x, d.moneda)} />);
  const titulos = { finiquito: ["Finiquito", "Quincena, vacaciones y prima"], tres_meses: ["Tres meses de sueldo", ""], prima_antiguedad: ["Prima de antigüedad", ""] } as const;
  const nota = (x: Comparacion["renglones"][number]) => {
    if (x.clave === "finiquito") return titulos.finiquito[1];
    if (x.no_viene) return "No viene en el papel";
    if (x.clave === "tres_meses" && x.sin_prestaciones) return <>Usaron {m((Number(x.ofrecen) / 90).toFixed(2))} diarios, sin prestaciones</>;
    return x.falta !== null && Number(x.falta) > 0 ? "Sale más bajo de lo que marca la ley" : "Alcanza";
  };
  async function copiar() {
    try {
      await navigator.clipboard.writeText(c?.mensaje ?? "");
      avisar("Mensaje copiado");
    } catch {
      avisar("No se pudo copiar: selecciona el texto y cópialo.");
    }
  }
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Lo que te ofrecen" clase="toca-ficha" area="trabajo">
      {c ? (
        <>
          <p className="toca-titular">{c.resultado === "menos" ? <>Te ofrecen {m(c.falta)} menos de lo que marca la ley</> : "Lo que te ofrecen es igual o mejor que lo que marca la ley"}</p>
          <table className="toca-tabla">
            <thead>
              <tr>
                <th scope="col">Renglón</th>
                <th scope="col">Te ofrecen</th>
                <th scope="col">Estimado</th>
                <th scope="col">Falta</th>
              </tr>
            </thead>
            <tbody>
              {c.renglones.map((x) => (
                <tr key={x.clave}>
                  <th scope="row">
                    {titulos[x.clave][0]}
                    <small>{nota(x)}</small>
                  </th>
                  <td>{m(x.ofrecen)}</td>
                  <td>{x.estimado === null ? "Falta un dato" : m(x.estimado)}</td>
                  <td>{x.falta === null ? "—" : Number(x.falta) > 0 ? <mark>{m(x.falta)}</mark> : "Nada"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">En total</th>
                <td>{m(c.ofrecen)}</td>
                <td>{m(c.estimado)}</td>
                <td>{m(c.falta)}</td>
              </tr>
            </tfoot>
          </table>
          {c.incompleta && <p className="gris">Un renglón no tiene cifra porque falta un dato: no entra en el total.</p>}
          {c.mensaje && <p className="toca-mensaje">{c.mensaje}</p>}
          <p className="gris">Es un estimado para preguntar, no una prueba. Antes de firmar, consúltalo con la Procuraduría de la Defensa del Trabajo.</p>
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setOferta(null)}>
              Cambiar lo que ofrecen
            </button>
            <button type="button" className="boton" onClick={onCerrar}>
              Cerrar
            </button>
            {c.mensaje && (
              <button type="button" className="boton pri" onClick={() => void copiar()}>
                Copiar mensaje
              </button>
            )}
          </div>
        </>
      ) : (
        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            setOferta({ finiquito: aNumero(fin) === null ? "0" : String(aNumero(fin)), ...(despido ? { tres_meses: aNumero(tres) === null ? "0" : String(aNumero(tres)), prima_antiguedad: aNumero(prima) === null ? "0" : String(aNumero(prima)) } : {}) });
          }}
        >
          <p className="gris">Escribe lo que dice el papel que te dieron. Lo que no venga, déjalo vacío.</p>
          <Campo etiqueta="Finiquito (quincena, vacaciones, prima y aguinaldo)" inputMode="decimal" value={fin} onChange={(x) => setFin(x.target.value)} />
          {despido && <Campo etiqueta="Tres meses de sueldo" inputMode="decimal" value={tres} onChange={(x) => setTres(x.target.value)} />}
          {despido && <Campo etiqueta="Prima de antigüedad" inputMode="decimal" value={prima} onChange={(x) => setPrima(x.target.value)} />}
          <div className="acciones">
            <button type="button" className="boton" onClick={onCerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton pri">
              Comparar
            </button>
          </div>
        </form>
      )}
    </Dialogo>
  );
}
