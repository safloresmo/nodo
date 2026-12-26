import { CabLosa } from "../ui/objetos/CabLosa.tsx";
import { type FormEvent, useState } from "react";
import { Link, useLocation } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { montoTexto, pesos as pesosCentavos } from "../lib/formato.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { OfertaPlegable } from "../ui/OfertaPlegable.tsx";
import { Mascara } from "../lib/Mascara.tsx";
import { ActivarNomina } from "./PanelNomina.tsx";
import { BarraDeJornada, type Jornada, TarjetaDeDia, horaTexto } from "./dibujos.tsx";
import { type AguinaldoYVacaciones, TarjetaAguinaldo } from "./TarjetaAguinaldo.tsx";
import { FestivosOficiales } from "./Festivos.tsx";
import "./toca.css";
import "./trabajo.css";

// Lo de todos los días con un toque desde el teléfono: fichar la entrada y la salida, registrar un turno y anotar un cobro (y,
// si la persona quiere, registrarlo como ingreso en su Finanzas). El resto son los tableros. Las cifras son estimadas.

interface Resumen {
  hoy: string;
  partes: { turnos: boolean; tareas: boolean; nomina: boolean };
  /** Sueldo fijo y ningún turno: no se habla de horas. */
  sin_horas?: boolean;
  moneda_principal: string;
  totales: { horas_periodo: number; total_periodo: string; te_deben: string };
  empleos: { empleo: string; nombre: string; moneda: string; sueldo_fijo?: boolean; total_periodo?: string; pago_esperado?: { fecha: string } | null; aguinaldo_y_vacaciones?: AguinaldoYVacaciones }[];
  en_curso: { turno: string; empleo: string; empleo_nombre: string; desde: string; minutos: number } | null;
  proximo: { fecha: string; empleo_nombre: string; hora_entrada: string; hora_salida: string; cuando: string } | null;
  turno_de_ahora: { empleo: string; hora_entrada: string; hora_salida: string } | null;
  turnos_de_hoy: DiaContado[];
  turnos_recientes: { fecha: string; horas: number }[];
}
export interface DiaContado {
  empleo: string;
  fecha: string;
  empleo_nombre: string;
  supuesto: boolean;
  descanso_min: number;
  hora_entrada: string;
  hora_salida: string | null;
}
interface Turno {
  horas: number;
  ganado: string;
  total: string;
  ya_estaba?: boolean;
  repetido?: boolean;
  sin_tarifa: boolean;
}
/** Una operación de dinero que pidió confirmación: se muestra y se repite con el código si la persona confirma. */
interface PorConfirmar {
  texto: string;
  accion: string;
  entrada: Record<string, unknown>;
  codigo: string;
}
interface ParaFinanzas {
  accion: string;
  entrada: Record<string, unknown>;
}

const MOTIVO = "desde Trabajo";
const pesos = (monto: string, moneda = "MXN") => montoTexto(monto, moneda);
const hoyLocal = () => new Intl.DateTimeFormat("en-CA").format(new Date());
const fechaCorta = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "short" });
const horaLocal = (instante: string) => new Date(instante).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });
const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
const dicho = (t: Turno) => `${t.horas} h · ${pesos(t.ganado)} estimados${t.sin_tarifa ? " (sin tarifa: define una para ver lo ganado)" : ""}`;

