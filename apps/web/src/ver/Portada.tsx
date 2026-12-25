import { useState } from "react";
import { useAccion } from "../lib/api.ts";
import { hoyLocal, montoTexto } from "../lib/formato.ts";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { Avance, RepartoPorPlataforma, TiraDelMes } from "./Dibujos.tsx";
import { HojaDePlataformas, HojaDeRato, HojaDeTitulo } from "./Hojas.tsx";
import { Conexiones, LoQueEscuchas } from "./Conexiones.tsx";
import { escribir, mensajeDe, useResumen } from "./cambios.ts";
import { type Comprado, ESTADOS, type Resumen, type Titulo, horas, verbo } from "./datos.ts";
import "./ver.css";

/** «Añadir título»: va en la cabecera del área y abre su hoja aquí mismo. */
export function BotonesDeVer({ areaId }: { areaId: string }) {
  const { escribe } = useNivel(areaId);
  const resumen = useResumen(areaId);
  const [abierto, setAbierto] = useState(false);
  if (!escribe || !resumen.datos) return null;
  return (
    <>
      <button type="button" className="boton pri" onClick={() => setAbierto(true)}>
        Añadir título
      </button>
      <HojaDeTitulo areaId={areaId} plataformas={resumen.datos.plataformas.lista} titulo={null} abierto={abierto} onCerrar={() => setAbierto(false)} />
    </>
  );
}

/** Lo que abre la pantalla: una frase, la cifra del mes y la tira con un cuadro por día. */
function Apertura({ r }: { r: Resumen }) {
  return (
    <section className="hoja v-apertura" aria-label="Tu mes">
      <p className="v-frase">{r.frase}</p>
      <div className="v-cifras">
        <p className="v-cifra">
          <b>{horas(r.mes.vistos)}</b>
          <span>horas vistas este mes</span>
        </p>
        <p className="v-cifra">
          <b>{horas(r.mes.jugados)}</b>
          <span>horas jugadas</span>
        </p>
      </div>
      <TiraDelMes porDia={r.mes.por_dia} hoy={r.hoy} />
    </section>
  );
}

