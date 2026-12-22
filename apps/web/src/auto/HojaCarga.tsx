import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from "react";
import { ErrorDeAccion, leer } from "../lib/api.ts";
import { hoyLocal } from "../lib/formato.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { DibujoDeAuto } from "./Dibujo.tsx";
import { MOTIVO, aEntero, aKm, aNumero, escribir, mensajeDe } from "./cambios.ts";
import { type Energia, type FilaDeAuto, type RespuestaDeCarga, dec, dineroCorto, energiasDe, esEnchufable, kilometros, nombreDeEnergia, pinturaDe, tono, usaElectricidad } from "./datos.ts";
import { type Resultado, EleccionDeFinanzas, montoDeConfirmar, notaDelGasto, registrarGasto, useDestinoDeGasto } from "./finanzas.tsx";

const unico = () => crypto.randomUUID();

function Interruptor({ texto, nota, activo, alCambiar, deshabilitado }: { texto: string; nota: string; activo: boolean; alCambiar: (v: boolean) => void; deshabilitado?: boolean }) {
  return (
    <button type="button" className="auto-interruptor" aria-pressed={activo} disabled={deshabilitado} onClick={() => alCambiar(!activo)}>
      <span>
        {texto}
        <small>{nota}</small>
      </span>
      <i aria-hidden="true" />
    </button>
  );
}

/** Un campo con su unidad dentro (L, kWh, km, %): la unidad no es parte de lo que se escribe. */
function ConUnidad({ etiqueta, unidad, ayuda, ...resto }: { etiqueta: string; unidad: string; ayuda?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="campo">
      <span>{etiqueta}</span>
      <span className="auto-con-unidad">
        <input autoComplete="off" inputMode="decimal" {...resto} />
        <em aria-hidden="true">{unidad}</em>
      </span>
      {ayuda && <small>{ayuda}</small>}
    </label>
  );
}