export function PanelTrabajo({ areaId, alCambiar, alCambiarTableros }: { areaId: string; alCambiar: () => void; alCambiarTableros: () => void }) {
  const resumen = useAccion<Resumen>("trabajo.resumen_trabajo", { area: areaId, campos: ["totales", "en_curso", "proximo", "turno_de_ahora", "empleos", "turnos_de_hoy", "turnos_recientes"] });
  const nivel = useNivel(areaId);
  const avisar = useAviso();
  const areas = useAreas();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [empleoElegido, setEmpleoElegido] = useState("");
  const [dia, setDia] = useState(hoyLocal());
  const [entrada, setEntrada] = useState("");
  const [salida, setSalida] = useState("");
  const [descanso, setDescanso] = useState("");
  const [propinas, setPropinas] = useState("");
  const [cobro, setCobro] = useState("");
  const [descuentos, setDescuentos] = useState("");
  const [porConfirmar, setPorConfirmar] = useState<PorConfirmar | null>(null);
  const [aFinanzas, setAFinanzas] = useState<ParaFinanzas | null>(null);

  // un área de Trabajo genérica (la de la plantilla o la importada) aún no es del módulo: quien puede escribir la pasa a turnos
  if (resumen.error) return areas.areas.find((a) => a.area === areaId)?.administras && resumen.error.codigo === "invalido" ? <Activar areaId={areaId} /> : null;
  const datos = resumen.datos;
  if (!datos || !datos.partes.turnos) return null;
  if (!datos.empleos.length) return nivel.escribe ? <SinEmpleo areaId={areaId} alCambiar={() => { resumen.recargar(); alCambiar(); }} /> : null;
  const empleo = datos.empleos.find((e) => e.empleo === empleoElegido) ?? datos.empleos[0]!;
  const abierto = datos.en_curso && datos.en_curso.empleo === empleo.empleo ? datos.en_curso : null;

  async function hacer(clave: string, f: () => Promise<string>) {
    setOcupado(clave);
    try {
      avisar(await f());
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(null);
      resumen.recargar();
      alCambiar();
    }
  }

  const fichar = () =>
    hacer("ficha", async () => {
      if (abierto) {
        const r = await accion<Turno>("trabajo.fichar_salida", { area: areaId, empleo: empleo.empleo, motivo: MOTIVO });
        return r.ya_estaba ? "Ya habías fichado la salida" : `Salida fichada: ${dicho(r)}`;
      }
      const r = await accion<{ ya_estaba: boolean; entrada: string }>("trabajo.fichar_entrada", { area: areaId, empleo: empleo.empleo, motivo: MOTIVO });
      return r.ya_estaba ? `Ya habías fichado la entrada a las ${horaLocal(r.entrada)}` : `Entrada fichada a las ${horaLocal(r.entrada)}`;
    });

  const guardarTurno = (ev: FormEvent) => {
    ev.preventDefault();
    if (!entrada || !salida || !nivel.escribe) return;
    void hacer("turno", async () => {
      const r = await accion<Turno>("trabajo.registrar_turno", { area: areaId, empleo: empleo.empleo, fecha: dia, entrada, salida, ...(descanso ? { descanso_min: Number(descanso) } : {}), ...(propinas.trim() ? { propinas: propinas.trim() } : {}), motivo: MOTIVO });
      setEntrada("");
      setSalida("");
      setDescanso("");
      setPropinas("");
      return r.repetido ? "Ese turno ya estaba" : `Turno guardado: ${dicho(r)}`;
    });
  };

  /** Una operación de dinero: si pide confirmación (desde $5,000), se muestra y la persona la confirma. */
  async function dinero(clave: string, id: string, entradaDeAccion: Record<string, unknown>, ok: (r: any) => string) {
    setOcupado(clave);
    try {
      const r = await accion<{ para_finanzas?: ParaFinanzas }>(id, entradaDeAccion);
      avisar(ok(r));
      setPorConfirmar(null);
      if (r.para_finanzas) setAFinanzas(r.para_finanzas);
    } catch (e) {
      const detalle = e instanceof ErrorDeAccion ? (e.detalle as { confirmacion?: string; monto?: number } | undefined) : undefined;
      if (detalle?.confirmacion) setPorConfirmar({ texto: `Esto mueve ${pesosCentavos(detalle.monto ?? 0)}. ¿Lo confirmas?`, accion: id, entrada: entradaDeAccion, codigo: detalle.confirmacion });
      else avisar(mensajeDe(e));
    } finally {
      setOcupado(null);
      resumen.recargar();
      alCambiar();
    }
  }
  const registrarCobro = (ev: FormEvent) => {
    ev.preventDefault();
    if (!cobro.trim() || !nivel.escribe) return;
    void dinero("cobro", "trabajo.registrar_cobro", { area: areaId, empleo: empleo.empleo, monto: cobro.trim(), ...(descuentos.trim() ? { descuentos: descuentos.trim() } : {}), motivo: MOTIVO }, (r) => {
      setCobro("");
      setDescuentos("");
      return `Cobro anotado. Te deben ${pesos(r.cuenta.te_deben)}`;
    });
  };

  // con horario, el día ya cuenta solo: «¿Trabajaste hoy?» va primero y fichar queda como botón secundario
  const tarjetas = nivel.escribe ? datos.turnos_de_hoy.filter((t) => t.supuesto && t.hora_salida) : [];
  // con sueldo fijo no se ficha ni se anotan horas: se marca el día (y lo que no fue trabajo)
  const fijo = empleo.sueldo_fijo === true;
  const tocaHoy = datos.proximo?.fecha === datos.hoy ? datos.proximo : null;
  const hoyTrabajado = datos.turnos_de_hoy.some((t) => t.empleo === empleo.empleo && !t.supuesto);

  const ahoraMin = new Date().getHours() * 60 + new Date().getMinutes();
  const aMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const delDia = datos.turnos_de_hoy.find((t) => t.empleo === empleo.empleo && t.hora_salida);
  const plan = (abierto && datos.turno_de_ahora?.empleo === empleo.empleo ? datos.turno_de_ahora : null) ?? (delDia ? { hora_entrada: delDia.hora_entrada, hora_salida: delDia.hora_salida! } : tocaHoy);
  const jornada: Jornada | null = abierto
    ? { entrada: horaLocal(abierto.desde), salida: plan?.hora_salida ?? horaTexto(Math.max(ahoraMin, aMin(horaLocal(abierto.desde)) + 1)), descanso: delDia?.descanso_min ?? 0, desde: aMin(horaLocal(abierto.desde)), ahora: ahoraMin }
    : plan
      ? { entrada: plan.hora_entrada, salida: plan.hora_salida, descanso: delDia?.descanso_min ?? 0, desde: null, ahora: ahoraMin }
      : null;
  const jornadaTexto = abierto
    ? `Llevas ${Math.floor(abierto.minutos / 60)} h ${abierto.minutos % 60} min desde las ${horaLocal(abierto.desde)}${plan ? `; sales a las ${plan.hora_salida}` : ""}.`
    : jornada
      ? `Hoy de ${jornada.entrada} a ${jornada.salida}${jornada.descanso ? `, con ${jornada.descanso} min de descanso` : ""}.`
      : datos.proximo
        ? `Hoy no te toca. Sigue ${fechaCorta(datos.proximo.fecha)}, de ${datos.proximo.hora_entrada} a ${datos.proximo.hora_salida}.`
        : "No hay un turno próximo. Registra uno o define tu horario.";
  const sinHoras = datos.sin_horas === true;
  const semana = semanaDe(datos.hoy, datos.turnos_recientes, datos.proximo?.fecha ?? null, abierto !== null);
  const horasSemana = Math.round(semana.reduce((t, d) => t + d.horas, 0) * 10) / 10;

  return (
    <section className="trabajo-hoy" aria-label="Lo de hoy en el trabajo">
      <div className="trabajo-portada">
      {tarjetas.map((t) => <DiaContadoTarjeta key={t.empleo} areaId={areaId} dia={t} fijo={datos.empleos.find((e) => e.empleo === t.empleo)?.sueldo_fijo === true} sinExtra={datos.sin_horas === true} alCambiar={() => { resumen.recargar(); alCambiar(); }} />)}
      {fijo ? (
        <div className="hoja trabajo-bloque trabajo-ficha">
          {!tarjetas.some((t) => t.empleo === empleo.empleo) && (
            <h2>
              Hoy <span className="gris">{hoyTrabajado ? "trabajado" : datos.turno_de_ahora ? `en turno hasta las ${datos.turno_de_ahora.hora_salida}` : tocaHoy ? `trabajas de ${tocaHoy.hora_entrada} a ${tocaHoy.hora_salida}` : "no te toca"}</span>
            </h2>
          )}
          {datos.proximo && !tocaHoy && (
            <p>
              Próximo día: {datos.proximo.cuando === "mañana" ? "mañana" : fechaCorta(datos.proximo.fecha)}, de {datos.proximo.hora_entrada} a {datos.proximo.hora_salida}
            </p>
          )}
          {empleo.pago_esperado && <p className="gris">Te pagan el {fechaCorta(empleo.pago_esperado.fecha)}</p>}
          {nivel.escribe && <OtroDia areaId={areaId} empleo={empleo.empleo} hoy={datos.hoy} alCambiar={() => { resumen.recargar(); alCambiar(); }} />}
        </div>
      ) : (
      <div className="hoja trabajo-bloque trabajo-ficha trabajo-jornada losa">
        <CabLosa que="maletin" titulo={abierto ? "En turno" : "Fichar"} extra={abierto ? `desde las ${horaLocal(abierto.desde)}` : datos.proximo ? `sigue ${datos.proximo.hora_entrada}–${datos.proximo.hora_salida}, ${datos.proximo.cuando}` : "sin turno próximo"} />
        <p className="losa-cifra">{datos.totales.horas_periodo} <small>h en el periodo</small></p>
        <BarraDeJornada jornada={jornada} />
        <p className="trabajo-jornada-texto">{jornadaTexto}</p>
        {datos.empleos.length > 1 && (
          <Selector etiqueta="Empleo" value={empleo.empleo} onChange={(e) => setEmpleoElegido(e.target.value)}>
            {datos.empleos.map((e) => (
              <option key={e.empleo} value={e.empleo}>
                {e.nombre}
              </option>
            ))}
          </Selector>
        )}
        {nivel.escribe && (
          <button type="button" className={`boton${tarjetas.length ? "" : " pri"} trabajo-grande`} disabled={ocupado !== null} onClick={() => void fichar()}>
            {abierto ? "Fichar salida" : "Fichar entrada"}
          </button>
        )}
        <p className="gris">
          <Mascara texto={pesos(datos.totales.total_periodo, datos.moneda_principal)} /> estimados
        </p>
      </div>
      )}
      {!fijo && !sinHoras && (
        <section className="hoja trabajo-bloque trabajo-semana" aria-label="Tu semana">
          <h2>
            Tu semana <span className="gris">{horasSemana} h</span>
          </h2>
          <ul className="trabajo-checadores">
            {semana.map((d) => (
              <TarjetaDeDia key={d.fecha} inicial={d.inicial} horas={d.horas} estado={d.estado} hoy={d.fecha === datos.hoy} />
            ))}
          </ul>
          <p className="gris">{semana.filter((d) => d.horas > 0).length} de 7 días con horas, de lunes a domingo.</p>
        </section>
      )}
      </div>

      <div className="trabajo-fila">
      <section className="hoja trabajo-bloque trabajo-toca losa" aria-label="Lo que te toca">
        <CabLosa que="monedas" titulo="Lo que te toca" />
        <p className="trabajo-toca-texto">Tu aguinaldo, las utilidades y lo que recibirías si te vas, con tus datos.</p>
        <Link href={`/a/${areaId}/trabajo/toca`} className="boton trabajo-toca-enlace">
          Ver lo que te toca
        </Link>
      </section>

      {nivel.escribe && !fijo && (
        <form className="hoja trabajo-bloque trabajo-turno" onSubmit={guardarTurno}>
          <h2>Registrar un turno</h2>
          <div className="trabajo-campos">
            <Campo etiqueta="Día" type="date" value={dia} onChange={(e) => setDia(e.target.value)} required />
            <Campo etiqueta="Entrada" type="time" value={entrada} onChange={(e) => setEntrada(e.target.value)} required />
            <Campo etiqueta="Salida" type="time" value={salida} onChange={(e) => setSalida(e.target.value)} required />
            <Campo etiqueta="Descanso (min)" inputMode="numeric" value={descanso} onChange={(e) => setDescanso(e.target.value.replace(/\D/g, ""))} placeholder="30" />
            <Campo etiqueta="Propinas" inputMode="decimal" value={propinas} onChange={(e) => setPropinas(e.target.value)} placeholder="0.00" />
          </div>
          <button type="submit" className="boton pri" disabled={!entrada || !salida || ocupado !== null}>
            Guardar turno
          </button>
        </form>
      )}

      {/* con nómina, lo pagado lo dicen los recibos (ligados a Finanzas): no se captura aparte */}
      {nivel.escribe && !datos.partes.nomina && (
        <form className="hoja trabajo-bloque" onSubmit={registrarCobro}>
          <h2>
            Cobro <span className="gris">te deben <Mascara texto={pesos(datos.totales.te_deben, datos.moneda_principal)} /></span>
          </h2>
          <div className="trabajo-campos trabajo-cobro">
            <Campo etiqueta="Recibí" inputMode="decimal" value={cobro} onChange={(e) => setCobro(e.target.value)} placeholder="1500.00" />
            <Campo etiqueta="Me descontaron" inputMode="decimal" value={descuentos} onChange={(e) => setDescuentos(e.target.value)} placeholder="0.00" />
          </div>
          <button type="submit" className="boton pri" disabled={!cobro.trim() || ocupado !== null}>
            Anotar cobro
          </button>
          {porConfirmar && (
            <div className="trabajo-confirmar" role="alert">
              <p>{porConfirmar.texto}</p>
              <div className="trabajo-acciones">
                <button type="button" className="boton pri" disabled={ocupado !== null} onClick={() => void dinero("confirmar", porConfirmar.accion, { ...porConfirmar.entrada, confirmacion: porConfirmar.codigo }, () => "Hecho")}>
                  Confirmar
                </button>
                <button type="button" className="boton" onClick={() => setPorConfirmar(null)}>
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </form>
      )}

      {!datos.partes.nomina && <ActivarNomina areaId={areaId} alCambiar={() => { resumen.recargar(); alCambiar(); alCambiarTableros(); }} />}
      </div>

      {empleo.aguinaldo_y_vacaciones && (fijo || empleo.aguinaldo_y_vacaciones.falta === null) && (
        <TarjetaAguinaldo areaId={areaId} empleo={empleo.empleo} nombre={empleo.nombre} moneda={empleo.moneda} hoy={datos.hoy} datos={empleo.aguinaldo_y_vacaciones} />
      )}

      {nivel.escribe && <FestivosOficiales areaId={areaId} alCambiar={() => { resumen.recargar(); alCambiar(); }} />}

      {aFinanzas && <AFinanzas pago={aFinanzas} finanzas={areas.areas.filter((a) => a.modulo === "finanzas" && (a.nivel === "datos" || a.nivel === "definicion"))} alCerrar={() => setAFinanzas(null)} />}
    </section>
  );
}

/** Registrar un cobro como ingreso en Finanzas: solo si la persona elige el área y la cuenta y lo confirma; Trabajo no se enlaza solo. */
function AFinanzas({ pago, finanzas, alCerrar }: { pago: ParaFinanzas; finanzas: Area[]; alCerrar: () => void }) {
  const avisar = useAviso();
  const [destino, setDestino] = useState(finanzas[0]?.area ?? "");
  const [cuenta, setCuenta] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  if (!finanzas.length) return null;
  const monto = Number(pago.entrada.monto);

  async function registrar() {
    setOcupado(true);
    try {
      await accion("finanzas.registrar_movimiento", { ...pago.entrada, area: destino, cuenta: cuenta.trim(), motivo: "pago recibido, desde Trabajo" });
      avisar("Registrado como ingreso en Finanzas");
      alCerrar();
    } catch (e) {
      avisar(mensajeDe(e));
      setConfirmando(false);
    } finally {
      setOcupado(false);
    }
  }
  return (
    <div className="hoja trabajo-bloque" role="region" aria-label="Registrar en Finanzas">
      <h2>¿Lo registras en Finanzas?</h2>
      <p className="gris">{pesos(String(monto))} como ingreso. Es opcional: Trabajo y Finanzas no se enlazan solos.</p>
      <div className="trabajo-campos">
        {finanzas.length > 1 && (
          <Selector etiqueta="Área de Finanzas" value={destino} onChange={(e) => setDestino(e.target.value)}>
            {finanzas.map((a) => (
              <option key={a.area} value={a.area}>
                {a.nombre}
              </option>
            ))}
          </Selector>
        )}
        <Campo etiqueta="Cuenta donde entró" value={cuenta} onChange={(e) => { setCuenta(e.target.value); setConfirmando(false); }} placeholder="Nómina" />
      </div>
      {confirmando ? (
        <div className="trabajo-confirmar" role="alert">
          <p>
            Se registrará un ingreso de {pesos(String(monto))} en «{cuenta.trim()}». ¿Lo confirmas?
          </p>
          <div className="trabajo-acciones">
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void registrar()}>
              Confirmar
            </button>
            <button type="button" className="boton" onClick={() => setConfirmando(false)}>
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div className="trabajo-acciones">
          <button type="button" className="boton pri" disabled={!cuenta.trim()} onClick={() => setConfirmando(true)}>
            Registrar en Finanzas
          </button>
          <button type="button" className="boton" onClick={alCerrar}>
            No, gracias
          </button>
        </div>
      )}
    </div>
  );
}

/** Un área de Trabajo del módulo sin ningún empleo: lo primero es el empleo. */
function SinEmpleo({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const avisar = useAviso();
  const [nombre, setNombre] = useState("");
  const [tarifa, setTarifa] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [porConfirmar, setPorConfirmar] = useState<PorConfirmar | null>(null);
  async function crear(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    try {
      await accion("trabajo.definir_empleo", { area: areaId, nombre: nombre.trim(), moneda: "MXN", periodo_pago: "Semanal", motivo: MOTIVO });
      avisar("Empleo creado");
    } catch (e) {
      avisar(mensajeDe(e));
      setOcupado(false);
      return;
    }
    // la tarifa cambia lo que se calcula que ganas: pide la confirmación de la persona
    if (tarifa.trim()) {
      const entrada = { area: areaId, por_hora: tarifa.trim(), motivo: MOTIVO };
      try {
        await accion("trabajo.definir_tarifa", entrada);
      } catch (e) {
        const detalle = e instanceof ErrorDeAccion ? (e.detalle as { confirmacion?: string } | undefined) : undefined;
        if (detalle?.confirmacion) {
          setPorConfirmar({ texto: `Fijar ${pesos(tarifa.trim())} por hora cambia lo que se calcula que ganas. ¿Lo confirmas?`, accion: "trabajo.definir_tarifa", entrada, codigo: detalle.confirmacion });
          setOcupado(false);
          return;
        }
        avisar(mensajeDe(e));
      }
    }
    setOcupado(false);
    alCambiar();
  }
  async function confirmar() {
    if (!porConfirmar) return;
    setOcupado(true);
    try {
      await accion(porConfirmar.accion, { ...porConfirmar.entrada, confirmacion: porConfirmar.codigo });
      avisar("Tarifa fijada");
      alCambiar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <section className="trabajo-rapido" aria-label="Tu primer empleo">
      <form className="hoja trabajo-bloque" onSubmit={crear}>
        <h2>Tu primer empleo</h2>
        <p className="gris">Con él ves lo que llevas ganado. Anotar tus horas es opcional.</p>
        <div className="trabajo-campos">
          <Campo etiqueta="Empleo o lugar" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Restaurante" maxLength={80} />
          <Campo etiqueta="Pago por hora (opcional)" inputMode="decimal" value={tarifa} onChange={(e) => setTarifa(e.target.value)} placeholder="125.00" />
        </div>
        {porConfirmar ? (
          <div className="trabajo-confirmar" role="alert">
            <p>{porConfirmar.texto}</p>
            <div className="trabajo-acciones">
              <button type="button" className="boton pri" disabled={ocupado} onClick={() => void confirmar()}>
                Confirmar
              </button>
              <button type="button" className="boton" onClick={() => { setPorConfirmar(null); alCambiar(); }}>
                Ahora no
              </button>
            </div>
          </div>
        ) : (
          <button type="submit" className="boton pri" disabled={!nombre.trim() || ocupado}>
            Crear empleo
          </button>
        )}
      </form>
    </section>
  );
}

/**
 * Un área de Trabajo genérica (la de la plantilla de oficina o la que dejó la importación) se pasa al módulo en un área nueva:
 * se crea, se ensaya lo que se traería, se dice, y solo con un segundo toque se trae. El área de origen no se toca.
 */
function Activar({ areaId }: { areaId: string }) {
  const areas = useAreas();
  const [, irA] = useLocation();
  const avisar = useAviso();
  const origen = areas.areas.find((a) => a.area === areaId);
  const [ocupado, setOcupado] = useState(false);
  const [plan, setPlan] = useState<{ destino: string; lineas: string[] } | null>(null);
  if (!origen) return null;

  async function ensayar() {
    setOcupado(true);
    try {
      const nueva = await accion<{ area: string }>("trabajo.crear_trabajo", { espacio: origen!.espacio_id, nombre: `${origen!.nombre} con turnos`, partes: ["turnos", "tareas"], motivo: "pasar el área a Trabajo con turnos, desde la web" });
      const r = await accion<{ traidos: Record<string, { nuevos: number }>; omitidos: { coleccion: string; motivo: string; n: number }[]; avisos: string[] }>("trabajo.traer_a_trabajo", { area: nueva.area, origen: areaId, prueba: true, motivo: "ensayo desde la web" });
      const traidos = Object.entries(r.traidos).map(([k, v]) => `${v.nuevos} en ${k}`);
      setPlan({ destino: nueva.area, lineas: [traidos.length ? `Se traerían ${traidos.join(", ")}.` : "No hay nada que traer: empiezas con el área vacía.", ...r.omitidos.map((o) => `${o.n} de ${o.coleccion} sin traer: ${o.motivo}.`), ...r.avisos] });
      await areas.recargar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  async function traer() {
    if (!plan) return;
    setOcupado(true);
    try {
      await accion("trabajo.traer_a_trabajo", { area: plan.destino, origen: areaId, motivo: "pasar el área a Trabajo con turnos, desde la web" });
      avisar("Listo: el área nueva ya tiene lo tuyo");
      irA(`/a/${plan.destino}`);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <OfertaPlegable clave={`trabajo.${areaId}`} titulo="Trabajo con turnos">
      {(ahoraNo) => (
    <section className="trabajo-rapido" aria-label="Trabajo con turnos">
      <div className="hoja trabajo-bloque oferta-hoja">
        <h2>Trabajo con turnos</h2>
        {plan ? (
          <>
            <ul className="trabajo-lista">
              {plan.lineas.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <div className="trabajo-acciones">
              <button type="button" className="boton pri" disabled={ocupado} onClick={() => void traer()}>
                Copiar a la nueva
              </button>
              <button type="button" className="boton" onClick={() => irA(`/a/${plan.destino}`)}>
                Ver la nueva sin copiar
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="gris">Crea un área nueva con fichar, turnos, horas extra y lo que te deben, y copia a ella tus pendientes, ausencias y horas. Esta área no se toca.</p>
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void ensayar()}>
              Crear el área y ver qué se copiaría
            </button>{" "}
            {ahoraNo}
          </>
        )}
      </div>
    </section>
      )}
    </OfertaPlegable>
  );
}

/** «¿Trabajaste hoy?»: el día de horario ya cuenta solo; si no es así, se avisa con un toque o con la hora que cambió. */
/** Lo que fue el día si no se trabajó; «Falta» es un permiso sin goce (descuenta del sueldo), el resto no. */
const SIN_TRABAJAR = [
  { texto: "Falta", tipo: "Permiso", goce: false },
  { texto: "Descanso", tipo: "Descanso" },
  { texto: "Vacaciones", tipo: "Vacaciones" },
  { texto: "Incapacidad", tipo: "Incapacidad" },
] as const;

/** Un día que ya pasó y no fue trabajo (los del horario ya cuentan solos): se elige la fecha y qué fue. */
function OtroDia({ areaId, empleo, hoy, alCambiar }: { areaId: string; empleo: string; hoy: string; alCambiar: () => void }) {
  const avisar = useAviso();
  const [fecha, setFecha] = useState(hoy);
  const [ocupado, setOcupado] = useState(false);
  async function marcar(o: (typeof SIN_TRABAJAR)[number]) {
    setOcupado(true);
    try {
      await accion("trabajo.marcar_dias", { area: areaId, empleo, tipo: o.tipo, desde: fecha, ...("goce" in o ? { goce: o.goce } : {}), motivo: MOTIVO });
      avisar(`Anotado: ${fechaCorta(fecha)}, ${o.texto.toLowerCase()}`);
      alCambiar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <details className="trabajo-otro-dia">
      <summary>Marcar otro día</summary>
      <Campo etiqueta="Día" type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} />
      <div className="trabajo-acciones" role="group" aria-label="¿Qué fue ese día?">
        {SIN_TRABAJAR.map((o) => (
          <button key={o.texto} type="button" className="boton" disabled={ocupado || !fecha} onClick={() => void marcar(o)}>
            {o.texto}
          </button>
        ))}
      </div>
    </details>
  );
}

export function DiaContadoTarjeta({ areaId, dia, fijo = false, sinExtra = false, alCambiar }: { areaId: string; dia: DiaContado; fijo?: boolean; sinExtra?: boolean; alCambiar: () => void }) {
  const avisar = useAviso();
  const [forma, setForma] = useState<"tarde" | "extra" | "no" | null>(null);
  const [entrada, setEntrada] = useState(dia.hora_entrada);
  const [salida, setSalida] = useState(dia.hora_salida ?? "");
  const [ocupado, setOcupado] = useState(false);

  async function hacer(f: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    try {
      await f();
      avisar(ok);
      setForma(null);
      alCambiar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  const noFui = (o: (typeof SIN_TRABAJAR)[number]) =>
    hacer(() => accion("trabajo.marcar_dias", { area: areaId, empleo: dia.empleo, tipo: o.tipo, desde: dia.fecha, ...("goce" in o ? { goce: o.goce } : {}), motivo: MOTIVO }), `Anotado: hoy no fuiste (${o.texto.toLowerCase()})`);
  const guardar = (ev: FormEvent) => {
    ev.preventDefault();
    if (!entrada || !salida) return;
    void hacer(() => accion("trabajo.registrar_turno", { area: areaId, empleo: dia.empleo, fecha: dia.fecha, entrada, salida, ...(dia.descanso_min ? { descanso_min: dia.descanso_min } : {}), motivo: MOTIVO }), "Turno de hoy guardado con tu hora");
  };
  // el día completo del horario, sin pedir horas: un turno real ese día reemplaza al supuesto
  const siTrabaje = () => hacer(() => accion("trabajo.registrar_turno", { area: areaId, empleo: dia.empleo, fecha: dia.fecha, entrada: dia.hora_entrada, salida: dia.hora_salida, ...(dia.descanso_min ? { descanso_min: dia.descanso_min } : {}), motivo: MOTIVO }), "Anotado: trabajaste hoy");
  const abrir = (f: "tarde" | "extra" | "no") => {
    setEntrada(dia.hora_entrada);
    setSalida(dia.hora_salida ?? "");
    setForma(forma === f ? null : f);
  };

  return (
    <div className="hoja trabajo-bloque trabajo-dia" role="group" aria-label="¿Trabajaste hoy?">
      <h2>
        ¿Trabajaste hoy? <span className="gris">{fijo ? "si no marcas nada, cuenta como trabajado" : "✓ Sí (se cuenta solo)"}</span>
      </h2>
      {!fijo && (
        <p className="gris">
          {dia.empleo_nombre}, {dia.hora_entrada}–{dia.hora_salida}. Si no pasó así, avísalo; si no, no hay nada que hacer.
        </p>
      )}
      <div className="trabajo-acciones">
        {fijo && (
          <button type="button" className="boton pri" disabled={ocupado} onClick={() => void siTrabaje()}>
            Sí trabajé
          </button>
        )}
        <button type="button" className="boton" aria-expanded={forma === "no"} disabled={ocupado} onClick={() => abrir("no")}>
          No fui
        </button>
        {!fijo && (
          <button type="button" className="boton" aria-expanded={forma === "tarde"} disabled={ocupado} onClick={() => abrir("tarde")}>
            Llegué tarde / salí antes
          </button>
        )}
        {!sinExtra && (
          <button type="button" className="boton" aria-expanded={forma === "extra"} disabled={ocupado} onClick={() => abrir("extra")}>
            Hice horas extra
          </button>
        )}
      </div>
      {forma === "no" && (
        <div className="trabajo-acciones" role="group" aria-label="¿Qué fue?">
          {SIN_TRABAJAR.map((o) => (
            <button key={o.texto} type="button" className="boton" disabled={ocupado} onClick={() => void noFui(o)}>
              {o.texto}
            </button>
          ))}
        </div>
      )}
      {(forma === "tarde" || forma === "extra") && (
        <form className="trabajo-confirmar" onSubmit={guardar}>
          <div className="trabajo-campos">
            {forma === "tarde" && <Campo etiqueta="Entrada" type="time" value={entrada} onChange={(e) => setEntrada(e.target.value)} required />}
            <Campo etiqueta="Salida" type="time" value={salida} onChange={(e) => setSalida(e.target.value)} required />
          </div>
          <button type="submit" className="boton pri" disabled={ocupado || !entrada || !salida}>
            Guardar mi hora
          </button>
        </form>
      )}
    </div>
  );
}

const INICIALES = ["L", "M", "M", "J", "V", "S", "D"];
/** Los siete días de la semana de hoy (de lunes a domingo) con las horas de cada uno que traen los turnos recientes. */
function semanaDe(hoy: string, turnos: { fecha: string; horas: number }[], proxima: string | null, enTurno: boolean) {
  const base = new Date(`${hoy}T12:00:00`);
  const lunes = new Date(base);
  lunes.setDate(base.getDate() - ((base.getDay() + 6) % 7));
  return INICIALES.map((inicial, i) => {
    const d = new Date(lunes);
    d.setDate(lunes.getDate() + i);
    const fecha = new Intl.DateTimeFormat("en-CA").format(d);
    const horas = turnos.filter((t) => t.fecha === fecha).reduce((t, x) => t + x.horas, 0);
    const estado = horas > 0 ? "hecho" : fecha === hoy ? "hoy" : fecha === proxima && fecha > hoy ? "toca" : "libre";
    return { fecha, inicial, horas, estado: enTurno && fecha === hoy && horas === 0 ? "hoy" : estado } as { fecha: string; inicial: string; horas: number; estado: "hecho" | "hoy" | "toca" | "libre" };
  });
}
