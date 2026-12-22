import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { fechaCorta, hoyLocal, numero } from "../lib/formato.ts";
import { Linea } from "../bloques/Linea.tsx";
import type { Area } from "../marco/areas.tsx";
import { useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Diferencia, importe } from "./comun.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import "./finanzas.css";

interface Tope {
  tope: string | null;
  fundamento: string | null;
  falta: string[];
}
interface CuentaDeRetiro {
  cuenta: string;
  nombre: string;
  banco: string | null;
  moneda: string;
  tipo: string | null;
  regimen: string | null;
  regimen_id: string | null;
  retiro_desde: { fecha: string; dias_faltan: number; ya_puedes: boolean } | null;
  aportado: { todo: string; propio: string; terceros: string; obligatoria: string; patronal: string; gobierno: string };
  valor: string | null;
  valor_al: string | null;
  rendimiento: string | null;
  rendimiento_pct: number | null;
  rendimiento_anualizado_pct: number | null;
  aportado_incompleto?: boolean;
  desglose: { subcuenta: string; valor: string; fecha: string }[];
  serie: { fecha: string; valor: string; aportado: string }[];
}
interface Respuesta {
  ejercicio: number;
  cuentas: CuentaDeRetiro[];
  deducibles: { regimen: string | null; nombre: string; aportado: string; tope: Tope; queda: string | null; excedido: boolean | null }[];
  avisos: string[];
  reglas: { regimenes: { regimen: string; nombre: string }[] };
}

const TIPOS: Record<string, string> = { afore: "Afore", ppr: "PPR", otro: "Otra" };
const ORIGENES: [string, string][] = [
  ["propia", "Mía, voluntaria (sale de una cuenta mía)"],
  ["obligatoria", "Obligatoria del trabajador (nómina)"],
  ["patronal", "Del patrón"],
  ["gobierno", "Del gobierno"],
];

/** La cuenta de retiro en su ficha: tipo y datos, lo aportado, el valor, el rendimiento y lo deducible contra su tope. Todo estimado. */
export function Retiro({ area, cuenta, moneda, alHecho }: { area: Area; cuenta: string; moneda: string; alHecho: () => void }) {
  const lectura = useAccion<Respuesta>("finanzas.retiro", { area: area.area, cuenta });
  const [que, setQue] = useState<"aportar" | "valor" | "datos" | null>(null);
  if (!lectura.datos) return null;
  const r = lectura.datos;
  const c = r.cuentas[0];
  if (!c) return null;
  const d = r.deducibles.find((x) => x.regimen === c.regimen_id);
  const hecho = () => (setQue(null), lectura.recargar(), alHecho());
  return (
    <section className="rend" aria-label="Retiro">
      <h3>Retiro</h3>
      <p className="fin-datos">
        <span>{c.tipo ? TIPOS[c.tipo] : "Sin tipo"}</span>
        {c.banco && <span>{c.banco}</span>}
        <span>{c.regimen ? `Régimen ${c.regimen}` : "Sin régimen"}</span>
        {c.retiro_desde && <span>{c.retiro_desde.ya_puedes ? `Ya puedes retirar sin penalización (desde el ${fechaCorta(c.retiro_desde.fecha)})` : `Sin penalización desde el ${fechaCorta(c.retiro_desde.fecha)} (faltan ${numero(c.retiro_desde.dias_faltan)} días)`}</span>}
      </p>
      <p className="fin-datos">
        <span>Aportado {importe(c.aportado.todo, moneda)} (estimado)</span>
        <span>Tuyo {importe(c.aportado.propio, moneda)}</span>
        {c.aportado.terceros !== "0.00" && <span>De terceros {importe(c.aportado.terceros, moneda)}</span>}
      </p>
      {c.valor !== null ? (
        <p className="fin-datos">
          <span>Vale {importe(c.valor, moneda)} al {c.valor_al} (estimado)</span>
          {c.rendimiento !== null && (
            <span>
              Rendimiento <Diferencia monto={c.rendimiento} moneda={moneda} />
              {c.rendimiento_pct !== null && ` (${numero(c.rendimiento_pct)} %)`}
            </span>
          )}
          {c.rendimiento_anualizado_pct !== null && <span>Anualizado simple {numero(c.rendimiento_anualizado_pct)} %</span>}
          {c.aportado_incompleto && <span className="gris">{FALTA_OBLIGATORIO}</span>}
        </p>
      ) : (
        <QueCopiar />
      )}
      {c.serie.length >= 2 && <ValorContraAportado serie={c.serie} />}
      {c.serie.length === 1 && <p className="gris">Con un segundo valor anotado aparece la gráfica de valor contra aportado.</p>}
      {c.desglose.length > 0 && <Desglose desglose={c.desglose} moneda={moneda} />}
      <AportesDeNomina />
      {d && (
        <p className="fin-datos">
          {d.tope.tope === null ? (
            <span>Deducible {r.ejercicio}: {importe(d.aportado, moneda)} aportados en ese régimen; el tope no está definido todavía{d.tope.falta.length ? ` (falta ${d.tope.falta.join(", ")})` : ""}.</span>
          ) : (
            <span>
              Deducible {r.ejercicio}: {importe(d.aportado, moneda)} en ese régimen, de un tope estimado de {importe(d.tope.tope, moneda)}
              {d.excedido ? ": ya pasaste el tope" : `; te quedan ${importe(d.queda, moneda)}`}.
            </span>
          )}
        </p>
      )}
      {area.nivel !== "leer" && (
        <div className="acciones-registro">
          <button type="button" className="boton pri" onClick={() => setQue("aportar")}>
            Aportar
          </button>
          <button type="button" className="boton" onClick={() => setQue("valor")}>
            Anotar valor
          </button>
          <button type="button" className="boton" onClick={() => setQue("datos")}>
            Editar datos
          </button>
        </div>
      )}
      <p className="gris pie">Estimado con lo que capturaste; no es asesoría fiscal. La deducibilidad y el tope dependen de tu declaración y de la ley vigente.</p>
      {que === "aportar" && <AportarARetiro area={area} cuenta={cuenta} nombre={c.nombre} moneda={moneda} alCerrar={() => setQue(null)} alHecho={hecho} />}
      {que === "valor" && <AnotarValor area={area} cuenta={cuenta} nombre={c.nombre} moneda={moneda} alCerrar={() => setQue(null)} alHecho={hecho} />}
      {que === "datos" && <EditarDatos area={area} actual={c} regimenes={r.reglas.regimenes.map((x) => x.nombre)} alCerrar={() => setQue(null)} alHecho={hecho} />}
    </section>
  );
}

