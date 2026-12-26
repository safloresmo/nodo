import { type CSSProperties, type ReactNode, useState } from "react";
import { CamposPropiosDelRegistro } from "../registros/CamposPropios.tsx";
import { Link, useLocation } from "wouter";
import { fechaCorta, mesDe } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Atras } from "../ui/Atras.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { Emblema, Escena, Gota, Motor, PlacaDeAuto, Rayo, useFotoDeAuto } from "./Dibujo.tsx";
import { HojaAspecto } from "./HojaAspecto.tsx";
import { HojaCarga } from "./HojaCarga.tsx";
import { HojaDeAuto, HojaDeGasto, HojaDeServicio, HojaDeTramite, HojaRenovar, HojaServicioHecho } from "./Hojas.tsx";
import { useFicha } from "./cambios.ts";
import {
  type Ficha,
  type FichaDeCarga,
  type FichaDeServicio,
  type FichaDeTramite,
  type FilaDeAuto,
  type Rinde,
  colorDeConcepto,
  dec,
  decimales,
  dentroDe,
  diaYMes,
  dineroCorto,
  kilometros,
  mayuscula,
  nombreDelMes,
  subtitulo,
  usaCombustible,
  usaElectricidad,
} from "./datos.ts";

type Abierta =
  | { k: "carga" }
  | { k: "aspecto" }
  | { k: "editar" }
  | { k: "gasto" }
  | { k: "servicio"; servicio?: FichaDeServicio }
  | { k: "hecho"; servicio: FichaDeServicio }
  | { k: "tramite"; tramite?: FichaDeTramite }
  | { k: "renovar"; tramite: FichaDeTramite };

const dinero = (t: string | null | undefined, moneda: string) => (t == null ? "—" : dineroCorto(t, moneda));