/** El auto de la hoja: su dibujo, cuánto va y, si hay más de uno, cómo cambiarlo. */
function CualAuto({ auto, autos, alElegir }: { auto: FilaDeAuto; autos: FilaDeAuto[]; alElegir: (a: string) => void }) {
  const [eligiendo, setEligiendo] = useState(false);
  return (
    <>
      <div className="auto-cual" style={{ "--pintura": tono(pinturaDe(auto.color).c) } as CSSProperties}>
        <DibujoDeAuto tipo={auto.tipo} color={auto.color} />
        <span>
          <b>{auto.nombre}</b>
          <small>{auto.km_actual !== null ? `Va en ${kilometros(auto.km_actual)} km` : "Aún sin kilómetros anotados"}</small>
        </span>
        {autos.length > 1 && (
          <button type="button" className="boton" aria-expanded={eligiendo} onClick={() => setEligiendo((e) => !e)}>
            Cambiar
          </button>
        )}
      </div>
      {eligiendo && (
        <ul className="auto-elegir" aria-label="Elige el auto">
          {autos.map((a) => (
            <li key={a.auto}>
              <button type="button" className="boton" aria-pressed={a.auto === auto.auto} onClick={() => (alElegir(a.auto), setEligiendo(false))}>
                {a.nombre}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Anotar una carga: lo que se pide cambia con el motor y la energía, y el resultado se ve al escribir. */
export function HojaCarga({ areaId, autos, autoInicial, abierto, onCerrar }: { areaId: string; autos: FilaDeAuto[]; autoInicial?: string | undefined; abierto: boolean; onCerrar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Anotar una carga" clase="auto-hoja" area="auto">
      {autos.length > 0 && <Formulario areaId={areaId} autos={autos} autoInicial={autoInicial ?? autos[0]!.auto} onCerrar={onCerrar} />}
    </Dialogo>
  );
}

function Formulario({ areaId, autos, autoInicial, onCerrar }: { areaId: string; autos: FilaDeAuto[]; autoInicial: string; onCerrar: () => void }) {
  const avisar = useAviso();
  const [autoId, setAutoId] = useState(autoInicial);
  const auto = autos.find((a) => a.auto === autoId) ?? autos[0]!;
  const energias = energiasDe(auto.motor);
  const [energia, setEnergia] = useState<Energia>(energias[0]!);
  const enEnergia: Energia = energias.includes(energia) ? energia : energias[0]!;
  const liquida = enEnergia === "Gasolina" || enEnergia === "Diésel";
  const enCasa = enEnergia === "Carga en casa";
  const [cantidad, setCantidad] = useState("");
  const [costo, setCosto] = useState("");
  const [km, setKm] = useState("");
  const [lleno, setLleno] = useState(true);
  const [falto, setFalto] = useState(false);
  const [bateriaIni, setBateriaIni] = useState("");
  const [bateriaFin, setBateriaFin] = useState("");
  const [kmBateria, setKmBateria] = useState("");
  const [tarifa, setTarifa] = useState(auto.tarifa_luz ?? "");
  const [fecha, setFecha] = useState(hoyLocal());
  const [lugar, setLugar] = useState("");
  const [minutos, setMinutos] = useState("");
  const [nota, setNota] = useState("");
  const huella = useRef(unico());
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // lo que va diciendo el servidor mientras se escribe, sin guardar nada
  const [prueba, setPrueba] = useState<{ ok: RespuestaDeCarga } | { falta: string } | null>(null);
  // tras guardar la carga: lo que falta decidir del gasto en Finanzas
  const [guardada, setGuardada] = useState<{ gasto: NonNullable<RespuestaDeCarga["gasto_sugerido"]>; resultado: Resultado | null } | null>(null);

  const destino = useDestinoDeGasto(auto.moneda);
  const [tocado, setTocado] = useState<boolean | null>(null);
  const porOmision = !enCasa;
  const conFinanzas = destino.hay && (tocado ?? porOmision);

  // la tarifa de luz es del auto: al salir del campo se guarda, y así el costo en casa se calcula con ella también al escribir
  const [tarifaGuardada, setTarifaGuardada] = useState(auto.tarifa_luz ?? "");
  const [tarifaError, setTarifaError] = useState<string | null>(null);
  async function guardarTarifa() {
    const t = tarifa.trim();
    if (!t || t === tarifaGuardada) return;
    try {
      await escribir("auto.definir_auto", { area: areaId, auto: auto.auto, tarifa_luz: t });
      setTarifaGuardada(t);
      setTarifaError(null);
    } catch (x) {
      setTarifaError(mensajeDe(x));
    }
  }

  /** Lo que se manda: solo lo que esta energía pide. */
  const entrada = () => {
    const c = aNumero(cantidad);
    const k = aKm(km);
    const ini = aEntero(bateriaIni);
    const fin = aEntero(bateriaFin);
    const kb = aNumero(kmBateria);
    const min = aEntero(minutos);
    return {
      area: areaId,
      auto: auto.auto,
      energia: enEnergia,
      fecha,
      ...(c !== undefined ? { cantidad: c } : {}),
      ...(costo.trim() ? { costo: costo.trim() } : {}),
      ...(k !== undefined ? { km: k } : {}),
      ...(liquida ? { lleno } : {}),
      falto,
      ...(!liquida && ini !== undefined ? { bateria_ini: ini } : {}),
      ...(!liquida && fin !== undefined ? { bateria_fin: fin } : {}),
      ...(esEnchufable(auto.motor) && !liquida && kb !== undefined ? { km_bateria: kb } : {}),
      ...(lugar.trim() ? { lugar: lugar.trim() } : {}),
      ...(min !== undefined && !liquida ? { minutos: min } : {}),
      ...(nota.trim() ? { nota: nota.trim() } : {}),
    };
  };

  // el resultado al escribir: la misma acción, en «prueba», con una pausa para no preguntar por cada letra
  const pidiendo = useRef(0);
  const clave = JSON.stringify({ ...entrada(), tarifa: tarifaGuardada });
  useEffect(() => {
    const e = entrada();
    if (guardada || (!("cantidad" in e) && !("bateria_fin" in e))) {
      setPrueba(null);
      return;
    }
    const mio = ++pidiendo.current;
    const t = setTimeout(() => {
      void leer<RespuestaDeCarga>("auto.anotar_carga", { ...e, prueba: true, motivo: MOTIVO }, true).then(
        (r) => mio === pidiendo.current && setPrueba({ ok: r }),
        (x: unknown) => mio === pidiendo.current && setPrueba({ falta: x instanceof ErrorDeAccion && x.codigo === "invalido" ? x.message : "" }),
      );
    }, 450);
    return () => clearTimeout(t);
  }, [clave, guardada]);

  const respuesta = prueba && "ok" in prueba ? prueba.ok : null;
  const sugerido = respuesta?.gasto_sugerido ?? null;
  const porLitro = (() => {
    const c = aNumero(cantidad);
    const m = aNumero(costo.replace(/[$,]/g, ""));
    return liquida && c && m ? dineroCorto((m / c).toFixed(2), auto.moneda) : null;
  })();

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setOcupado(true);
    try {
      await guardarTarifa();
      const r = await escribir<RespuestaDeCarga>("auto.anotar_carga", { ...entrada(), huella: huella.current });
      const gasto = r.gasto_sugerido;
      if (!conFinanzas || !gasto) {
        avisar("Carga guardada");
        onCerrar();
        return;
      }
      const resultado = await registrarGasto(destino, gasto);
      if (resultado.estado === "listo") {
        avisar("Carga guardada y gasto anotado en Finanzas");
        onCerrar();
      } else setGuardada({ gasto, resultado });
    } catch (x) {
      setError(mensajeDe(x));
    } finally {
      setOcupado(false);
    }
  }

  async function reintentar(codigo?: string) {
    if (!guardada) return;
    setOcupado(true);
    const resultado = await registrarGasto(destino, guardada.gasto, codigo);
    setOcupado(false);
    if (resultado.estado === "listo") {
      avisar("Gasto anotado en Finanzas");
      onCerrar();
    } else setGuardada({ ...guardada, resultado });
  }

  if (guardada) {
    const r = guardada.resultado;
    return (
      <div className="auto-form" role="region" aria-label="El gasto en Finanzas">
        <p className="auto-guardada">La carga ya quedó guardada en Auto.</p>
        {r?.estado === "confirmar" ? (
          <p role="alert">{`Anotar el gasto mueve ${montoDeConfirmar(r.monto, auto.moneda)} en Finanzas. ¿Lo confirmas?`}</p>
        ) : (
          <p role="alert">{`Finanzas no pudo anotar el gasto: ${r?.estado === "fallo" ? r.mensaje.replace(/[.]+$/, "") : "intenta otra vez"}. Puedes reintentarlo o anotarlo allá a mano.`}</p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            {r?.estado === "confirmar" ? "No anotarlo" : "Cerrar"}
          </button>
          <button type="button" className="boton pri" disabled={ocupado} onClick={() => void reintentar(r?.estado === "confirmar" ? r.codigo : undefined)}>
            {r?.estado === "confirmar" ? "Confirmar" : "Reintentar"}
          </button>
        </div>
      </div>
    );
  }

  const falta = prueba && "falta" in prueba ? prueba.falta : "";
  const sinDatos = liquida ? !aNumero(cantidad) : !aNumero(cantidad) && !(aEntero(bateriaIni) !== undefined && aEntero(bateriaFin) !== undefined);

  const bloqueResultado = (
      <div className="auto-resultado" role="status" aria-live="polite" aria-atomic="true">
      {respuesta ? <Resultado r={respuesta} liquida={liquida} auto={auto} energia={enEnergia} /> : <p className="auto-chica">{falta ? falta : sinDatos ? (liquida ? "Escribe cuántos litros y cuánto pagaste para ver cuánto rindió." : "Escribe los kWh, o la batería al empezar y al terminar, para ver el resultado.") : "Calculando…"}</p>}
      {respuesta?.avisos.map((a) => (
        <p key={a} className="auto-chica">{`Ojo: ${a}.`}</p>
      ))}
    </div>
  );

  return (
    <form className="auto-form" onSubmit={(e) => void guardar(e)}>
      <CualAuto auto={auto} autos={autos} alElegir={(a) => (setAutoId(a), setTarifa(autos.find((x) => x.auto === a)?.tarifa_luz ?? ""), setTarifaGuardada(autos.find((x) => x.auto === a)?.tarifa_luz ?? ""), setPrueba(null))} />
      {energias.length > 1 && (
        <div className="segmentos ancho" role="group" aria-label="Qué cargaste">
          {energias.map((e) => (
            <button key={e} type="button" aria-pressed={e === enEnergia} onClick={() => (setEnergia(e), setPrueba(null), setTocado(null))}>
              {nombreDeEnergia(e)}
            </button>
          ))}
        </div>
      )}

      {liquida ? (
        <>
          <div className="auto-dos-campos">
            <ConUnidad etiqueta="Litros" unidad="L" value={cantidad} onChange={(e) => setCantidad(e.target.value)} placeholder="25" />
            <ConUnidad etiqueta="Pagaste" unidad={auto.moneda} value={costo} onChange={(e) => setCosto(e.target.value)} placeholder="600" {...(porLitro ? { ayuda: `${porLitro} por litro` } : {})} />
          </div>
          <ConUnidad etiqueta="Kilómetros del tablero" unidad="km" value={km} onChange={(e) => setKm(e.target.value)} placeholder={auto.km_actual !== null ? kilometros(auto.km_actual) : "31,650"} ayuda={auto.ultima_carga ? `La última vez anotaste ${kilometros(auto.ultima_carga.km)}, con ${auto.ultima_carga.energia.toLowerCase()}` : "Es lo que marca el tablero"} />
          <Interruptor texto="Llené el tanque" nota="Con tanque lleno el rendimiento sale exacto" activo={lleno} alCambiar={setLleno} />
          {bloqueResultado}
        </>
      ) : (
        <>
          <div className="auto-dos-campos">
            <ConUnidad etiqueta="Energía" unidad="kWh" value={cantidad} onChange={(e) => setCantidad(e.target.value)} placeholder="10" />
            {enCasa ? (
              <ConUnidad etiqueta="Tu tarifa" unidad={`${auto.moneda}/kWh`} value={tarifa} onChange={(e) => setTarifa(e.target.value)} onBlur={() => void guardarTarifa()} placeholder="3.00" ayuda={tarifaError ?? "La de tu último recibo; se guarda como la tarifa de este auto"} />
            ) : (
              <ConUnidad etiqueta="Pagaste" unidad={auto.moneda} value={costo} onChange={(e) => setCosto(e.target.value)} placeholder="180" />
            )}
          </div>
          <div className="auto-dos-campos">
            <ConUnidad etiqueta="Batería al empezar" unidad="%" inputMode="numeric" value={bateriaIni} onChange={(e) => setBateriaIni(e.target.value)} placeholder="15" />
            <ConUnidad etiqueta="Al terminar" unidad="%" inputMode="numeric" value={bateriaFin} onChange={(e) => setBateriaFin(e.target.value)} placeholder="95" />
          </div>
          <p className="auto-chica">{auto.bateria_kwh ? "¿No sabes los kWh? Pon solo la batería y Nodo los calcula." : "Para calcular los kWh con la batería, anota la capacidad de la batería en los datos del auto."}</p>
          <ConUnidad etiqueta="Kilómetros del tablero (opcional)" unidad="km" value={km} onChange={(e) => setKm(e.target.value)} placeholder={auto.km_actual !== null ? kilometros(auto.km_actual) : "32,000"} />
          {bloqueResultado}
          {esEnchufable(auto.motor) && <ConUnidad etiqueta="Km con batería desde la carga anterior (opcional)" unidad="km" value={kmBateria} onChange={(e) => setKmBateria(e.target.value)} placeholder="60" />}
        </>
      )}
      <Interruptor texto="Me faltó anotar una carga antes" nota="Así el rendimiento no cuenta los kilómetros de la que falta" activo={falto} alCambiar={setFalto} />

      <details className="auto-mas">
        <summary>Más datos</summary>
        <div className="auto-mas-campos">
          <Campo etiqueta="Fecha" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
          <Campo etiqueta="Lugar" value={lugar} onChange={(e) => setLugar(e.target.value)} maxLength={200} />
          {!liquida && <Campo etiqueta="Minutos" inputMode="numeric" value={minutos} onChange={(e) => setMinutos(e.target.value)} />}
          <Campo etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={2000} />
        </div>
      </details>

      {destino.hay && (
        <div className="auto-finanzas">
          <Interruptor texto="Anotar el gasto en Finanzas" nota={conFinanzas ? notaDelGasto(destino, sugerido) : enCasa ? "No: ya viene en tu recibo de luz" : "No se anota en Finanzas"} activo={conFinanzas} alCambiar={setTocado} />
          {conFinanzas && <EleccionDeFinanzas d={destino} moneda={auto.moneda} />}
        </div>
      )}

      {error && (
        <p role="alert" className="auto-error">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado || sinDatos || (conFinanzas && !destino.cuenta)}>
          {ocupado ? "Guardando…" : "Guardar carga"}
        </button>
      </div>
    </form>
  );
}

/** Lo que dijo el servidor de esta carga; lo estimado lo dice y lo que no se pudo calcular dice por qué. */
function Resultado({ r, liquida, auto, energia }: { r: RespuestaDeCarga; liquida: boolean; auto: FilaDeAuto; energia: string }) {
  const costo = r.costo !== null ? dineroCorto(r.costo, r.moneda) : null;
  if (liquida) {
    return (
      <>
        <dl className="auto-resultado-cifras">
          <div>
            <dt>Rindió</dt>
            <dd>{r.rinde?.km_por_l != null ? <>{dec(r.rinde.km_por_l)} <small>km/L</small></> : "—"}</dd>
          </div>
          <div>
            <dt>Te costó</dt>
            <dd>{r.rinde?.por_km ? <>{dineroCorto(r.rinde.por_km, r.moneda)} <small>por km</small></> : costo ? <>{costo}</> : "—"}</dd>
          </div>
        </dl>
        <p className="auto-chica">{r.rinde ? `Son ${kilometros(r.rinde.km)} km con ${energia.toLowerCase()} desde la carga anterior.` : (r.porque ?? "")}</p>
      </>
    );
  }
  return (
    <>
      <dl className="auto-resultado-cifras">
        <div>
          <dt>Te costó{r.costo_estimado ? " (estimado)" : ""}</dt>
          <dd>{costo ?? "—"}</dd>
        </div>
        <div>
          <dt>{r.rinde?.kwh_100km != null ? "Rindió" : "Alcanza para (estimado)"}</dt>
          <dd>{r.rinde?.kwh_100km != null ? <>{dec(r.rinde.kwh_100km)} <small>kWh/100 km</small></> : r.alcance ? <>{kilometros(r.alcance.km)} <small>km</small></> : "—"}</dd>
        </div>
      </dl>
      <p className="auto-chica">
        {r.alcance && !r.rinde
          ? `A tu ritmo de ${dec(auto.consumo_ref ?? 0)} kWh cada 100 km${r.alcance.por_km ? `: ${dineroCorto(r.alcance.por_km, r.moneda)} por km` : ""}.`
          : (r.porque ?? "")}
        {r.kwh_estimados ? " Los kWh salen de la batería: son un estimado." : ""}
        {usaElectricidad(auto.motor) && !r.alcance && !r.rinde && !auto.consumo_ref && esEnchufable(auto.motor) ? " Con el gasto de referencia del auto se estima cuánto alcanza." : ""}
      </p>
    </>
  );
}