/** Sin lo que ponen patrón y gobierno, el valor de la Afore contra lo tuyo no dice cuánto rindió. */
export const FALTA_OBLIGATORIO = "Falta lo que aportan tu patrón y el gobierno (viene en tu estado de cuenta): sin eso no se sabe cuánto es rendimiento.";

/** Lo que hay que copiar del estado de cuenta de la Afore: sin esto no hay valor ni rendimiento. */
export function QueCopiar() {
  return (
    <div className="rend-forma">
      <p className="gris">Aún no hay un valor anotado. Copia de tu estado de cuenta:</p>
      <ol className="pasos-vacio">
        <li>El saldo total y la fecha del corte (la que trae el estado de cuenta).</li>
        <li>El saldo de cada subcuenta: retiro (RCV), vivienda y aportaciones voluntarias.</li>
      </ol>
      <p className="gris">Anótalo con «Anotar valor»: una vez el saldo total y otra por cada subcuenta.</p>
    </div>
  );
}

const centavos = (pesos: string) => Math.round(Number(pesos) * 100);

/** El valor de cada estado de cuenta anotado contra lo aportado hasta entonces: lo que separa a las dos líneas es el rendimiento. */
function ValorContraAportado({ serie }: { serie: CuentaDeRetiro["serie"] }) {
  const d = {
    estado: "ok" as const,
    tipo: "linea" as const,
    puntos: serie.map((p) => ({ fecha: p.fecha, valor: centavos(p.valor) })),
    formato: "dinero" as const,
    moneda: "MXN",
    nombre: "Vale (estimado)",
    referencia: { nombre: "Aportado", puntos: serie.map((p) => ({ fecha: p.fecha, valor: centavos(p.aportado) })) },
  };
  return <Linea d={d} titulo="Valor contra aportado" agrupar="dia" coleccion="" forma="linea" />;
}