/** Lo que cuesta este auto: cada kilómetro, lo del mes y en qué se fue. */
function LoQueCuesta({ a }: { a: FilaDeAuto }) {
  const m = a.mes;
  const total = Number(m.costo);
  return (
    <section className="hoja" aria-labelledby="auto-cuesta">
      <h2 id="auto-cuesta">
        Lo que cuesta <span>{nombreDelMes(m.mes)}</span>
      </h2>
      <p className="auto-cifra">{m.por_km !== null ? <><Mascara texto={dineroCorto(m.por_km, a.moneda)} /> <small>por km</small></> : "—"}</p>
      <p className="auto-chica">
        {m.por_km === null && m.km_porque ? `${mayuscula(m.km_porque)}. ` : ""}
        <Mascara texto={dineroCorto(m.costo, a.moneda)} /> este mes{m.km !== null ? `, en ${kilometros(m.km)} km` : ""}
        {m.km_parcial && m.km_hasta ? ` (hasta el ${diaYMes(m.km_hasta)})` : ""}
        {m.estimado ? ". Incluye costos estimados con tu tarifa de luz" : ""}
        {m.sin_costo > 0 ? `. ${m.sin_costo === 1 ? "Una carga no tiene costo" : `${m.sin_costo} cargas no tienen costo`}` : ""}
      </p>
      {m.por_concepto.length > 0 && total > 0 && (
        <>
          <div className="auto-barra-partes" aria-hidden="true">
            {m.por_concepto.map((c, i) => (
              <i key={c.concepto} style={{ flexGrow: Number(c.total), background: colorDeConcepto(c.concepto, i) }} />
            ))}
          </div>
          <ul className="auto-leyenda">
            {m.por_concepto.map((c, i) => (
              <li key={c.concepto}>
                <i style={{ background: colorDeConcepto(c.concepto, i) }} aria-hidden="true" />
                <span>{c.concepto}</span>
                <b>
                  <Mascara texto={dineroCorto(c.total, a.moneda)} />
                </b>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** Una columna de «Cuánto rinde»: lo que da el servidor, o su porqué. */
function Columna({ glifo, titulo, valor, unidad, linea }: { glifo: ReactNode; titulo: string; valor: string | null; unidad: string; linea: string | null }) {
  return (
    <div>
      <h3>
        {glifo}
        {titulo}
      </h3>
      <p className="auto-cifra">{valor !== null ? <>{valor} <small>{unidad}</small></> : "—"}</p>
      {linea && <p className="auto-chica">{linea}</p>}
    </div>
  );
}

function CuantoRinde({ a }: { a: FilaDeAuto }) {
  const enMes = Boolean(a.rinde_mes.gasolina || a.rinde_mes.bateria);
  const r: Rinde = enMes ? a.rinde_mes : a.rinde_total;
  const enchufable = a.motor === "Híbrido enchufable";
  const gas = usaCombustible(a.motor);
  const bat = usaElectricidad(a.motor);
  const nada = !r.gasolina && !r.bateria;
  const reparto = enchufable && r.reparto && r.gasolina && r.bateria ? r.reparto : null;
  const totalKm = reparto ? reparto.km_gasolina + reparto.km_bateria : 0;
  return (
    <section className="hoja" aria-labelledby="auto-rinde">
      <h2 id="auto-rinde">
        Cuánto rinde <span>{enMes ? nombreDelMes(a.mes.mes) : "en total"}</span>
      </h2>
      <div className={`auto-par-rinde${gas && bat ? "" : " uno"}`}>
        {gas && <Columna glifo={<Gota />} titulo={a.motor === "Diésel" ? "Con diésel" : "Con gasolina"} valor={r.gasolina ? dec(r.gasolina.km_por_l) : null} unidad="km/L" linea={r.gasolina ? (r.gasolina.por_km ? `${dineroCorto(r.gasolina.por_km, a.moneda)} por km` : null) : null} />}
        {bat && <Columna glifo={<Rayo />} titulo="Con batería" valor={r.bateria ? dec(r.bateria.kwh_100km) : null} unidad={"kWh/100\u00a0km"} linea={r.bateria ? `${r.bateria.por_km ? `${dineroCorto(r.bateria.por_km, a.moneda)} por km` : "Sin costo por km"}${r.bateria.estimado ? " (estimado)" : ""}` : null} />}
      </div>
      {nada && <p className="auto-chica">{r.porque ?? "Todavía no hay con qué calcularlo."}</p>}
      {reparto && (
        <div className="auto-reparto" role="img" aria-label={`${kilometros(reparto.km_gasolina)} km con gasolina y ${kilometros(reparto.km_bateria)} km con batería${reparto.estimado ? ", estimados" : ""}`} style={{ gridTemplateColumns: `minmax(0, ${reparto.km_gasolina / totalKm}fr) minmax(0, ${reparto.km_bateria / totalKm}fr)` }}>
          <span>{`${kilometros(reparto.km_gasolina)} km`}</span>
          <span>{`${kilometros(reparto.km_bateria)} km con batería${reparto.estimado ? " (estimado)" : ""}`}</span>
        </div>
      )}
      {r.ignorados.length > 0 && (
        <details className="auto-ignorados">
          <summary>{`${r.ignorados.length} ${r.ignorados.length === 1 ? "intervalo no cuenta" : "intervalos no cuentan"}`}</summary>
          <ul>
            {r.ignorados.map((i) => (
              <li key={i.fecha + i.porque}>{`${fechaCorta(i.fecha)}: ${i.porque}`}</li>
            ))}
          </ul>
        </details>
      )}
      {enchufable && (
        <div className="auto-junto">
          <p>{a.mes.energia_por_km !== null ? "Juntos, solo de energía: lo que gastas en gasolina y en electricidad entre todos los kilómetros del mes." : `Juntos, solo de energía: ${a.mes.km_porque ?? "faltan kilómetros del mes para calcularlo"}.`}</p>
          {a.mes.energia_por_km !== null && (
            <strong>
              <Mascara texto={dineroCorto(a.mes.energia_por_km, a.moneda)} /> <small>por km</small>
            </strong>
          )}
        </div>
      )}
    </section>
  );
}

function detalleDeCarga(c: FichaDeCarga): string {
  const liquida = c.energia === "Gasolina" || c.energia === "Diésel";
  const partes: string[] = [];
  if (liquida) {
    partes.push(c.lleno ? "Tanque lleno" : "Carga parcial");
    if (c.rinde?.km_por_l != null) partes.push(`rindió ${dec(c.rinde.km_por_l)} km/L`);
  } else {
    if (c.lugar) partes.push(c.lugar);
    if (c.bateria_ini !== null && c.bateria_fin !== null) partes.push(`de ${c.bateria_ini} a ${c.bateria_fin} % de batería`);
    if (c.minutos) partes.push(`${c.minutos} minutos`);
    if (c.rinde?.kwh_100km != null) partes.push(`rindió ${dec(c.rinde.kwh_100km)} kWh/100 km`);
  }
  if (c.falto) partes.push("faltó una carga antes");
  const t = partes.join(", ");
  return t.charAt(0).toLocaleUpperCase("es-MX") + t.slice(1);
}

function UltimasCargas({ f, hoy, escribe, alAnotar }: { f: Ficha; hoy: string; escribe: boolean; alAnotar: () => void }) {
  const [todas, setTodas] = useState(false);
  const lista = todas ? f.cargas : f.cargas.slice(0, 4);
  return (
    <section className="hoja" aria-labelledby="auto-cargas">
      <h2 id="auto-cargas">
        Últimas cargas
        {f.cargas.length > 4 && (
          <button type="button" className="boton" aria-expanded={todas} onClick={() => setTodas((t) => !t)}>
            {todas ? "Ver menos" : "Ver todas"}
          </button>
        )}
      </h2>
      {f.cargas.length === 0 ? (
        <div className="auto-vacio-hoja">
          <p className="gris">Aún no hay cargas. Anota la primera y verás cuánto rinde.</p>
          {escribe && (
            <button type="button" className="boton pri" onClick={alAnotar}>
              Anotar una carga
            </button>
          )}
        </div>
      ) : (
        <ul className="auto-renglones auto-cargas">
          {lista.map((c) => {
            const liquida = c.energia === "Gasolina" || c.energia === "Diésel";
            return (
              <li key={c.carga}>
                <span className="fecha">{fechaCorta(c.fecha, hoy)}</span>
                <span className="crece">
                  <b>
                    {liquida ? <Gota /> : <Rayo />}
                    {c.energia === "Carga en casa" ? "En casa" : c.energia}
                  </b>
                  <small>{detalleDeCarga(c)}</small>
                </span>
                <span className="cuanto">{c.cantidad !== null ? `${decimales(c.cantidad)} ${liquida ? "L" : "kWh"}${c.kwh_estimados ? " (est.)" : ""}` : ""}</span>
                <span className="cuanto">{c.km !== null ? `${kilometros(c.km)} km` : ""}</span>
                <span className="der total">
                  <b>
                    <Mascara texto={dinero(c.costo, f.auto.moneda)} />
                  </b>
                  {c.costo_estimado && <small>estimado</small>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Qué tanto del camino a un servicio ya se anduvo, entre la última vez y cuando toca. */
function avance(s: FichaDeServicio, a: FilaDeAuto, hoy: string): number | null {
  const sig = s.siguiente;
  if (!sig) return null;
  const f = (x: number) => Math.min(1, Math.max(0, x));
  if (sig.por === "km" && sig.en_km !== null && s.ultimo_km !== null && a.km_actual !== null && sig.en_km > s.ultimo_km) return f((a.km_actual - s.ultimo_km) / (sig.en_km - s.ultimo_km));
  if (sig.fecha && s.ultimo_fecha) {
    const dia = (x: string) => Date.parse(`${x}T00:00:00Z`);
    const total = dia(sig.fecha) - dia(s.ultimo_fecha);
    return total > 0 ? f((dia(hoy) - dia(s.ultimo_fecha)) / total) : null;
  }
  return null;
}

function ProximosServicios({ f, escribe, abrir }: { f: Ficha; escribe: boolean; abrir: (a: Abierta) => void }) {
  const vivos = f.servicios.filter((s) => s.activo);
  const apagados = f.servicios.filter((s) => !s.activo);
  const orden = [...vivos].sort((x, y) => (x.siguiente?.dias ?? 1e9) - (y.siguiente?.dias ?? 1e9) || (x.siguiente?.faltan_km ?? 1e9) - (y.siguiente?.faltan_km ?? 1e9));
  return (
    <section className="hoja" aria-labelledby="auto-servicios">
      <h2 id="auto-servicios">
        Próximos servicios
        {escribe && (
          <button type="button" className="boton" onClick={() => abrir({ k: "servicio" })}>
            Añadir
          </button>
        )}
      </h2>
      {orden.length === 0 ? <p className="gris">Anota un servicio (cambio de aceite, llantas, frenos) y di cada cuánto toca: aquí verás cuándo.</p> : null}
      <ul className="auto-renglones auto-servicios">
        {orden.map((s) => {
          const sig = s.siguiente;
          const p = avance(s, f.auto, f.hoy);
          const cuando = sig ? (sig.por === "km" && sig.faltan_km !== null ? (sig.faltan_km <= 0 ? "ya toca" : `faltan ${kilometros(sig.faltan_km)} km`) : sig.dias !== null ? dentroDe(sig.dias) : "") : "";
          const fecha = sig?.fecha ? `${sig.estimada ? "hacia el " : ""}${diaYMes(sig.fecha)}${sig.estimada ? " (estimado)" : ""}` : "";
          const donde = sig?.por === "km" && sig.en_km !== null ? `A los ${kilometros(sig.en_km)} km${fecha ? `, ${fecha}` : ""}` : fecha;
          return (
            <li key={s.servicio} className="servicio">
              <span className="crece">
                <b>{s.que}</b>
                <small>{sig ? donde : (s.porque ?? "")}</small>
              </span>
              <span className={`der${sig?.vencido ? " vencido" : ""}`}>{sig ? cuando : "—"}</span>
              {p !== null && (
                <span className="auto-barra fina" aria-hidden="true">
                  <i style={{ width: `${Math.round(p * 100)}%` }} />
                </span>
              )}
              {escribe && (
                <span className="auto-acciones-fila">
                  <button type="button" className="boton" aria-label={`Ya hice: ${s.que}`} onClick={() => abrir({ k: "hecho", servicio: s })}>
                    Ya lo hice
                  </button>
                  <button type="button" className="boton" aria-label={`Editar: ${s.que}`} onClick={() => abrir({ k: "servicio", servicio: s })}>
                    Editar
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {apagados.length > 0 && escribe && (
        <details className="auto-apagados">
          <summary>{`Sin avisos (${apagados.length})`}</summary>
          <ul>
            {apagados.map((s) => (
              <li key={s.servicio}>
                {s.que}{" "}
                <button type="button" className="boton" onClick={() => abrir({ k: "servicio", servicio: s })}>
                  Editar
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Tramite({ t, a, escribe, abrir }: { t: FichaDeTramite; a: FilaDeAuto; escribe: boolean; abrir: (x: Abierta) => void }) {
  const nombre = t.nombre ?? t.tipo;
  const anio = (f: string) => f.slice(0, 4);
  const hoyAnio = new Date().getFullYear().toString();
  const largo = (f: string) => `${diaYMes(f)}${anio(f) !== hoyAnio ? ` de ${anio(f)}` : ""}`;
  const pendiente = t.estado === "Pendiente";
  const estado = pendiente ? (t.dias === null ? "Sin fecha" : t.dias < 0 ? `Venció ${dentroDe(t.dias)}` : `Vence ${dentroDe(t.dias)}`) : t.estado === "Pagado" ? (t.cumplido_el ? `${anio(t.cumplido_el)} pagado` : "Pagado") : "No le toca";
  const grande = pendiente ? (t.vence ? largo(t.vence) : "Sin fecha anotada") : t.estado === "Pagado" ? (t.cumplido_el ? `Pagado el ${largo(t.cumplido_el)}` : "Pagado") : t.vence ? `No le toca hasta el ${largo(t.vence)}` : "No le toca";
  return (
    <article className="hoja auto-papel">
      <h3>
        {nombre}
        <span className={`estado-papel${t.estado !== "Pendiente" ? " bien" : (t.dias ?? 99) <= 30 ? " pronto" : ""}`}>{estado}</span>
      </h3>
      <p className="auto-cifra chica-cifra">{grande}</p>
      {t.quien && <p className="auto-chica">{t.quien}</p>}
      {t.costo && <p className="auto-chica">{`Cuesta ${dineroCorto(t.costo, a.moneda)}`}</p>}
      {t.anterior && pendiente && <p className="auto-chica">{`En ${anio(t.anterior.cumplido_el)} pagaste ${dinero(t.anterior.costo, a.moneda)}`}</p>}
      {t.nota && <p className="auto-chica">{t.nota}</p>}
      {escribe && t.estado !== "Pagado" && (
        <div className="auto-botones">
          {pendiente && (
            <button type="button" className="boton" onClick={() => abrir({ k: "renovar", tramite: t })}>
              Ya lo renové
            </button>
          )}
          <button type="button" className="boton" onClick={() => abrir({ k: "tramite", tramite: t })}>
            Editar
          </button>
        </div>
      )}
    </article>
  );
}

function Gastos({ f, escribe, abrir }: { f: Ficha; escribe: boolean; abrir: (a: Abierta) => void }) {
  const [todos, setTodos] = useState(false);
  const lista = todos ? f.gastos : f.gastos.slice(0, 6);
  return (
    <section className="hoja" aria-labelledby="auto-gastos">
      <h2 id="auto-gastos">
        Otros gastos
        <span className="auto-enlaces">
          {f.gastos.length > 6 && (
            <button type="button" className="boton" aria-expanded={todos} onClick={() => setTodos((t) => !t)}>
              {todos ? "Ver menos" : "Ver todos"}
            </button>
          )}
          {escribe && (
            <button type="button" className="boton" onClick={() => abrir({ k: "gasto" })}>
              Anotar un gasto
            </button>
          )}
        </span>
      </h2>
      {lista.length === 0 ? (
        <p className="gris">Lavado, casetas, estacionamiento, reparaciones: lo que no es una carga se anota aquí.</p>
      ) : (
        <ul className="auto-renglones auto-cargas">
          {lista.map((g) => (
            <li key={g.gasto}>
              <span className="fecha">{fechaCorta(g.fecha, f.hoy)}</span>
              <span className="crece">
                <b>{g.que}</b>
                {g.nota && g.nota.toLowerCase() !== g.que.toLowerCase() && <small>{g.nota}</small>}
              </span>
              <span className="der total">
                <b>
                  <Mascara texto={dinero(g.costo, f.auto.moneda)} />
                </b>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Contenido({ areaId, f, escribe }: { areaId: string; f: Ficha; escribe: boolean }) {
  const [, irA] = useLocation();
  const [abierta, setAbierta] = useState<Abierta | null>(null);
  const a = f.auto;
  const cerrar = () => setAbierta(null);
  const foto = useFotoDeAuto(a.auto, a.con_foto);
  const tramites = f.tramites;
  const anchos = tramites.length === 4 ? [6, 6, 6, 6] : tramites.length === 5 ? [4, 4, 4, 6, 6] : tramites.map(() => (tramites.length === 1 ? 12 : tramites.length === 2 ? 6 : 4));
  return (
    <>
      <section className={`hoja auto-hero${foto ? " con-foto" : ""}`}>
        <Escena auto={a} titulo={`Dibujo de ${a.nombre}`}>
          <Emblema auto={a} />
          <Motor motor={a.motor} />
        </Escena>
        <div className="auto-hero-datos">
          <div className="auto-nombre">
            <div>
              <h1 className="auto-titulo">{a.nombre}</h1>
              <p>{subtitulo(a)}</p>
            </div>
            {a.placa && <PlacaDeAuto placa={a.placa} />}
          </div>
          <dl className="auto-hechos">
            <div>
              <dt>Tipo</dt>
              <dd>{a.tipo ?? "Sin decir"}</dd>
            </div>
            <div>
              <dt>Motor</dt>
              <dd>{a.motor}</dd>
            </div>
            <div>
              <dt>Kilómetros</dt>
              <dd>{a.km_actual !== null ? kilometros(a.km_actual) : "Aún sin anotar"}</dd>
            </div>
            <div>
              <dt>Contigo desde</dt>
              <dd>{a.desde ? mayuscula(mesDe(a.desde)) : "Sin decir"}</dd>
            </div>
          </dl>
          {escribe && (
            <div className="auto-botones">
              <button type="button" className="boton pri" onClick={() => setAbierta({ k: "carga" })}>
                Anotar una carga
              </button>
              <button type="button" className="boton" onClick={() => setAbierta({ k: "aspecto" })}>
                Aspecto y placa
              </button>
              <button type="button" className="boton" onClick={() => setAbierta({ k: "editar" })}>
                Editar auto
              </button>
            </div>
          )}
        </div>
      </section>

      <div className="auto-doce">
        <div className="auto-p5">
          <LoQueCuesta a={a} />
        </div>
        <div className="auto-p7">
          <CuantoRinde a={a} />
        </div>
        <div className="auto-p7">
          <UltimasCargas f={f} hoy={f.hoy} escribe={escribe} alAnotar={() => setAbierta({ k: "carga" })} />
        </div>
        <div className="auto-p5">
          <ProximosServicios f={f} escribe={escribe} abrir={setAbierta} />
        </div>
      </div>

      <section aria-labelledby="auto-tramites" className="auto-tramites-seccion">
        <h2 id="auto-tramites" className="auto-titulo-seccion">
          Trámites
          {escribe && (
            <button type="button" className="boton" onClick={() => setAbierta({ k: "tramite" })}>
              Añadir
            </button>
          )}
        </h2>
        {tramites.length === 0 ? (
          <div className="hoja">
            <p className="gris">Anota tu seguro, tu verificación, tu tenencia o tu licencia con su fecha y aquí verás cuándo vencen. Las fechas las pones tú.</p>
          </div>
        ) : (
          <div className="auto-doce">
            {tramites.map((t, i) => (
              <div key={t.tramite} style={{ "--n": anchos[i] } as CSSProperties} className="auto-pieza">
                <Tramite t={t} a={a} escribe={escribe} abrir={setAbierta} />
              </div>
            ))}
          </div>
        )}
      </section>

      <Gastos f={f} escribe={escribe} abrir={setAbierta} />

      <HojaCarga areaId={areaId} autos={[a]} abierto={abierta?.k === "carga"} onCerrar={cerrar} />
      <HojaAspecto areaId={areaId} auto={a} abierto={abierta?.k === "aspecto"} onCerrar={cerrar} />
      <HojaDeAuto areaId={areaId} auto={a} abierto={abierta?.k === "editar"} onCerrar={cerrar} alArchivar={() => irA(`/a/${areaId}`)} />
      <HojaDeGasto areaId={areaId} auto={a} abierto={abierta?.k === "gasto"} onCerrar={cerrar} />
      <HojaDeServicio areaId={areaId} auto={a} servicio={abierta?.k === "servicio" ? abierta.servicio : undefined} abierto={abierta?.k === "servicio"} onCerrar={cerrar} />
      {abierta?.k === "hecho" && <HojaServicioHecho areaId={areaId} auto={a} servicio={abierta.servicio} abierto onCerrar={cerrar} />}
      <HojaDeTramite areaId={areaId} auto={a} tramite={abierta?.k === "tramite" ? abierta.tramite : undefined} abierto={abierta?.k === "tramite"} onCerrar={cerrar} />
      {abierta?.k === "renovar" && <HojaRenovar areaId={areaId} auto={a} tramite={abierta.tramite} abierto onCerrar={cerrar} />}
    </>
  );
}

/** `/a/<área>/auto/<auto>`: todo de un auto. */
export function PaginaDeAuto({ areaId, autoId }: { areaId: string; autoId: string }) {
  const area = useAreas().areas.find((a) => a.area === areaId);
  const { escribe } = useNivel(areaId);
  const ficha = useFicha(areaId, autoId, 200);
  const volver = <Atras a={`/a/${areaId}`} nombre={area?.nombre ?? "Auto"} />;
  const noHay = !area || area.modulo !== "auto" || (ficha.error && ["no_existe", "invalido", "sin_acceso", "prohibido"].includes(ficha.error.codigo));
  return (
    <div className="pagina auto-pagina estilo-losa" data-area="auto">
      {volver}
      {noHay ? (
        <div className="estado">
          <p className="estado-titulo">Este auto no existe o no tienes acceso a él.</p>
          <Link href="/" className="boton enlace-boton">
            Ir al inicio
          </Link>
        </div>
      ) : ficha.error ? (
        <ErrorCarga que="el auto" error={ficha.error} reintentar={ficha.recargar} />
      ) : !ficha.datos ? (
        <Cargando que="el auto" />
      ) : (
        <>
          <Contenido key={ficha.datos.auto.auto} areaId={areaId} f={ficha.datos} escribe={escribe} />
          <CamposPropiosDelRegistro areaId={areaId} clave="autos" registro={autoId} />
        </>
      )}
    </div>
  );
}
