import { type CSSProperties, type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { diaMes, hoyLocal } from "../lib/formato.ts";
import type { Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import { Diferencia, Hoja, SinActualizar, importe, mesLegible } from "./comun.tsx";
import { CaudalesDeIngreso, tonoDeIngreso } from "./IngresosCaudales.tsx";

interface Ingreso {
  ingreso: string;
  version: number;
  nombre: string;
  clase: string | null;
  monto: string | null;
  moneda: string;
  frecuencia: string | null;
  siguiente_fecha: string;
  cuenta: string | null;
  estado: string;
  ultimo: { fecha: string; real: string; esperado: string; diferencia: string } | null;
}
interface Respuesta {
  ingresos: Ingreso[];
  periodos: { mes: string; moneda: string; esperado: string; real: string; diferencia: string; pendiente: string }[];
  al_dia: boolean;
}
const sinCobros = (p: { esperado: string; real: string }) => Number(p.esperado) === 0 && Number(p.real) === 0;
const FRECUENCIA: Record<string, string> = { semanal: "cada semana", quincenal: "cada quincena", mensual: "cada mes", anual: "cada año" };
const ESTADO: Record<string, string> = { estimado: "Estimado: monto aproximado, cuenta en las proyecciones", pausado: "Pausado", cancelado: "Cancelado" };

/** Sueldo e ingresos que se repiten: lo esperado, lo que de verdad cayó y la diferencia. */
export function Ingresos({ area }: { area: Area }) {
  const lectura = useAccion<Respuesta>("finanzas.ingresos", { area: area.area });
  const { escribe } = useNivel(area.area);
  const [registrando, setRegistrando] = useState<Ingreso | null>(null);
  const [nuevo, setNuevo] = useState(false);
  return (
    <Cargable lectura={lectura} que="los ingresos">
      {(r) =>
        !r.al_dia ? (
          <SinActualizar area={area} alActualizar={lectura.recargar} />
        ) : (
          <>
            {r.ingresos.length > 0 && (
              <Hoja titulo="De dónde viene tu dinero" objeto="maletin">
                <CaudalesDeIngreso fuentes={r.ingresos} />
              </Hoja>
            )}
            <Hoja titulo="Ingresos recurrentes">
              {r.ingresos.length === 0 ? (
                <div className="cau-vacio">
                  <svg viewBox="0 0 120 70" aria-hidden="true" focusable="false">
                    <path className="v1" d="M0 12C45 12 60 32 96 32V44C60 44 45 24 0 24Z" />
                    <path className="v2" d="M0 46C45 46 60 38 96 38V50C60 50 45 58 0 58Z" />
                    <rect className="caja" x="96" y="14" width="22" height="42" rx="5" />
                  </svg>
                  <p className="gris">Aún no hay ingresos recurrentes. Anota tu sueldo con lo que esperas que caiga en cada pago y verás aquí de dónde viene tu dinero.</p>
                  {escribe && (
                    <button type="button" className="boton pri" onClick={() => setNuevo(true)}>
                      Nuevo ingreso
                    </button>
                  )}
                </div>
              ) : (
                <ul className="fin-lista tarjetas">
                  {r.ingresos.map((i, k) => (
                    <li key={i.ingreso} style={{ "--tono": tonoDeIngreso(k) } as CSSProperties}>
                      <div className="fin-renglon">
                        <span className="fin-nombre"><strong>{i.nombre}</strong></span>
                        <span className="fin-cifra">{importe(i.monto, i.moneda)}</span>
                      </div>
                      <div className="fin-datos">
                        <span>{i.frecuencia ? FRECUENCIA[i.frecuencia] : "sin frecuencia"}</span>
                        <span>Siguiente: {diaMes(i.siguiente_fecha)}</span>
                        <span>{i.cuenta ? `Cae en ${i.cuenta}` : "Sin cuenta"}</span>
                        {ESTADO[i.estado] && <span>{ESTADO[i.estado]}</span>}
                      </div>
                      {i.ultimo && (
                        <p className="gris">
                          Último: {diaMes(i.ultimo.fecha)}, cayeron {importe(i.ultimo.real, i.moneda)} de {importe(i.ultimo.esperado, i.moneda)} (<Diferencia monto={i.ultimo.diferencia} moneda={i.moneda} />).
                        </p>
                      )}
                      {escribe && (i.estado === "activo" || i.estado === "estimado") && (
                        <div className="acciones-registro">
                          <button type="button" className="boton pri" onClick={() => setRegistrando(i)}>
                            Registrar lo que cayó
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {escribe && r.ingresos.length > 0 && (
                <div className="acciones-registro">
                  <button type="button" className="boton pri" onClick={() => setNuevo(true)}>
                    Nuevo ingreso
                  </button>
                </div>
              )}
            </Hoja>
            {r.periodos.length > 0 && (
              <Hoja titulo="Por mes: lo que cobras de tus ingresos recurrentes">
                <div className="fin-tabla">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Mes</th>
                        <th scope="col">Esperado</th>
                        <th scope="col">Cayó</th>
                        <th scope="col">Diferencia</th>
                        <th scope="col">Falta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.periodos.map((p) => (
                        <tr key={`${p.mes}-${p.moneda}`}>
                          <td>
                            {mesLegible(p.mes)}
                            {p.moneda !== "MXN" ? ` ${p.moneda}` : ""}
                          </td>
                          {sinCobros(p) ? (
                            <td colSpan={3} className="gris">Ningún cobro registrado contra un ingreso recurrente</td>
                          ) : (
                            <>
                              <td>{importe(p.esperado)}</td>
                              <td>{importe(p.real)}</td>
                              <td>
                                <Diferencia monto={p.diferencia} />
                              </td>
                            </>
                          )}
                          <td>{importe(p.pendiente)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="pie">Cuenta solo los cobros que registras contra uno de los ingresos recurrentes de arriba: «Esperado» es lo que se esperaba de lo que ya cayó y «Falta» lo que aún toca según sus fechas. Un ingreso que anotas suelto no entra aquí, aunque sí suma en el ingreso del mes de la portada.</p>
              </Hoja>
            )}
            {registrando && <Registrar area={area} ingreso={registrando} alCerrar={() => setRegistrando(null)} alRegistrar={() => (setRegistrando(null), lectura.recargar())} />}
            {nuevo && <Nuevo area={area} alCerrar={() => setNuevo(false)} alCrear={() => (setNuevo(false), lectura.recargar())} />}
          </>
        )
      }
    </Cargable>
  );
}

function Registrar({ area, ingreso, alCerrar, alRegistrar }: { area: Area; ingreso: Ingreso; alCerrar: () => void; alRegistrar: () => void }) {
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const [monto, setMonto] = useState(ingreso.monto ?? "");
  const [fecha, setFecha] = useState(hoyLocal());
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  async function registrar(ev: FormEvent) {
    ev.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      const r = await dinero<{ movimiento: string; diferencia: string; saldo: string }>("finanzas.registrar_ingreso", { area: area.area, ingreso: ingreso.ingreso, version: ingreso.version, monto: monto.trim(), fecha, huella: `web|${crypto.randomUUID()}`, motivo: "registrado desde Ingresos" });
      alRegistrar();
      avisar(
        `Registrado: ${ingreso.nombre}. Diferencia ${importe(r.diferencia)}`,
        async () => {
          try {
            await accion("finanzas.deshacer_operacion", { movimiento: r.movimiento, motivo: "deshecho desde la web" });
            alRegistrar();
            avisar("Registro deshecho");
          } catch (e) {
            avisar((e as Error).message);
          }
        },
      );
    } catch (e) {
      setEnviando(false);
      if (e instanceof Cancelada) return;
      setError(e instanceof ErrorDeAccion ? (e.codigo === "conflicto" ? "Alguien ya lo registró: se actualizó la lista." : e.message) : "No se pudo registrar.");
      if (e instanceof ErrorDeAccion && e.codigo === "conflicto") alRegistrar();
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={`Lo que cayó de ${ingreso.nombre}`}>
      <form className="formulario" onSubmit={registrar} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <Campo etiqueta={`Monto que cayó (${ingreso.moneda})`} inputMode="decimal" autoComplete="off" value={monto} onChange={(e) => setMonto(e.target.value)} ayuda={ingreso.monto ? `Se esperaban ${importe(ingreso.monto, ingreso.moneda)}.` : undefined} />
        <Campo etiqueta="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando || !monto.trim()}>
            {enviando ? "Guardando…" : "Registrar"}
          </button>
        </div>
      </form>
      {dialogo}
    </Dialogo>
  );
}

function Nuevo({ area, alCerrar, alCrear }: { area: Area; alCerrar: () => void; alCrear: () => void }) {
  const cuentas = useAccion<{ cuentas: { cuenta: string; nombre: string; clase: string }[] }>("finanzas.resumen", { area: area.area, campos: ["cuentas"] });
  const avisar = useAviso();
  const [nombre, setNombre] = useState("Sueldo");
  const [monto, setMonto] = useState("");
  const [frecuencia, setFrecuencia] = useState("quincenal");
  const [siguiente, setSiguiente] = useState(hoyLocal());
  const [cuenta, setCuenta] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const donde = (cuentas.datos?.cuentas ?? []).filter((c) => !["credito", "prestamo"].includes(c.clase));
  const elegida = cuenta || donde[0]?.cuenta || "";
  const coleccion = area.colecciones.find((c) => c.clave === "ingresos_recurrentes")?.coleccion;
  async function crear(ev: FormEvent) {
    ev.preventDefault();
    if (!coleccion) return;
    setEnviando(true);
    setError(null);
    try {
      await accion("nucleo.crear_registro", { coleccion, unidad: "pesos", datos: { nombre: nombre.trim(), monto: monto.trim(), moneda: "MXN", frecuencia, siguiente_fecha: siguiente, cuenta: elegida, estado: "activo", clase: nombre.toLowerCase().includes("sueldo") ? "sueldo" : "otro" }, motivo: "ingreso anotado desde Ingresos" });
      avisar(`Anotado: ${nombre.trim()}`);
      alCrear();
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Nuevo ingreso recurrente">
      <form className="formulario" onSubmit={crear} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <Campo etiqueta="Nombre" autoComplete="off" value={nombre} onChange={(e) => setNombre(e.target.value)} />
        <Campo etiqueta="Lo que esperas que caiga en cada pago (neto)" inputMode="decimal" autoComplete="off" placeholder="0.00" value={monto} onChange={(e) => setMonto(e.target.value)} />
        <Selector etiqueta="Cada cuándo" value={frecuencia} onChange={(e) => setFrecuencia(e.target.value)}>
          <option value="semanal">Cada semana</option>
          <option value="quincenal">Cada quincena (el 15 y el último día)</option>
          <option value="mensual">Cada mes</option>
          <option value="anual">Cada año</option>
        </Selector>
        <Campo etiqueta="Siguiente pago" type="date" value={siguiente} onChange={(e) => setSiguiente(e.target.value)} />
        <Selector etiqueta="Cae en" value={elegida} onChange={(e) => setCuenta(e.target.value)}>
          {donde.map((c) => (
            <option key={c.cuenta} value={c.cuenta}>
              {c.nombre}
            </option>
          ))}
        </Selector>
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando || !nombre.trim() || !monto.trim() || !elegida}>
            {enviando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