/** El valor por subcuenta, con su parte del total anotado. */
function Desglose({ desglose, moneda }: { desglose: CuentaDeRetiro["desglose"]; moneda: string }) {
  const total = desglose.reduce((a, s) => a + Number(s.valor), 0);
  return (
    <ul className="fin-lista" aria-label="Por subcuenta (estimado)">
      {desglose.map((s) => (
        <li key={s.subcuenta}>
          <div className="fin-renglon">
            <strong>{s.subcuenta}</strong>
            <span className="fin-cifra">{importe(s.valor, moneda)}</span>
          </div>
          <div className="fin-datos">
            <span>{total > 0 ? `${Math.round((Number(s.valor) / total) * 100)} % de lo anotado` : "Sin saldo"}</span>
            <span>al {fechaCorta(s.fecha)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

interface Nomina {
  empleos: { acumulado: { recibos: number; seguridad_social: string; por_grupo: { retiro: string } } }[];
}

/** Lo que los recibos de Trabajo dicen que se descontó para retiro este año. Solo lo que traen con el grupo «retiro»; el IMSS viene junto y no se separa. */
function AportesDeNomina() {
  const { areas } = useAreas();
  const trabajo = areas.find((a) => a.modulo === "trabajo");
  const anio = new Date().getFullYear();
  const lectura = useAccion<Nomina>(trabajo ? "trabajo.nomina" : null, { area: trabajo?.area, anio });
  if (!trabajo || !lectura.datos) return null;
  const recibos = lectura.datos.empleos.reduce((a, e) => a + e.acumulado.recibos, 0);
  const retiro = lectura.datos.empleos.reduce((a, e) => a + Number(e.acumulado.por_grupo.retiro), 0);
  const imss = lectura.datos.empleos.reduce((a, e) => a + Number(e.acumulado.seguridad_social), 0);
  if (recibos === 0) return null;
  return retiro > 0 ? (
    <p className="fin-datos">
      <span>Descontado en tu nómina {anio} para retiro: {importe(retiro.toFixed(2))} en {recibos} recibos (estimado)</span>
      <span>Es informativo: no suma a lo aportado. Para sumarlo, aporta con origen «Obligatoria del trabajador».</span>
    </p>
  ) : imss > 0 ? (
    <p className="gris">Tus recibos de {anio} no traen una línea de retiro: el IMSS viene junto y no se puede separar con certeza.</p>
  ) : null;
}

function Errores({ texto }: { texto: string | null }) {
  return texto ? (
    <p className="error-formulario" role="alert">
      {texto}
    </p>
  ) : null;
}

/** Una aportación con su origen: la propia es un traspaso real desde una cuenta tuya; las de terceros no salen de ninguna. */
export function AportarARetiro({ area, cuenta, nombre, moneda, alCerrar, alHecho }: { area: Area; cuenta: string; nombre: string; moneda: string; alCerrar: () => void; alHecho: () => void }) {
  const cuentas = useAccion<{ cuentas: { cuenta: string; nombre: string; clase: string; moneda: string }[] }>("finanzas.resumen", { area: area.area, campos: ["cuentas"] });
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const [origen, setOrigen] = useState("propia");
  const [de, setDe] = useState("");
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const [deducible, setDeducible] = useState("no");
  const [ejercicio, setEjercicio] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const candidatas = (cuentas.datos?.cuentas ?? []).filter((c) => !["credito", "prestamo", "retiro"].includes(c.clase) && c.moneda === moneda);
  const origenCuenta = de || candidatas[0]?.cuenta || "";

  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      await dinero("finanzas.aportar_a_retiro", {
        area: area.area,
        cuenta,
        origen,
        ...(origen === "propia" ? { de: origenCuenta } : {}),
        monto: monto.trim(),
        fecha,
        deducible: deducible === "si",
        ...(deducible === "si" && ejercicio.trim() ? { ejercicio: Number(ejercicio) } : {}),
        huella: `web|${crypto.randomUUID()}`,
        motivo: "aportación desde la ficha de la cuenta",
      });
      avisar("Aportación registrada");
      alHecho();
    } catch (e) {
      setEnviando(false);
      if (!(e instanceof Cancelada)) setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={`Aportar a ${nombre}`}>
      <form className="formulario" onSubmit={enviar} noValidate>
        <Errores texto={error} />
        <Selector etiqueta="Origen" value={origen} onChange={(e) => setOrigen(e.target.value)} ayuda={origen === "propia" ? undefined : "No sale de ninguna cuenta tuya: sube lo aportado, no tu saldo."}>
          {ORIGENES.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </Selector>
        {origen === "propia" && (
          <Selector etiqueta="Sale de" value={origenCuenta} onChange={(e) => setDe(e.target.value)}>
            {candidatas.map((c) => (
              <option key={c.cuenta} value={c.cuenta}>
                {c.nombre}
              </option>
            ))}
          </Selector>
        )}
        <Campo etiqueta={`Monto (${moneda})`} inputMode="decimal" autoComplete="off" placeholder="0.00" value={monto} onChange={(e) => setMonto(e.target.value)} />
        <Campo etiqueta="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        <Selector etiqueta="¿Es deducible?" value={deducible} onChange={(e) => setDeducible(e.target.value)} ayuda="Es tu criterio; confírmalo con tu fuente fiscal.">
          <option value="no">No</option>
          <option value="si">Sí</option>
        </Selector>
        {deducible === "si" && <Campo etiqueta="Ejercicio fiscal" inputMode="numeric" placeholder={fecha.slice(0, 4)} value={ejercicio} onChange={(e) => setEjercicio(e.target.value)} ayuda="Sin él, el año de la fecha." />}
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando || !monto.trim() || (origen === "propia" && !origenCuenta)}>
            {enviando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
      {dialogo}
    </Dialogo>
  );
}

export function AnotarValor({ area, cuenta, nombre, moneda, alCerrar, alHecho }: { area: Area; cuenta: string; nombre: string; moneda: string; alCerrar: () => void; alHecho: () => void }) {
  const avisar = useAviso();
  const [valor, setValor] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const [subcuenta, setSubcuenta] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      const comun = { area: area.area, cuenta, valor: valor.trim(), fecha, huella: `web|${crypto.randomUUID()}` };
      if (subcuenta.trim()) await accion("finanzas.capturar_subcuenta", { ...comun, subcuenta: subcuenta.trim(), motivo: "desglose anotado desde la ficha de la cuenta" });
      else await accion("finanzas.capturar_valor", { ...comun, motivo: "valor anotado desde la ficha de la cuenta" });
      avisar("Valor anotado");
      alHecho();
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={`Valor de ${nombre}`}>
      <form className="formulario" onSubmit={enviar} noValidate>
        <Errores texto={error} />
        <Campo etiqueta={`Vale (${moneda})`} inputMode="decimal" autoComplete="off" placeholder="0.00" value={valor} onChange={(e) => setValor(e.target.value)} />
        <Campo etiqueta="Al día" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        <Campo etiqueta="Subcuenta (opcional)" list="subcuentas-de-retiro" placeholder="vivienda, voluntarias…" value={subcuenta} onChange={(e) => setSubcuenta(e.target.value)} ayuda="Solo para el desglose de una Afore; vacío, es el valor de toda la cuenta." />
        <datalist id="subcuentas-de-retiro">
          {["Retiro (RCV)", "Vivienda", "Voluntarias"].map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando || !valor.trim()}>
            {enviando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

function EditarDatos({ area, actual, regimenes, alCerrar, alHecho }: { area: Area; actual: CuentaDeRetiro; regimenes: string[]; alCerrar: () => void; alHecho: () => void }) {
  const avisar = useAviso();
  const [tipo, setTipo] = useState(actual.tipo ?? "afore");
  const [institucion, setInstitucion] = useState(actual.banco ?? "");
  const [regimen, setRegimen] = useState(actual.regimen ?? "");
  const [desde, setDesde] = useState(actual.retiro_desde?.fecha ?? "");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      await accion("finanzas.definir_retiro", { area: area.area, cuenta: actual.cuenta, tipo, institucion: institucion.trim() || null, regimen: regimen.trim() || null, retiro_desde: desde || null, motivo: "datos de retiro editados desde la ficha" });
      avisar("Datos guardados");
      alHecho();
    } catch (e) {
      setEnviando(false);
      // sin cambios no es un error que mostrar
      if (e instanceof ErrorDeAccion && /no cambia nada/.test(e.message)) return alCerrar();
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={`Datos de ${actual.nombre}`}>
      <form className="formulario" onSubmit={enviar} noValidate>
        <Errores texto={error} />
        <Selector etiqueta="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {Object.entries(TIPOS).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </Selector>
        <Campo etiqueta="Institución" value={institucion} onChange={(e) => setInstitucion(e.target.value)} />
        <Campo etiqueta="Régimen fiscal del plan" list="regimenes-de-retiro" placeholder="por ejemplo, art. 151" value={regimen} onChange={(e) => setRegimen(e.target.value)} ayuda="Texto de tu lista de regímenes; si no está, se añade." />
        <datalist id="regimenes-de-retiro">
          {regimenes.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
        <Campo etiqueta="Se puede retirar sin penalización desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} ayuda="Opcional." />
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando}>
            {enviando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
