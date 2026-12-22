import { type FraseLeida, comercioNormalizado } from "@nodo/finanzas/frase";
import { useEffect, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import { Gasto } from "./Gasto.tsx";
import { Dividir } from "./Dividir.tsx";
import { Rendimientos } from "./Rendimientos.tsx";
import { Retiro } from "./Retiro.tsx";
import "./finanzas.css";

/**
 * Las acciones de Finanzas que se ofrecen sobre un registro, en su hoja: el rendimiento de una cuenta (o su retiro, si es de retiro), «Acomodar» un aviso, «Registrar» un cargo fijo
 * y «Deshacer operación» en un movimiento que es parte de una operación. Es la convención `sobre` de las acciones.
 */
export function AccionesDeRegistro({ coleccion, registro, version, datos, alHecho }: { coleccion: string; registro: string; version: number; datos: Record<string, unknown>; alHecho: () => void }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.colecciones.some((c) => c.coleccion === coleccion));
  const clave = area?.colecciones.find((c) => c.coleccion === coleccion)?.clave;
  if (!area || area.modulo !== "finanzas" || area.nivel === "leer") return null;
  const cuadrar = clave === "cuentas" && <Cuadrar area={area} cuenta={registro} moneda={String(datos.moneda ?? "MXN")} alHecho={alHecho} />;
  if (clave === "cuentas" && datos.clase === "retiro") return <Retiro area={area} cuenta={registro} moneda={String(datos.moneda ?? "MXN")} alHecho={alHecho} />;
  if (clave === "cuentas" && datos.clase !== "credito" && datos.clase !== "prestamo") return <>{cuadrar}<Rendimientos area={area} cuenta={registro} moneda={String(datos.moneda ?? "MXN")} alHecho={alHecho} /></>;
  if (cuadrar) return cuadrar;
  if (clave === "por_confirmar") return <Acomodar area={area} registro={registro} version={version} alHecho={alHecho} />;
  if (clave === "recurrentes") return <Boton area={area} texto="Registrar este cargo" accionId="finanzas.registrar_recurrente" entrada={{ recurrente: registro, version }} alHecho={alHecho} />;
  if (clave === "ingresos_recurrentes" && (datos.estado === "activo" || datos.estado === "estimado" || !datos.estado)) return <Boton area={area} texto="Registrar lo que cayó" accionId="finanzas.registrar_ingreso" entrada={{ ingreso: registro, version }} alHecho={alHecho} />;
  const divisible = clave === "movimientos" && (datos.clase === "gasto" || datos.clase === "ingreso") && !datos.operacion && !datos.fuente && datos.bruto == null && datos.retencion == null && datos.imss == null && !datos.cfdi;
  // un gasto o ingreso suelto: no un cargo fijo, una compra a meses ni un rendimiento
  const suelto = divisible && datos.origen !== "recurrente" && datos.meses == null && datos.periodo_desde == null;
  if (divisible) return <div className="acciones-registro acciones-grupo"><Dividir area={area} registro={registro} version={version} datos={datos} alHecho={alHecho} />{suelto && <OtraVez area={area} datos={datos} alHecho={alHecho} />}{datos.categoria ? <OtrosDelComercio area={area} coleccion={coleccion} registro={registro} datos={datos} alHecho={alHecho} /> : null}</div>;
  if (clave === "movimientos" && datos.operacion) return <Boton area={area} texto="Deshacer operación" accionId="finanzas.deshacer_operacion" entrada={{ movimiento: registro }} alHecho={alHecho} />;
  return null;
}

