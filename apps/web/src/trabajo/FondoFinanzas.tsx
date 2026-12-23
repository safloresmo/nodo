import { type FormEvent, useState } from "react";
import { accion, useAccion } from "../lib/api.ts";
import { fechaLarga } from "../lib/formato.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { M, mensajeDe } from "./FondoDeAhorro.tsx";
import { type EmpleoDeNomina, type Fondo, MESES, aPesos, centavos, estimadoDe, periodoDe } from "./fondo.ts";

// Lo que el fondo cambia en Finanzas, siempre con la persona de por medio: bajar el sueldo esperado, agregar la entrega como ingreso
// anual, la cuenta que lo representa en su patrimonio y el depósito de la entrega. Trabajo y Finanzas no se hablan: esta pantalla
// lee lo de Finanzas con el permiso de quien mira y cada cambio queda con su «Deshacer».

const MOTIVO = "desde Tu fondo de ahorro";
/** Lo que queda escrito en el sueldo cuando se baja por el fondo: así no se baja dos veces. */
const MARCA = "Bajado por el fondo de ahorro";
const RENGLON_DE_MARCA = new RegExp(`\\s*${MARCA}: (\\d+\\.\\d{2}) menos por pago`);
/** Cuánto se bajó ya, en centavos, según la marca de la nota. */
export const bajadoEn = (nota: string | null | undefined): number => centavos(nota?.match(RENGLON_DE_MARCA)?.[1]);
/** La nota de la persona con la marca al final; una marca anterior se reemplaza. */
export const conMarca = (nota: string | null | undefined, total: number): string => `${(nota ?? "").replace(RENGLON_DE_MARCA, "").trim()}\n${MARCA}: ${aPesos(total)} menos por pago`.trim();

const deFinanzas = (areas: Area[]) => areas.filter((a) => a.modulo === "finanzas" && a.nivel !== "leer");

interface IngresoLeido {
  registro: string;
  version: number;
  datos: { nombre?: string; clase?: string; monto?: number | null; frecuencia?: string | null; siguiente_fecha?: string; estado?: string; nota?: string | null; cuenta?: string | null };
}

function useFinanzas() {
  const { areas } = useAreas();
  const lista = deFinanzas(areas);
  const [eleg, setEleg] = useState("");
  const area = lista.find((a) => a.area === eleg) ?? lista[0];
  return { lista, area, elegir: setEleg };
}

const SeleccionDeFinanzas = ({ lista, area, elegir }: { lista: Area[]; area: Area | undefined; elegir: (v: string) => void }) =>
  lista.length > 1 && area ? (
    <Selector etiqueta="Área de Finanzas" value={area.area} onChange={(e) => elegir(e.target.value)}>
      {lista.map((a) => (
        <option key={a.area} value={a.area}>
          {a.nombre}
        </option>
      ))}
    </Selector>
  ) : null;

