import { type FormEvent, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { diaMes, hoyLocal } from "../lib/formato.ts";
import type { Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { MarcaDeFila } from "../ui/objetos/MarcaDeFila.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import { Diferencia, Hoja, SinActualizar, importe } from "./comun.tsx";
import { LoQueTienes, PatrimonioPorMes, type Reparto } from "./Panorama.tsx";
import { PilasDeDinero } from "./PilasDeDinero.tsx";
import { AnotarValor, AportarARetiro, FALTA_OBLIGATORIO, QueCopiar } from "./Retiro.tsx";

interface Posicion {
  cuenta: string;
  nombre: string;
  logo: string | null;
  clase: string;
  moneda: string;
  aportado: string;
  aportes: string;
  retiros: string;
  n_aportes: number;
  valor: string | null;
  valor_al: string | null;
  rendimiento: string | null;
  rendimiento_pct: number | null;
  aportado_incompleto?: boolean;
  desactualizado: boolean;
}
interface Respuesta {
  posiciones: Posicion[];
  por_moneda: Record<string, { aportado: string; valor: string; rendimiento: string; rendimiento_pct: number | null; sin_valor: number }>;
  distribucion: Reparto;
  patrimonio: { fecha: string; valor: string }[];
  al_dia: boolean;
}
type Que = { tipo: "valor" | "aportar" | "retirar"; posicion: Posicion };

/** Inversiones y retiro: lo aportado contra el valor que se anota a mano. No consulta ningún servicio. */
export function Inversiones({ area }: { area: Area }) {
  const lectura = useAccion<Respuesta>("finanzas.inversiones", { area: area.area });
  const { escribe } = useNivel(area.area);
  const [que, setQue] = useState<Que | null>(null);
  return (
    <Cargable lectura={lectura} que="las inversiones">
      {(r) =>
        !r.al_dia ? (
          <SinActualizar area={area} alActualizar={lectura.recargar} />
        ) : (
          <>
            {r.posiciones.length > 0 && (
              <Hoja titulo="Inversiones" objeto="monedas">
                {Object.entries(r.por_moneda).map(([moneda, t]) => (
                  <p key={moneda} className="losa-cifra">
                    {importe(t.valor, moneda)}
                  </p>
                ))}
                <p className="losa-nota">Lo que valen hoy, con lo que anotaste a mano.</p>
              </Hoja>
            )}
            <LoQueTienes reparto={r.distribucion} />
            <PatrimonioPorMes puntos={r.patrimonio} />
            {Object.entries(r.por_moneda).length > 0 && (
              <Hoja titulo="Lo que pusiste y lo que ganó">
                <div className="pil-hoja">
                  <PilasDeDinero
                    etiqueta="Lo aportado y lo ganado por cuenta"
                    capaBase="Lo que pusiste"
                    capaExtra="Lo que ganó"
                    pilas={r.posiciones.filter((p) => p.moneda === "MXN").map((p) => ({ id: p.cuenta, nombre: p.nombre, base: Math.round(Number(p.aportado) * 100), extra: p.rendimiento === null ? null : Math.round(Number(p.rendimiento) * 100) }))}
                  />
                  <div>
                    {Object.entries(r.por_moneda).map(([moneda, t]) => (
                      <dl key={moneda} className="pil-resumen">
                        <div><dt>Aportado</dt><dd>{importe(t.aportado, moneda)}</dd></div>
                        <div><dt>Vale hoy</dt><dd>{importe(t.valor, moneda)}{t.sin_valor > 0 && <small>{t.sin_valor} sin valor anotado</small>}</dd></div>
                        {t.rendimiento_pct !== null && (
                          <div><dt>Rendimiento</dt><dd className={Number(t.rendimiento) < 0 ? "neg" : undefined}><Diferencia monto={t.rendimiento} moneda={moneda} /><small>{t.rendimiento_pct} %</small></dd></div>
                        )}
                      </dl>
                    ))}
                  </div>
                </div>
              </Hoja>
            )}
            <Hoja titulo="Semanas cotizadas">
              <p className="gris">Cuántas semanas llevas en el IMSS, tus lagunas y cuántas te faltan, con lo que anotas a mano.</p>
              <Link className="boton fin-enlace" href={`/a/${area.area}/finanzas/semanas`}>
                Ver mis semanas
              </Link>
            </Hoja>
            <Hoja titulo="Posiciones">
              {r.posiciones.length === 0 ? (
                <p className="gris">No hay inversiones. Crea una cuenta de clase «inversión» o «retiro» y aporta con un traspaso.</p>
              ) : (
                <ul className="fin-lista">
                  {r.posiciones.map((p) => (
                    <li key={p.cuenta}>
                      <div className="fin-renglon">
                        <span className="fin-nombre">
                        <MarcaDeFila clave={p.logo} nombre={p.nombre} que={p.clase === "retiro" ? "caja" : "monedas"} />
                        <strong>{p.nombre}</strong>
                      </span>
                        <span className="fin-cifra">{p.valor ? importe(p.valor, p.moneda) : "Sin valor anotado"}</span>
                      </div>
                      <div className="fin-datos">
                        <span>{p.clase === "retiro" ? "Retiro" : "Inversión"}</span>
                        <span>Aportado {importe(p.aportado, p.moneda)}</span>
                        {p.rendimiento !== null && (
                          <span>
                            Rendimiento <Diferencia monto={p.rendimiento} moneda={p.moneda} />
                            {p.rendimiento_pct !== null && ` (${p.rendimiento_pct} %)`}
                          </span>
                        )}
                        {p.valor_al && <span>Valor al {diaMes(p.valor_al)}</span>}
                      </div>
                      {p.aportado_incompleto && p.valor && <p className="gris">{FALTA_OBLIGATORIO}</p>}
                      {p.clase === "retiro" && !p.valor && <QueCopiar />}
                      {p.desactualizado && !(p.clase === "retiro" && !p.valor) && <p className="gris">{p.valor_al ? "Ese valor tiene más de dos meses: anota el de tu último estado de cuenta." : "Anota cuánto vale hoy para ver su rendimiento."}</p>}
                      {escribe && (
                        <div className="acciones-registro">
                          <button type="button" className="boton pri" onClick={() => setQue({ tipo: "valor", posicion: p })}>
                            Anotar valor
                          </button>
                          <button type="button" className="boton" onClick={() => setQue({ tipo: "aportar", posicion: p })}>
                            Aportar
                          </button>
                          <button type="button" className="boton" onClick={() => setQue({ tipo: "retirar", posicion: p })}>
                            Retirar
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="pie">El valor lo anotas tú; aportar y retirar son traspasos y no cuentan como gasto. En una cuenta de retiro, «Aportar» pregunta el origen y si es deducible (estimado, no es asesoría fiscal).</p>
            </Hoja>
            {que && que.tipo === "aportar" && que.posicion.clase === "retiro" && <AportarARetiro area={area} cuenta={que.posicion.cuenta} nombre={que.posicion.nombre} moneda={que.posicion.moneda} alCerrar={() => setQue(null)} alHecho={() => (setQue(null), lectura.recargar())} />}
            {que && que.tipo === "valor" && que.posicion.clase === "retiro" && <AnotarValor area={area} cuenta={que.posicion.cuenta} nombre={que.posicion.nombre} moneda={que.posicion.moneda} alCerrar={() => setQue(null)} alHecho={() => (setQue(null), lectura.recargar())} />}
            {que && !(que.tipo === "aportar" && que.posicion.clase === "retiro") && !(que.tipo === "valor" && que.posicion.clase === "retiro") && <Movimiento area={area} que={que} alCerrar={() => setQue(null)} alHecho={() => (setQue(null), lectura.recargar())} />}
          </>
        )
      }
    </Cargable>
  );
}

function Movimiento({ area, que, alCerrar, alHecho }: { area: Area; que: Que; alCerrar: () => void; alHecho: () => void }) {
  const cuentas = useAccion<{ cuentas: { cuenta: string; nombre: string; clase: string; moneda: string; saldo: string }[] }>(que.tipo === "valor" ? null : "finanzas.resumen", { area: area.area, campos: ["cuentas"] });
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const [otra, setOtra] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const p = que.posicion;
  const candidatas = (cuentas.datos?.cuentas ?? []).filter((c) => !["credito", "prestamo", "inversion", "retiro"].includes(c.clase) && c.moneda === p.moneda);
  // nunca la primera de la lista: puede estar en negativo. Solo se sugiere si es la única con saldo a favor
  const conSaldo = candidatas.filter((c) => Number(c.saldo) > 0);
  const contraparte = otra || (conSaldo.length === 1 ? conSaldo[0]!.cuenta : "");
  const titulo = { valor: `Valor de ${p.nombre}`, aportar: `Aportar a ${p.nombre}`, retirar: `Retirar de ${p.nombre}` }[que.tipo];

  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    setEnviando(true);
    setError(null);
    const huella = `web|${crypto.randomUUID()}`;
    try {
      if (que.tipo === "valor") {
        const r = await accion<{ rendimiento: string | null; rendimiento_pct: number | null }>("finanzas.capturar_valor", { area: area.area, cuenta: p.cuenta, valor: monto.trim(), fecha, huella, motivo: "valor anotado desde Inversiones" });
        avisar(r.rendimiento === null ? "Valor anotado" : `Valor anotado. Rendimiento ${importe(r.rendimiento)}${r.rendimiento_pct !== null ? ` (${r.rendimiento_pct} %)` : ""}`);
      } else {
        const de = que.tipo === "aportar" ? contraparte : p.cuenta;
        const a = que.tipo === "aportar" ? p.cuenta : contraparte;
        await dinero("finanzas.registrar_traspaso", { area: area.area, de, a, monto: monto.trim(), fecha, huella, motivo: `${que.tipo === "aportar" ? "aportación" : "retiro"} desde Inversiones` });
        avisar(que.tipo === "aportar" ? "Aportación registrada" : "Retiro registrado");
      }
      alHecho();
    } catch (e) {
      setEnviando(false);
      if (!(e instanceof Cancelada)) setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={titulo}>
      <form className="formulario" onSubmit={enviar} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        {que.tipo !== "valor" && (
          <Selector etiqueta={que.tipo === "aportar" ? "Sale de" : "Llega a"} value={contraparte} onChange={(e) => setOtra(e.target.value)}>
            {!contraparte && <option value="">Elige una cuenta</option>}
            {candidatas.map((c) => (
              <option key={c.cuenta} value={c.cuenta}>
                {c.nombre}
              </option>
            ))}
          </Selector>
        )}
        <Campo etiqueta={que.tipo === "valor" ? `Vale hoy (${p.moneda})` : `Monto (${p.moneda})`} inputMode="decimal" autoComplete="off" placeholder="0.00" value={monto} onChange={(e) => setMonto(e.target.value)} />
        <Campo etiqueta={que.tipo === "valor" ? "Al día" : "Fecha"} type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando || !monto.trim() || (que.tipo !== "valor" && !contraparte)}>
            {enviando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
      {dialogo}
    </Dialogo>
  );
}