/** «Anotar otra vez»: abre la hoja de anotar con el monto, el concepto, la cuenta y la categoría de este movimiento y la fecha de hoy. No guarda nada hasta que la persona lo confirme. */
function OtraVez({ area, datos, alHecho }: { area: Area; datos: Record<string, unknown>; alHecho: () => void }) {
  const [abierta, setAbierta] = useState(false);
  const desde: FraseLeida = { clase: datos.clase === "ingreso" ? "ingreso" : "gasto", monto: Math.abs(Number(datos.importe ?? 0)) || null, concepto: String(datos.concepto ?? ""), cuenta: datos.cuenta ? String(datos.cuenta) : null, cuentaDudosa: false, categoria: datos.categoria ? String(datos.categoria) : null, fecha: null, dudas: [] };
  return (
    <>
      <button type="button" className="boton" onClick={() => setAbierta(true)}>
        Anotar otra vez
      </button>
      {abierta && <Gasto area={area} desde={desde} alCerrar={() => setAbierta(false)} alGuardar={alHecho} />}
    </>
  );
}

/** Cuadrar con el banco: el saldo real entra como un ajuste (no es gasto ni ingreso del mes). Una tarjeta que se debe va en negativo. */
function Cuadrar({ area, cuenta, moneda, alHecho }: { area: Area; cuenta: string; moneda: string; alHecho: () => void }) {
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const [saldo, setSaldo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  async function correr() {
    setOcupado(true);
    try {
      const r = await dinero<{ ajuste: string }>("finanzas.ajustar_saldo", { area: area.area, cuenta, saldo_real: saldo.replace(/[$,\s]/g, ""), motivo: "cuadrar con el banco desde la web" });
      setSaldo("");
      alHecho();
      avisar(`Listo: ajuste de ${r.ajuste}`);
    } catch (e) {
      if (!(e instanceof Cancelada)) avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo.");
    } finally {
      setOcupado(false);
    }
  }
  return (
    <details className="acciones-registro">
      <summary>Cuadrar con el banco</summary>
      <Campo etiqueta={`Saldo que dice el banco (${moneda})`} inputMode="decimal" autoComplete="off" placeholder="0.00" value={saldo} onChange={(e) => setSaldo(e.target.value)} ayuda="La diferencia entra como ajuste: no cuenta como gasto ni ingreso. Si es una tarjeta, lo que debes va en negativo." />
      <button type="button" className="boton" disabled={ocupado || !saldo.trim()} onClick={() => void correr()}>
        Cuadrar
      </button>
      {dialogo}
    </details>
  );
}

function Boton({ area, texto, accionId, entrada, alHecho }: { area: Area; texto: string; accionId: string; entrada: Record<string, unknown>; alHecho: () => void }) {
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const [ocupado, setOcupado] = useState(false);
  async function correr() {
    setOcupado(true);
    try {
      await dinero(accionId, { ...(accionId === "finanzas.deshacer_operacion" ? {} : { area: area.area }), ...entrada, motivo: `${texto.toLowerCase()} desde la web` });
      alHecho();
      avisar("Listo");
    } catch (e) {
      setOcupado(false);
      if (!(e instanceof Cancelada)) avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo.");
    }
  }
  return (
    <div className="acciones-registro">
      <button type="button" className="boton" disabled={ocupado} onClick={() => void correr()}>
        {texto}
      </button>
      {dialogo}
    </div>
  );
}

function Acomodar({ area, registro, version, alHecho }: { area: Area; registro: string; version: number; alHecho: () => void }) {
  const datos = useAccion<{ cuentas: { cuenta: string; nombre: string; tanda?: boolean }[]; categorias_disponibles: { categoria: string; nombre: string }[]; por_confirmar: { pago: string; cuenta_sugerida: string | null }[] }>("finanzas.resumen", { area: area.area, campos: ["cuentas", "categorias_disponibles", "por_confirmar"] });
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const [cuenta, setCuenta] = useState("");
  const [categoria, setCategoria] = useState("");
  const [ocupado, setOcupado] = useState(false);
  if (!datos.datos) return null;
  const sugerida = datos.datos.por_confirmar.find((p) => p.pago === registro)?.cuenta_sugerida;
  async function acomodar() {
    setOcupado(true);
    try {
      await dinero("finanzas.acomodar_pago", { area: area.area, pago: registro, version, ...(cuenta || sugerida ? { cuenta: cuenta || sugerida } : {}), ...(categoria ? { categoria } : {}), motivo: "acomodado desde la web" });
      alHecho();
      avisar("Aviso acomodado como gasto");
    } catch (e) {
      setOcupado(false);
      if (!(e instanceof Cancelada)) avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo.");
    }
  }
  return (
    <div className="acomodar">
      <Selector etiqueta="Cuenta" ayuda={sugerida ? `Sugerida por la terminación: ${sugerida}` : "No sé cuál es: elige una."} value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
        <option value="">{sugerida ?? "Elige una cuenta"}</option>
        {datos.datos.cuentas.filter((c) => !c.tanda).map((c) => (
          <option key={c.cuenta} value={c.cuenta}>
            {c.nombre}
          </option>
        ))}
      </Selector>
      <Selector etiqueta="Categoría" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
        <option value="">Sin categoría</option>
        {datos.datos.categorias_disponibles.map((c) => (
          <option key={c.categoria} value={c.categoria}>
            {c.nombre}
          </option>
        ))}
      </Selector>
      <div className="acciones-registro">
        <button type="button" className="boton pri" disabled={ocupado || (!cuenta && !sugerida)} onClick={() => void acomodar()}>
          Acomodar como gasto
        </button>
      </div>
      {dialogo}
    </div>
  );
}

/** Los otros movimientos del mismo comercio que tienen otra categoría o ninguna: se pasan a la de este, solo si la persona lo pide (hasta 500, se deshace por lote). */
function OtrosDelComercio({ area, coleccion, registro, datos, alHecho }: { area: Area; coleccion: string; registro: string; datos: Record<string, unknown>; alHecho: () => void }) {
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const [otros, setOtros] = useState<{ registro: string; version: number }[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const comercio = comercioNormalizado(String(datos.concepto ?? ""));
  useEffect(() => {
    if (!comercio) return;
    let vigente = true;
    (async () => {
      const hallados: { registro: string; version: number }[] = [];
      let siguiente: string | undefined;
      for (let pagina = 0; pagina < 5; pagina++) {
        const r = await accion<{ registros: { registro: string; version: number; datos: Record<string, unknown> }[]; siguiente: string | null }>("nucleo.leer_registros", { coleccion, campos: ["concepto", "categoria", "operacion", "clase"], siguiente });
        for (const x of r.registros) if (x.registro !== registro && !x.datos.operacion && x.datos.clase === datos.clase && x.datos.categoria !== datos.categoria && comercioNormalizado(String(x.datos.concepto ?? "")) === comercio) hallados.push({ registro: x.registro, version: x.version });
        if (!r.siguiente) break;
        siguiente = r.siguiente;
      }
      if (vigente) setOtros(hallados.slice(0, 500));
    })().catch(() => {});
    return () => {
      vigente = false;
    };
  }, [coleccion, registro, comercio, datos.categoria, datos.clase]);
  if (otros.length === 0) return null;
  const nombre = comercio.charAt(0).toUpperCase() + comercio.slice(1);
  async function cambiar() {
    setOcupado(true);
    try {
      const r = await dinero<{ lote: string; cambiados: number }>("finanzas.recategorizar", { area: area.area, movimientos: otros, categoria: datos.categoria, motivo: "misma categoría para el mismo comercio, desde la web" });
      alHecho();
      avisar(`Listo: ${r.cambiados} de ${nombre} cambiaron de categoría`, async () => {
        try {
          await accion("finanzas.deshacer_operacion", { lote: r.lote, motivo: "deshecho desde la web" });
          alHecho();
          avisar("Cambio deshecho");
        } catch (e) {
          avisar((e as Error).message);
        }
      });
    } catch (e) {
      setOcupado(false);
      if (!(e instanceof Cancelada)) avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo.");
    }
  }
  return (
    <>
      <button type="button" className="boton" disabled={ocupado} onClick={() => void cambiar()}>
        Cambiar también los otros {otros.length} de {nombre}
      </button>
      {dialogo}
    </>
  );
}