export function ParaFinanzas({ emp, f, hoy, est, alCambiar }: { emp: EmpleoDeNomina; f: Fondo; hoy: string; est: ReturnType<typeof estimadoDe> | null; alCambiar: () => void }) {
  const fin = useFinanzas();
  const coleccion = fin.area?.colecciones.find((c) => c.clave === "ingresos_recurrentes")?.coleccion;
  const lectura = useAccion<{ registros: IngresoLeido[] }>(coleccion ? "nucleo.leer_registros" : null, { coleccion, campos: ["nombre", "clase", "monto", "frecuencia", "siguiente_fecha", "estado", "nota", "cuenta"] });
  const [dialogo, setDialogo] = useState<"bajar" | "anual" | null>(null);
  if (!fin.area || !coleccion) return null;
  const ingresos = lectura.datos?.registros ?? [];
  const sueldo = ingresos.find((i) => i.datos.clase === "sueldo" && i.datos.estado !== "pausado" && i.datos.estado !== "cancelado");
  const anual = ingresos.find((i) => /fondo de ahorro/i.test(i.datos.nombre ?? "") && i.datos.frecuencia === "anual");
  const empezo = f.estado === "en_marcha" || (f.empieza !== null && f.empieza <= hoy);
  const porPago = est?.por_pago ?? 0;
  const falta = porPago - bajadoEn(sueldo?.datos.nota);
  const entrega = f.proxima_entrega;
  return (
    <section className="hoja fondo-finanzas" aria-label="Lo que espera Finanzas">
      <h2>En Finanzas</h2>
      <SeleccionDeFinanzas lista={fin.lista} area={fin.area} elegir={fin.elegir} />
      <ul className="toca-renglones">
        <li>
          <span className="crece">
            <b>Tu sueldo esperado</b>
            <small>
              {!empezo
                ? `Ese día, el ${f.empieza ? fechaLarga(f.empieza) : "que empiece"}, te ofrezco bajarlo por lo que te descuentan. Hoy sigue igual.`
                : !sueldo
                  ? "No encontré un ingreso «Sueldo» en Finanzas."
                  : porPago <= 0
                    ? "Sin tu sueldo fijo no sé cuánto bajarlo."
                    : falta <= 0
                      ? "Ya lo bajaste por el fondo: no se resta dos veces."
                      : falta < porPago
                        ? "Ahora te descuentan más que cuando lo bajaste: ajusta la diferencia."
                        : "Finanzas espera el sueldo sin el descuento: bájalo por lo que te quitan."}
            </small>
          </span>
          {empezo && sueldo && porPago > 0 && falta > 0 && (
            <button type="button" className="boton" onClick={() => setDialogo("bajar")}>
              Bajarlo
            </button>
          )}
        </li>
        <li>
          <span className="crece">
            <b>La entrega, como ingreso del año</b>
            <small>{anual ? `Ya está en tus ingresos: ${anual.datos.nombre}.` : entrega ? "Para que tus proyecciones sepan que ese mes entra dinero." : "Falta el mes de entrega para agregarla."}</small>
          </span>
          {!anual && entrega && (
            <button type="button" className="boton" onClick={() => setDialogo("anual")}>
              Agregarla
            </button>
          )}
        </li>
      </ul>
      {dialogo === "bajar" && sueldo && (
        <Bajar coleccion={coleccion} sueldo={sueldo} porPago={falta} emp={emp} f={f} onCerrar={() => setDialogo(null)} alGuardar={() => (lectura.recargar(), alCambiar())} />
      )}
      {dialogo === "anual" && entrega && <Anual area={fin.area} coleccion={coleccion} f={f} est={est} onCerrar={() => setDialogo(null)} alGuardar={() => (lectura.recargar(), alCambiar())} />}
    </section>
  );
}

