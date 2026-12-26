import { useState } from "react";
import { CamposPropiosDelRegistro } from "../registros/CamposPropios.tsx";
import { Link } from "wouter";
import { pesosToCents } from "@nodo/core";
import { fechaLarga } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { HojaDelGasto } from "../dinero/HojaDelGasto.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { Cartera, Maleta } from "./Dibujos.tsx";
import { HojaDeCosa, HojaDeGasto, HojaDeParada, HojaDeViaje } from "./Hojas.tsx";
import { escribir, huboCambioDeViajes, mensajeDe, useFicha } from "./cambios.ts";
import { type Cosa, type Ficha, type Parada, cuando, dineroCorto, mayuscula, rangoDeFechas } from "./datos.ts";
import { AlrededorDelDestino } from "./Alrededor.tsx";
import { LosaDeArea } from "../ui/objetos/LosaDeArea.tsx";
import "./viajes.css";

type Abierta = { k: "viaje" } | { k: "parada"; parada?: Parada } | { k: "cosa" } | { k: "gasto"; id?: string };

const centavosDe = (t: string) => pesosToCents(t) ?? 0;
const dinero = (t: string, moneda: string) => <Mascara texto={dineroCorto(t, moneda)} />;

/** El camino día por día: un punto por día con sus paradas; los días que ya pasaron van llenos y hoy se marca. */
function Camino({ f, escribe, abrir }: { f: Ficha; escribe: boolean; abrir: (a: Abierta) => void }) {
  const dias = [...new Set(f.paradas.map((p) => p.dia))].sort();
  const n = (dia: string) => (f.viaje.salida ? Math.round((Date.parse(`${dia}T00:00:00Z`) - Date.parse(`${f.viaje.salida}T00:00:00Z`)) / 86_400_000) + 1 : null);
  return (
    <section className="hoja vj-camino-hoja" aria-labelledby="vj-camino-titulo">
      <div className="vj-encabezado-hoja">
        <h2 id="vj-camino-titulo">Día por día</h2>
        {escribe && dias.length > 0 && (
          <button type="button" className="boton" onClick={() => abrir({ k: "parada" })}>
            Añadir parada
          </button>
        )}
      </div>
      {dias.length === 0 ? (
        <div className="vj-sin-paradas">
          <p className="gris">Todavía no hay nada en el itinerario. Anota el vuelo, el hospedaje o lo que quieras hacer, y aquí verás el camino día por día.</p>
          {escribe && (
            <button type="button" className="boton pri" onClick={() => abrir({ k: "parada" })}>
              Añadir la primera parada
            </button>
          )}
        </div>
      ) : (
        <ol className="vj-camino">
          {dias.map((dia) => (
            <li key={dia} className={`vj-dia${dia < f.hoy ? " ya" : dia === f.hoy ? " hoy" : ""}`}>
              <i aria-hidden="true" />
              <h3>
                {mayuscula(fechaLarga(dia))}
                {n(dia) !== null && n(dia)! > 0 && <small>{`Día ${n(dia)}`}</small>}
                {dia === f.hoy && <small>Hoy</small>}
              </h3>
              <ul className="vj-paradas">
                {f.paradas
                  .filter((p) => p.dia === dia)
                  .map((p) => (
                    <li key={p.id} className="vj-parada">
                      <span className="hora">{p.hora ?? ""}</span>
                      {escribe ? (
                        <button type="button" className="que" onClick={() => abrir({ k: "parada", parada: p })}>
                          <Contenido p={p} />
                        </button>
                      ) : (
                        <span className="que">
                          <Contenido p={p} />
                        </span>
                      )}
                      <span className="vj-etiqueta">{mayuscula(p.tipo)}</span>
                    </li>
                  ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Contenido({ p }: { p: Parada }) {
  return (
    <>
      <b>{p.que}</b>
      {(p.lugar || p.clave) && <small>{[p.lugar, p.clave ? `Reserva ${p.clave}` : null].filter(Boolean).join(" · ")}</small>}
    </>
  );
}

/** La maleta que se llena: un cuadro por cosa, y la lista para marcar lo que ya está adentro. */
function LaMaleta({ f, escribe, abrir, areaId }: { f: Ficha; escribe: boolean; abrir: (a: Abierta) => void; areaId: string }) {
  const avisar = useAviso();
  const [pendiente, setPendiente] = useState<string | null>(null);
  const m = f.viaje.maleta;
  const grupos = [...new Set(f.equipaje.map((c) => c.categoria))];
  async function marcar(c: Cosa) {
    setPendiente(c.id);
    try {
      await escribir("viajes.marcar_equipaje", { area: areaId, viaje: f.viaje.id, cosas: [c.id], empacado: !c.empacado });
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setPendiente(null);
    }
  }
  return (
    <section className="hoja vj-maleta-hoja" aria-labelledby="vj-maleta-titulo">
      <div className="vj-encabezado-hoja">
        <h2 id="vj-maleta-titulo">La maleta</h2>
        {escribe && (
          <button type="button" className="boton" onClick={() => abrir({ k: "cosa" })}>
            Añadir
          </button>
        )}
      </div>
      <div className="vj-maleta-cab">
        <Maleta cosas={f.equipaje} />
        <div>
          {m.total === 0 ? (
            <p className="gris">Aún no hay nada en la lista.{escribe ? " Añade cosas o pon la lista sugerida." : ""}</p>
          ) : (
            <>
              <p className="vj-cifra">
                {m.empacado} <small>{`de ${m.total} empacadas`}</small>
              </p>
              <p className="vj-chica">{m.falta === 0 ? "Todo adentro." : m.falta === 1 ? "Falta 1 cosa." : `Faltan ${m.falta} cosas.`}</p>
            </>
          )}
        </div>
      </div>
      {m.total > 0 && (
        <ul className="vj-cosas">
          {grupos.map((g) => (
            <GrupoDeCosas key={g} nombre={g} cosas={f.equipaje.filter((c) => c.categoria === g)} escribe={escribe} pendiente={pendiente} marcar={marcar} />
          ))}
        </ul>
      )}
    </section>
  );
}

function GrupoDeCosas({ nombre, cosas, escribe, pendiente, marcar }: { nombre: string; cosas: Cosa[]; escribe: boolean; pendiente: string | null; marcar: (c: Cosa) => void }) {
  return (
    <li className="vj-g">
      <h3 className="vj-grupo">{nombre}</h3>
      <ul>
        {cosas.map((c) => (
          <li key={c.id}>
            <label className={c.empacado ? "hecha" : ""}>
              <input type="checkbox" checked={c.empacado} disabled={!escribe || pendiente === c.id} onChange={() => marcar(c)} />
              <span>
                {c.cosa} {c.cantidad > 1 && <small>{`× ${c.cantidad}`}</small>}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** La cartera que se vacía con lo gastado, lo gastado por categoría y los últimos gastos. Cada moneda va aparte. */
function ElPresupuesto({ f, escribe, abrir }: { f: Ficha; escribe: boolean; abrir: (a: Abierta) => void }) {
  const p = f.viaje.presupuesto;
  const meta = p.presupuesto === null ? null : centavosDe(p.presupuesto);
  const gastado = centavosDe(p.gastado);
  const pasado = meta !== null && gastado > meta;
  const mayor = Math.max(...p.por_categoria.map((c) => centavosDe(c.monto)), 1);
  const gastos = f.gastos;
  const [todos, setTodos] = useState(false);
  return (
    <section className="hoja vj-cartera-hoja vj-p5" aria-labelledby="vj-cartera-titulo">
      <div className="vj-encabezado-hoja">
        <h2 id="vj-cartera-titulo">Presupuesto</h2>
        {escribe && (
          <button type="button" className="boton" onClick={() => abrir({ k: "gasto" })}>
            Anotar gasto
          </button>
        )}
      </div>
      <div className="vj-cartera-cab">
        <Cartera presupuesto={meta} gastado={gastado} />
        <div>
          {p.queda !== null ? (
            <>
              <p className={`vj-cifra${pasado ? " pasada" : ""}`}>{dinero(pasado ? p.queda.replace("-", "") : p.queda, p.moneda)}</p>
              <p className="vj-chica">
                {pasado ? "te pasaste del presupuesto" : "te quedan"} · llevas {dinero(p.gastado, p.moneda)} de {dinero(p.presupuesto!, p.moneda)}
              </p>
            </>
          ) : (
            <>
              <p className="vj-cifra">{dinero(p.gastado, p.moneda)}</p>
              <p className="vj-chica">{gastos.length ? "gastados. Sin presupuesto no hay cuánto te queda: ponlo en Editar viaje." : "Aún no pones un presupuesto ni gastos."}</p>
            </>
          )}
        </div>
      </div>
      {p.por_categoria.length > 0 && (
        <ul className="vj-categorias">
          {p.por_categoria.map((c) => (
            <li key={c.categoria}>
              <span>{c.categoria}</span>
              <b>{dinero(c.monto, p.moneda)}</b>
              <span className="vj-barra" aria-hidden="true">
                <i style={{ width: `${Math.max(3, (centavosDe(c.monto) / mayor) * 100)}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {p.otras_monedas.length > 0 && (
        <p className="vj-chica">
          Aparte, sin sumar: {p.otras_monedas.map((o, i) => <span key={o.moneda}>{i > 0 && " y "}{dinero(o.monto, o.moneda)}</span>)}.
        </p>
      )}
      {gastos.length > 0 && (
        <ul className="vj-gastos">
          {gastos.slice(0, todos ? undefined : 6).map((g) => (
            <li key={g.id}>
              <span className="crece">
                {escribe ? (
                  <button type="button" onClick={() => abrir({ k: "gasto", id: g.id })}>
                    {g.concepto}
                  </button>
                ) : (
                  <span>{g.concepto}</span>
                )}
                <small>{`${g.categoria} · ${rangoDeFechas({ salida: g.fecha, regreso: null })}`}</small>
              </span>
              <b>{dinero(g.monto, g.moneda)}</b>
            </li>
          ))}
        </ul>
      )}
      {gastos.length > 6 && !todos && (
        <button type="button" className="boton" onClick={() => setTodos(true)}>
          {`Ver los ${gastos.length} gastos`}
        </button>
      )}
    </section>
  );
}

function Contenidos({ areaId, f, escribe }: { areaId: string; f: Ficha; escribe: boolean }) {
  const [abierta, setAbierta] = useState<Abierta | null>(null);
  const v = f.viaje;
  const cerrar = () => setAbierta(null);
  const enlaces = f.paradas.filter((p) => p.enlace);
  return (
    <>
      <LosaDeArea
        h1
        clase="vj-cabecera"
        objeto="maleta"
        rotulo={v.pais ?? undefined}
        titulo={v.destino}
        frase={[rangoDeFechas(v), cuando(v, f.hoy)].filter(Boolean).join(" · ")}
        acciones={
          escribe && (
            <>
              <button type="button" className="boton oscuro" onClick={() => setAbierta({ k: "parada" })}>
                Añadir parada
              </button>
              <button type="button" className="boton" onClick={() => setAbierta({ k: "viaje" })}>
                Editar viaje
              </button>
            </>
          )
        }
      />
      {v.falta.length > 0 && (
        <section className="hoja vj-falta" aria-labelledby="vj-falta-titulo">
          <h2 id="vj-falta-titulo">Lo que falta</h2>
          <ul className="vj-renglones">
            {v.falta.map((x) => (
              <li key={x.texto}>
                <span className="crece">
                  <b>{x.tipo === "documento" ? "Documentos" : x.tipo === "reserva" ? "Reservas" : x.tipo === "maleta" ? "Maleta" : "Fechas"}</b>
                  <small>{x.texto}</small>
                </span>
                {x.enlace && (
                  <span className="der">
                    <Link href={x.enlace}>Revisar</Link>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="vj-cuerpo">
        <Camino f={f} escribe={escribe} abrir={setAbierta} />
        <ElPresupuesto f={f} escribe={escribe} abrir={setAbierta} />
        <AlrededorDelDestino destino={v.destino} pais={v.pais} salida={v.salida} regreso={v.regreso} />
        <LaMaleta f={f} escribe={escribe} abrir={setAbierta} areaId={areaId} />
        {(f.nota || enlaces.length > 0) && (
          <section className="hoja vj-notas" aria-labelledby="vj-notas-titulo">
            <h2 id="vj-notas-titulo">Notas y enlaces</h2>
            {f.nota && <p>{f.nota}</p>}
            {enlaces.length > 0 && (
              <ul className="vj-enlaces">
                {enlaces.map((p) => (
                  <li key={p.id}>
                    <a href={p.enlace!} target="_blank" rel="noopener noreferrer">
                      {p.que}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
      <HojaDeViaje areaId={areaId} viaje={v} abierto={abierta?.k === "viaje"} onCerrar={cerrar} alArchivar={() => history.back()} />
      <HojaDeParada areaId={areaId} viaje={v} parada={abierta?.k === "parada" ? abierta.parada : undefined} abierto={abierta?.k === "parada"} onCerrar={cerrar} />
      <HojaDeCosa areaId={areaId} viaje={v} abierto={abierta?.k === "cosa"} onCerrar={cerrar} hayLista={v.maleta.total > 0} />
      <HojaDeGasto areaId={areaId} viaje={v} abierto={abierta?.k === "gasto" && !abierta.id} onCerrar={cerrar} />
      {abierta?.k === "gasto" && abierta.id && <HojaDelGasto areaId={areaId} clave="gastos" registro={abierta.id} alCambiar={huboCambioDeViajes} alCerrar={cerrar} />}
    </>
  );
}

export function PaginaDeViaje({ areaId, viajeId }: { areaId: string; viajeId: string }) {
  const area = useAreas().areas.find((a) => a.area === areaId);
  const { escribe } = useNivel(areaId);
  const ficha = useFicha(areaId, viajeId);
  const noHay = !area || area.modulo !== "viajes" || (ficha.error && ["no_existe", "invalido", "sin_acceso", "prohibido", "sin_permiso"].includes(ficha.error.codigo));
  return (
    <div className="pagina vj-pagina estilo-losa" data-area="viajes">
      <Atras a={`/a/${areaId}`} nombre={area?.nombre ?? "Viajes"} />
      {noHay ? (
        <div className="estado">
          <p className="estado-titulo">Este viaje no existe o no tienes acceso a él.</p>
          <Link href="/" className="boton enlace-boton">
            Ir al inicio
          </Link>
        </div>
      ) : ficha.error ? (
        <ErrorCarga que="el viaje" error={ficha.error} reintentar={ficha.recargar} />
      ) : !ficha.datos ? (
        <Cargando que="el viaje" />
      ) : (
        <>
          <Contenidos key={ficha.datos.viaje.id} areaId={areaId} f={ficha.datos} escribe={escribe} />
          <CamposPropiosDelRegistro areaId={areaId} clave="viajes" registro={viajeId} />
        </>
      )}
    </div>
  );
}