function Tarjeta({ areaId, t, puede, abrir, jugar }: { areaId: string; t: Titulo; puede: boolean; abrir: (t: Titulo) => void; jugar: (t: Titulo) => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function toque(extra: Record<string, unknown> = {}) {
    setOcupado(true);
    try {
      const r = await escribir<{ estado: string; temporada: number | null; capitulo: number | null }>("ver.anotar_rato", { area: areaId, titulo: t.id, fecha: hoyLocal(), ...extra });
      avisar(r.estado === "Terminado" ? `Terminaste «${t.nombre}»` : t.tipo === "Serie" ? `«${t.nombre}»: T${r.temporada} · cap. ${r.capitulo}` : "Anotado");
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <article className="hoja v-tarjeta">
      <button type="button" className="v-titulo-boton" onClick={() => abrir(t)}>
        <h3>{t.nombre}</h3>
        <span className="v-sub">{[t.tipo, t.plataforma].filter(Boolean).join(" · ")}</span>
      </button>
      <Avance t={t} />
      <p className="v-detalle">
        {[t.avance && t.total_capitulos ? `${t.avance} de ${t.total_capitulos}` : t.avance, t.minutos_total > 0 ? t.tiempo : null, t.hace ? `último ${t.hace}` : null, t.proximo && t.proximo >= hoyLocal() ? `próximo capítulo ${t.proximo}` : null].filter(Boolean).join(" · ") || "Aún sin ratos"}
      </p>
      {puede && (
        <div className="v-botones">
          <button type="button" className="boton pri" disabled={ocupado} onClick={() => (t.tipo === "Juego" ? jugar(t) : void toque())}>
            {verbo(t)}
          </button>
          {t.tipo === "Serie" && (
            <button type="button" className="boton" disabled={ocupado} onClick={() => void toque({ nueva_temporada: true })}>
              Otra temporada
            </button>
          )}
        </div>
      )}
    </article>
  );
}

type Categoria = "todo" | "ver" | "jugar";
const CLAVE_CATEGORIA = "nodo:ver-categoria";
const CATEGORIAS: [Categoria, string][] = [["todo", "Todo"], ["ver", "Series y películas"], ["jugar", "Juegos"]];
const deLaCategoria = (t: { tipo: string }, c: Categoria) => c === "todo" || (c === "jugar") === (t.tipo === "Juego");

function Lista({ titulos, abrir, vacio }: { titulos: Titulo[]; abrir: (t: Titulo) => void; vacio: string }) {
  return (
    <section className="hoja v-lista" aria-labelledby="v-todos">
      <h2 id="v-todos">Tus títulos</h2>
      {titulos.length === 0 && <p className="gris">{vacio}</p>}
      {ESTADOS.map((e) => {
        const de = titulos.filter((t) => t.estado === e);
        if (!de.length) return null;
        return (
          <div key={e} className="v-grupo">
            <h3>
              {e} <span className="v-n">{de.length}</span>
            </h3>
            <ul className="v-renglones">
              {de.map((t) => (
                <li key={t.id}>
                  <button type="button" className="v-renglon" onClick={() => abrir(t)}>
                    <span className="crece">
                      <b>{t.nombre}</b>
                      <small>{[t.tipo, t.plataforma, t.avance].filter(Boolean).join(" · ")}</small>
                    </span>
                    <span className="der">{t.minutos_total > 0 ? t.tiempo : ""}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

/** Cuánto te costó cada hora: solo con la plataforma que coincide con un cargo de Finanzas; sin él, nada. */
function Costos({ r, define, editar }: { r: Resumen; define: boolean; editar: () => void }) {
  if (!r.por_plataforma.length) return null;
  const con = r.por_plataforma.filter((p) => p.costo_por_hora !== null);
  return (
    <section className="hoja v-plataformas" aria-labelledby="v-plat">
      <h2 id="v-plat">Por plataforma este mes</h2>
      <RepartoPorPlataforma lista={r.por_plataforma} />
      <ul className="v-renglones">
        {r.por_plataforma.map((p) => (
          <li key={p.plataforma}>
            <span className="v-renglon v-sin-boton">
              <span className="crece">
                <b>{p.plataforma}</b>
                <small>{p.tiempo_mes}</small>
              </span>
              <span className="der">{p.costo_por_hora !== null ? `${montoTexto(p.costo_por_hora)} la hora` : ""}</span>
            </span>
          </li>
        ))}
      </ul>
      {con.length > 0 && <p className="v-nota">El costo sale del cargo fijo con el mismo nombre en Finanzas, entre las horas de este mes.</p>}
      {define && r.plataformas.propias && r.plataformas.coleccion && (
        <button type="button" className="boton" onClick={editar}>
          Tus plataformas
        </button>
      )}
    </section>
  );
}

function PorComprar({ areaId }: { areaId: string }) {
  const avisar = useAviso();
  const lectura = useAccion<{ comprados: Comprado[] }>("ver.juegos_comprados", { area: areaId });
  if (!lectura.datos?.comprados.length) return null;
  async function traer(c: Comprado) {
    try {
      await escribir("ver.traer_juego", { area: areaId, deseado: c.deseado });
      avisar(`«${c.cosa}» ya está en tus títulos`);
      lectura.recargar();
    } catch (e) {
      avisar(mensajeDe(e));
    }
  }
  return (
    <details className="hoja v-comprados">
      <summary>¿Compraste algún juego? ({lectura.datos.comprados.length} en «Por comprar»)</summary>
      <ul className="v-renglones">
        {lectura.datos.comprados.map((c) => (
          <li key={c.deseado}>
            <span className="v-renglon v-sin-boton">
              <span className="crece">
                <b>{c.cosa}</b>
                <small>{c.comprado_el ? `Comprado el ${Number(c.comprado_el.slice(8))}/${Number(c.comprado_el.slice(5, 7))}` : "Comprado"}</small>
              </span>
              <button type="button" className="boton v-chico" onClick={() => void traer(c)}>
                Es un juego
              </button>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** La portada del área: lo que sigues viendo arriba, tus títulos por estado y lo que cuesta cada hora. */
export function PanelVer({ areaId }: { areaId: string }) {
  const resumen = useResumen(areaId);
  const { escribe, define } = useNivel(areaId);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState(false);
  const [rato, setRato] = useState<string | null>(null);
  const [plataformas, setPlataformas] = useState(false);
  const [que, ponerQue] = useState<Categoria>(() => (sessionStorage.getItem(CLAVE_CATEGORIA) as Categoria | null) ?? "todo");
  const elegir = (c: Categoria) => { sessionStorage.setItem(CLAVE_CATEGORIA, c); ponerQue(c); };
  if (resumen.error) return <ErrorCarga que="tus títulos" error={resumen.error} reintentar={resumen.recargar} />;
  if (!resumen.datos) return <Cargando que="tus títulos" />;
  const r = resumen.datos;
  const hallar = (id: string | null) => r.titulos.find((t) => t.id === id) ?? null;
  return (
    <div className="v-portada">
      <Apertura r={r} />
      {r.titulos.length === 0 ? (
        <section className="hoja v-vacio">
          <h2>Aún no hay nada por ver o jugar</h2>
          <p className="gris">Anota una serie, una película o un juego y cada toque deja un rato con su fecha: con ellos Nodo cuenta tus horas.</p>
          {escribe && (
            <button type="button" className="boton pri" onClick={() => setNuevo(true)}>
              Añadir el primero
            </button>
          )}
        </section>
      ) : (
        <>
          <div className="segmentos v-que" role="group" aria-label="Qué mostrar">
            {CATEGORIAS.map(([c, nombre]) => (
              <button key={c} type="button" aria-pressed={que === c} onClick={() => elegir(c)}>
                {nombre}
              </button>
            ))}
          </div>
          <section className="v-seguir" aria-labelledby="v-seguir-t">
            <h2 id="v-seguir-t">{que === "jugar" ? "Seguir jugando" : "Seguir viendo"}</h2>
            {r.seguir_viendo.filter((t) => deLaCategoria(t, que)).length === 0 ? (
              <p className="gris">Nada en «Viendo». Pasa un título a «Viendo» o toca su botón y aparece aquí.</p>
            ) : (
              <div className="v-tarjetas">
                {r.seguir_viendo.filter((t) => deLaCategoria(t, que)).map((t) => (
                  <Tarjeta key={t.id} areaId={areaId} t={t} puede={escribe} abrir={(x) => setAbierto(x.id)} jugar={(x) => setRato(x.id)} />
                ))}
              </div>
            )}
          </section>
          <Lista titulos={r.titulos.filter((t) => deLaCategoria(t, que))} abrir={(t) => setAbierto(t.id)} vacio={que === "jugar" ? "Aún no anotas ningún juego." : "Aún no anotas ninguna serie ni película."} />
          <Costos r={r} define={define} editar={() => setPlataformas(true)} />
          {(r.anio.horas_vistas > 0 || r.anio.horas_jugadas > 0 || r.anio.terminados > 0) && (
            <p className="v-pie">
              En lo que va del año: {horas(r.anio.horas_vistas * 60)} horas vistas, {horas(r.anio.horas_jugadas * 60)} jugadas y {r.anio.terminados} {r.anio.terminados === 1 ? "título terminado" : "títulos terminados"}.
            </p>
          )}
        </>
      )}
      {escribe && <LoQueEscuchas />}
      {escribe && <PorComprar areaId={areaId} />}
      {escribe && <Conexiones areaId={areaId} />}
      <p className="v-pie">Ver y jugar solo guarda lo que tú anotas: no califica ni recomienda nada, y las portadas que trae son las que tú eliges o las de Steam.</p>
      <HojaDeTitulo areaId={areaId} plataformas={r.plataformas.lista} titulo={hallar(abierto)} abierto={abierto !== null || nuevo} onCerrar={() => { setAbierto(null); setNuevo(false); }} />
      <HojaDeRato areaId={areaId} titulo={hallar(rato)} abierto={rato !== null} onCerrar={() => setRato(null)} />
      {r.plataformas.coleccion && <HojaDePlataformas coleccion={r.plataformas.coleccion} version={r.plataformas.version} lista={r.plataformas.lista} abierto={plataformas} onCerrar={() => setPlataformas(false)} />}
    </div>
  );
}