function Bajar({ coleccion, sueldo, porPago, emp, f, onCerrar, alGuardar }: { coleccion: string; sueldo: IngresoLeido; porPago: number; emp: EmpleoDeNomina; f: Fondo; onCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const antes = sueldo.datos.monto ?? 0;
  // un sueldo «estimado» sigue el promedio de los últimos depósitos, que aún son sin descuento: volvería a subir
  const estimado = sueldo.datos.estado === "estimado";
  const mismaFrecuencia = (sueldo.datos.frecuencia ?? "") === ({ Semanal: "semanal", Quincenal: "quincenal", Mensual: "mensual" } as Record<string, string>)[emp.periodicidad.tipo];
  const [bajar, setBajar] = useState(aPesos(porPago));
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const quita = centavos(bajar);
  const despues = Math.max(1, antes - quita);
  const m = (c: number) => <M c={c} moneda={f.moneda} />;
  async function confirmar(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    setError("");
    try {
      const r = await accion<{ renglon: string | null }>("nucleo.cambiar_registro", { coleccion, registro: sueldo.registro, version: sueldo.version, campos: { monto: aPesos(despues), nota: conMarca(sueldo.datos.nota, bajadoEn(sueldo.datos.nota) + quita), ...(estimado ? { estado: "activo" } : {}) }, unidad: "pesos", motivo: "sueldo esperado bajado por el fondo de ahorro" });
      onCerrar();
      avisar("Listo: tu sueldo esperado bajó", r.renglon ? () => void accion("nucleo.deshacer", { renglon: r.renglon, motivo: "deshacer: sueldo esperado" }).then(alGuardar, (e) => avisar(mensajeDe(e))) : undefined);
      alGuardar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={onCerrar} titulo="Bajar tu sueldo esperado" clase="toca-ficha" area="trabajo">
      <form className="toca-formulario fondo-forma" onSubmit={(ev) => void confirmar(ev)}>
        <div className="fondo-antes-despues">
          <section aria-label="Antes">
            <p className="toca-grupo">Antes</p>
            <p className="fondo-cifra">{m(antes)}</p>
            <p className="gris">{sueldo.datos.nombre} en Finanzas</p>
          </section>
          <section aria-label="Después">
            <p className="toca-grupo">Después</p>
            <p className="fondo-cifra">{m(despues)}</p>
            <p className="gris">{m(quita)} menos {periodoDe(emp).cada.replace("cada", "por")}</p>
          </section>
        </div>
        <Campo etiqueta="Cuánto bajarlo" inputMode="decimal" value={bajar} onChange={(e) => setBajar(e.target.value)} error={quita <= 0 || quita >= antes ? "Pon una cantidad menor que tu sueldo esperado." : null} ayuda={mismaFrecuencia ? undefined : `En Finanzas tu sueldo es ${sueldo.datos.frecuencia ?? "de otra frecuencia"} y tus pagos son ${periodoDe(emp).uno}es: ajusta la cantidad si no cuadra.`} />
        <p className="gris">{estimado ? "Deja de calcularse con el promedio de tus depósitos anteriores, que venían sin el descuento. " : ""}Queda anotado en el ingreso para no bajarlo dos veces. Lo puedes deshacer.</p>
        {error && (
          <p role="alert" className="toca-error">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado || quita <= 0 || quita >= antes}>
            Bajarlo
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

function Anual({ area, coleccion, f, est, onCerrar, alGuardar }: { area: Area; coleccion: string; f: Fondo; est: ReturnType<typeof estimadoDe> | null; onCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const cuentas = useCuentas(area.area);
  const e = f.proxima_entrega!;
  const fechaEntrega = e.fecha ?? `${new Date(`${f.empieza ?? "2000-01-01"}T00:00:00Z`).getUTCFullYear()}-${String(e.mes).padStart(2, "0")}-28`;
  const base = centavos(f.saldo?.total) + (est?.total ?? 0);
  const [monto, setMonto] = useState(base > 0 ? aPesos(base) : "");
  const [fecha, setFecha] = useState(fechaEntrega);
  const [cuenta, setCuenta] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const dondeCae = cuentas.filter((c) => !["credito", "prestamo", "inversion", "retiro"].includes(c.clase));
  const elegida = cuenta || dondeCae[0]?.cuenta || "";
  async function crear(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    setError("");
    try {
      const r = await accion<{ renglon: string | null }>("nucleo.crear_registro", { coleccion, datos: { nombre: "Fondo de ahorro", monto: monto.trim(), moneda: f.moneda, frecuencia: "anual", siguiente_fecha: fecha, cuenta: elegida, estado: "estimado", clase: "otro", nota: "Estimado de tu fondo de ahorro de Trabajo" }, unidad: "pesos", motivo: "entrega del fondo de ahorro como ingreso anual" });
      onCerrar();
      avisar("Listo: la entrega ya está en tus ingresos", r.renglon ? () => void accion("nucleo.deshacer", { renglon: r.renglon, motivo: "deshacer: ingreso anual" }).then(alGuardar, (er) => avisar(mensajeDe(er))) : undefined);
      alGuardar();
    } catch (er) {
      setError(mensajeDe(er));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={onCerrar} titulo="La entrega, como ingreso del año" clase="toca-ficha" area="trabajo">
      <form className="toca-formulario fondo-forma" onSubmit={(ev) => void crear(ev)}>
        <p>
          Se agrega «Fondo de ahorro» a tus ingresos recurrentes, una vez al año, en {MESES[e.mes - 1]}. Va como estimado y se corrige cuando te lo entreguen.
        </p>
        <Campo etiqueta="Cuánto esperas recibir" inputMode="decimal" value={monto} onChange={(ev) => setMonto(ev.target.value)} placeholder="0.00" ayuda={est?.total === null && !f.saldo ? "Sin tu sueldo fijo no puedo estimarlo: escríbelo tú." : "Lo que llevas más lo que falta, estimado."} />
        <Campo etiqueta="El día de la entrega" type="date" value={fecha} onChange={(ev) => setFecha(ev.target.value)} />
        <Selector etiqueta="Cae en" value={elegida} onChange={(ev) => setCuenta(ev.target.value)}>
          {dondeCae.map((c) => (
            <option key={c.cuenta} value={c.cuenta}>
              {c.nombre}
            </option>
          ))}
        </Selector>
        {error && (
          <p role="alert" className="toca-error">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado || !monto.trim() || !fecha || !elegida}>
            Agregarla
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

export interface CuentaLeida {
  cuenta: string;
  nombre: string;
  clase: string;
}
export function useCuentas(areaFinanzas: string | undefined): CuentaLeida[] {
  const l = useAccion<{ cuentas: CuentaLeida[] }>(areaFinanzas ? "finanzas.resumen" : null, { area: areaFinanzas, campos: ["cuentas"] });
  return l.datos?.cuentas ?? [];
}

/** La cuenta de clase «inversion» que representa el fondo en el patrimonio, sin ser dinero disponible. */
export function CuentaDelFondo({ areaId, emp, f, alCambiar }: { areaId: string; emp: EmpleoDeNomina; f: Fondo; alCambiar: () => void }) {
  const fin = useFinanzas();
  const cuentas = useCuentas(fin.area?.area);
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  if (!fin.area) return null;
  const coleccion = fin.area.colecciones.find((c) => c.clave === "cuentas")?.coleccion;
  const hecha = cuentas.find((c) => c.clase === "inversion" && /fondo de ahorro/i.test(c.nombre));
  async function ligar() {
    if (!coleccion || !fin.area) return;
    setOcupado(true);
    let creada = false;
    try {
      if (!hecha) {
        await accion("nucleo.crear_registro", { coleccion, datos: { nombre: "Fondo de ahorro", clase: "inversion", moneda: f.moneda }, unidad: "pesos", motivo: "cuenta del fondo de ahorro" });
        creada = true;
      }
      const r = await accion<{ lote: string }>("trabajo.ligar_fondo", { area: areaId, empleo: emp.empleo, finanzas: fin.area.area, cuenta: hecha?.cuenta ?? "Fondo de ahorro", motivo: MOTIVO });
      avisar("Listo: tu fondo ya cuenta en tu patrimonio", () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshacer el enlace del fondo" }).then(alCambiar, (e) => avisar(mensajeDe(e))));
      alCambiar();
    } catch (e) {
      avisar(creada ? `La cuenta ya quedó creada, pero no se pudo ligar: ${mensajeDe(e)} Vuelve a tocar el botón para ligarla.` : mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <section className="hoja fondo-cuenta" aria-label="Tu patrimonio">
      <h2>En tu patrimonio</h2>
      {f.finanzas?.visible ? (
        <p>
          Cuenta como «{f.finanzas.nombre}»: suma a lo que tienes, pero no es dinero disponible.
        </p>
      ) : (
        <>
          <p className="gris">{f.finanzas ? "La cuenta ligada ya no se ve: se archivó o no tienes acceso a ella." : "Hoy no cuenta en tu patrimonio. Con una cuenta «Fondo de ahorro» suma a lo que tienes, sin tocar el dinero que puedes gastar."}</p>
          {!f.finanzas && coleccion && (
            <button type="button" className="boton" disabled={ocupado} onClick={() => void ligar()}>
              {hecha ? "Ligar la cuenta «Fondo de ahorro»" : "Crear la cuenta y ligarla"}
            </button>
          )}
        </>
      )}
    </section>
  );
}

export function Entrega({ abierto, onCerrar, areaId, emp, f, hoy, alGuardar }: { abierto: boolean; onCerrar: () => void; areaId: string; emp: EmpleoDeNomina; f: Fondo; hoy: string; alGuardar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Ya me lo entregaron" clase="toca-ficha" area="trabajo">
      <FormaDeEntrega onCerrar={onCerrar} areaId={areaId} emp={emp} f={f} hoy={hoy} alGuardar={alGuardar} />
    </Dialogo>
  );
}

function FormaDeEntrega({ onCerrar, areaId, emp, f, hoy, alGuardar }: { onCerrar: () => void; areaId: string; emp: EmpleoDeNomina; f: Fondo; hoy: string; alGuardar: () => void }) {
  const avisar = useAviso();
  const fin = useFinanzas();
  const cuentas = useCuentas(fin.area?.area);
  const llevaba = centavos(f.saldo?.total);
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(f.proxima_entrega?.fecha && f.proxima_entrega.fecha <= hoy ? f.proxima_entrega.fecha : hoy);
  const [cuenta, setCuenta] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const dondeCae = cuentas.filter((c) => !["credito", "prestamo", "inversion", "retiro"].includes(c.clase));
  const elegida = cuenta || dondeCae[0]?.cuenta || "";
  const recibido = centavos(monto);
  const dif = recibido - llevaba;
  const m = (c: number) => <M c={c} moneda={f.moneda} />;
  async function registrar(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    setError("");
    const lotes: string[] = [];
    let renglon: string | null = null;
    try {
      const base = { area: areaId, empleo: emp.empleo, fecha, monto: monto.trim(), motivo: MOTIVO, ...(fin.area && elegida ? { finanzas: fin.area.area, cuenta: elegida } : {}) };
      const uno = await accion<{ lote: string; para_finanzas: { entrada: Record<string, unknown> } | null; saldo_a_la_fecha: string; diferencia: string }>("trabajo.registrar_entrega_de_fondo", base);
      lotes.push(uno.lote);
      if (uno.para_finanzas) {
        const mov = await accion<{ renglon: string | null }>("finanzas.registrar_movimiento", { ...uno.para_finanzas.entrada, motivo: "entrega del fondo de ahorro" });
        renglon = mov.renglon;
        const dos = await accion<{ lote: string }>("trabajo.registrar_entrega_de_fondo", base);
        lotes.push(dos.lote);
      }
      onCerrar();
      avisar(
        "Listo: la entrega quedó registrada",
        () =>
          void (async () => {
            for (const l of [...lotes].reverse()) await accion("nucleo.deshacer_carga", { lote: l, motivo: "deshacer la entrega del fondo" });
            if (renglon) await accion("nucleo.deshacer", { renglon, motivo: "deshacer el depósito de la entrega" });
          })().then(alGuardar, (e) => avisar(mensajeDe(e))),
      );
      alGuardar();
    } catch (e) {
      setError(`${mensajeDe(e)}${lotes.length ? " La entrega ya quedó anotada; revisa Finanzas antes de repetir." : ""}`);
    } finally {
      setOcupado(false);
    }
  }
  return (
    <form className="toca-formulario fondo-forma" onSubmit={(ev) => void registrar(ev)}>
      <p>
        {llevaba > 0 ? <>Según tus recibos llevabas {m(llevaba)}{f.saldo?.estimado ? " (con lo de la empresa estimado)" : ""}.</> : "Aún no hay recibos con el descuento."} Dime cuánto recibiste de verdad.
      </p>
      <Campo etiqueta="Cuánto recibiste" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="0.00" />
      <Campo etiqueta="El día en que te lo dieron" type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} />
      <SeleccionDeFinanzas lista={fin.lista} area={fin.area} elegir={fin.elegir} />
      {fin.area && (
        <Selector etiqueta="Entró a la cuenta" value={elegida} onChange={(e) => setCuenta(e.target.value)}>
          {dondeCae.map((c) => (
            <option key={c.cuenta} value={c.cuenta}>
              {c.nombre}
            </option>
          ))}
        </Selector>
      )}
      {recibido > 0 && llevaba > 0 && (
        <p className="fondo-diferencia" aria-live="polite">
          {dif === 0 ? "Justo lo que llevabas." : <>Recibes {m(Math.abs(dif))} {dif > 0 ? "más" : "menos"} de lo que llevabas{dif > 0 ? ": la empresa puso más de lo estimado, o hubo intereses." : "."}</>}
        </p>
      )}
      <p className="gris">{fin.area ? "El depósito se anota como ingreso en esa cuenta y el fondo vuelve a cero." : "Sin un área de Finanzas, solo queda anotada la entrega."}</p>
      {error && (
        <p role="alert" className="toca-error">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado || recibido <= 0 || !fecha || (Boolean(fin.area) && !elegida)}>
          Registrar la entrega
        </button>
      </div>
    </form>
  );
}
