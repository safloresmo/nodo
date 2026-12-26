import { useState } from "react";
import { useAccion } from "../lib/api.ts";
import { hoyLocal, montoTexto } from "../lib/formato.ts";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { Caratula } from "./Caratula.tsx";
import { Avance, RepartoPorPlataforma, TiraDelMes } from "./Dibujos.tsx";
import { HojaDePlataformas, HojaDeRato, HojaDeTitulo } from "./Hojas.tsx";
import { Conexiones, LoQueEscuchas } from "./Conexiones.tsx";
import { escribir, mensajeDe, useResumen } from "./cambios.ts";
import { type Categoria, type Comprado, type DePlataforma, ESTADOS, type Resumen, type Titulo, esJuego, horas, verbo } from "./datos.ts";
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

/** Lo que abre la pantalla: una frase, las horas del mes de lo que se mira (ver o jugar) y la tira con un cuadro por día. */
const unidades = (m: number) => (horas(m) === "1" ? "1 hora" : `${horas(m)} horas`);

function Apertura({ r, que }: { r: Resumen; que: Categoria }) {
  const juego = que === "jugar";
  const minutos = juego ? r.mes.jugados : r.mes.vistos;
  const ratos = juego ? r.mes.ratos_jugados : r.mes.ratos_vistos;
  const mes = new Intl.DateTimeFormat("es-MX", { month: "long", timeZone: "UTC" }).format(new Date(`${r.hoy}T00:00:00Z`));
  const frase = r.titulos.length === 0 ? r.frase : minutos > 0 ? `En ${mes} llevas ${unidades(minutos)} ${juego ? "jugando" : "entre series y películas"}.` : `Ningún rato de ${juego ? "juegos" : "series ni películas"} en ${mes}.`;
  return (
    <section className="hoja v-apertura" aria-label="Tu mes">
      <p className="v-frase">{frase}</p>
      <div className="v-cifras">
        <p className="v-cifra">
          <b>{horas(minutos)}</b>
          <span>{horas(minutos) === "1" ? (juego ? "hora jugada este mes" : "hora vista este mes") : juego ? "horas jugadas este mes" : "horas vistas este mes"}</span>
        </p>
        <p className="v-cifra">
          <b>{ratos}</b>
          <span>{ratos === 1 ? "rato anotado" : "ratos anotados"}</span>
        </p>
      </div>
      <TiraDelMes porDia={juego ? r.mes.por_dia_jugados : r.mes.por_dia_vistos} hoy={r.hoy} />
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
    <article className={`hoja v-tarjeta${esJuego(t) ? " v-tarjeta-juego" : ""}`}>
      <button type="button" className="v-car-boton" aria-label={`Abrir ${t.nombre}`} onClick={() => abrir(t)}>
        <Caratula t={t} />
      </button>
      <div className="v-cuerpo">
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
      </div>
    </article>
  );
}

// el estado guardado es el mismo; en juegos solo cambia cómo se dice
const EN_JUEGOS: Record<string, string> = { Viendo: "Jugando", "Quiero ver": "Quiero jugar" };
const CLAVE_CATEGORIA = "nodo:ver-categoria";
const CATEGORIAS: [Categoria, string][] = [["ver", "Ver"], ["jugar", "Jugar"]];
const deLaCategoria = (t: Titulo, c: Categoria) => esJuego(t) === (c === "jugar");

function Lista({ titulos, abrir, que }: { titulos: Titulo[]; abrir: (t: Titulo) => void; que: Categoria }) {
  const juego = que === "jugar";
  return (
    <section className="hoja v-lista" aria-labelledby="v-todos">
      <h2 id="v-todos">{juego ? "Tus juegos" : "Tus series y películas"}</h2>
      {titulos.length === 0 && <p className="gris">{juego ? "Aún no anotas ningún juego." : "Aún no anotas ninguna serie ni película."}</p>}
      {ESTADOS.map((e) => {
        const de = titulos.filter((t) => t.estado === e);
        if (!de.length) return null;
        return (
          <div key={e} className="v-grupo">
            <h3>
              {juego ? (EN_JUEGOS[e] ?? e) : e} <span className="v-n">{de.length}</span>
            </h3>
            <ul className={`v-rejilla${juego ? " v-rejilla-juegos" : ""}`}>
              {de.map((t) => (
                <li key={t.id}>
                  <button type="button" className="v-ficha" onClick={() => abrir(t)}>
                    <Caratula t={t} />
                    <span className="v-ficha-texto">
                      <b title={t.nombre}>{t.nombre}</b>
                      <small>{[t.tipo === "Juego" ? null : t.tipo, t.plataforma, t.avance].filter(Boolean).join(" · ") || "\u00a0"}</small>
                      <small>{t.minutos_total > 0 ? t.tiempo : "\u00a0"}</small>
                    </span>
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
function Costos({ r, que, define, editar }: { r: Resumen; que: Categoria; define: boolean; editar: () => void }) {
  const lista: DePlataforma[] = r.por_plataforma
    .map((p) => ({ ...p, minutos_mes: que === "jugar" ? p.minutos_juego : p.minutos_mes - p.minutos_juego }))
    .filter((p) => p.minutos_mes > 0)
    .map((p) => ({ ...p, tiempo_mes: `${horas(p.minutos_mes)} h` }));
  if (!lista.length) return null;
  const con = lista.filter((p) => p.costo_por_hora !== null);
  return (
    <section className="hoja v-plataformas" aria-labelledby="v-plat">
      <h2 id="v-plat">{que === "jugar" ? "Dónde jugaste este mes" : "Por plataforma este mes"}</h2>
      <RepartoPorPlataforma lista={lista} />
      <ul className="v-renglones">
        {lista.map((p) => (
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
  const [guardada, ponerQue] = useState<Categoria | null>(() => (sessionStorage.getItem(CLAVE_CATEGORIA) === "jugar" ? "jugar" : sessionStorage.getItem(CLAVE_CATEGORIA) === "ver" ? "ver" : null));
  const elegir = (c: Categoria) => { sessionStorage.setItem(CLAVE_CATEGORIA, c); ponerQue(c); };
  if (resumen.error) return <ErrorCarga que="tus títulos" error={resumen.error} reintentar={resumen.recargar} />;
  if (!resumen.datos) return <Cargando que="tus títulos" />;
  const r = resumen.datos;
  // sin elección guardada se abre en lo que hay: si solo hay juegos, en «Jugar»
  const que: Categoria = guardada ?? (r.titulos.length > 0 && r.titulos.every(esJuego) ? "jugar" : "ver");
  const suyos = r.titulos.filter((t) => deLaCategoria(t, que));
  const seguir = r.seguir_viendo.filter((t) => deLaCategoria(t, que));
  const hallar = (id: string | null) => r.titulos.find((t) => t.id === id) ?? null;
  return (
    <div className="v-portada">
      <Apertura r={r} que={que} />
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
          <div className="segmentos v-que" role="group" aria-label="Ver o jugar">
            {CATEGORIAS.map(([c, nombre]) => (
              <button key={c} type="button" aria-pressed={que === c} onClick={() => elegir(c)}>
                {nombre}
              </button>
            ))}
          </div>
          <section className="v-seguir" aria-labelledby="v-seguir-t">
            <h2 id="v-seguir-t">{que === "jugar" ? "Seguir jugando" : "Seguir viendo"}</h2>
            {seguir.length === 0 ? (
              <p className="gris">{que === "jugar" ? "Ningún juego en «Viendo». Pasa uno a «Viendo» o toca «Jugué» y aparece aquí." : "Nada en «Viendo». Pasa un título a «Viendo» o toca su botón y aparece aquí."}</p>
            ) : (
              <div className="v-tarjetas">
                {seguir.map((t) => (
                  <Tarjeta key={t.id} areaId={areaId} t={t} puede={escribe} abrir={(x) => setAbierto(x.id)} jugar={(x) => setRato(x.id)} />
                ))}
              </div>
            )}
          </section>
          <Lista titulos={suyos} abrir={(t) => setAbierto(t.id)} que={que} />
          <Costos r={r} que={que} define={define} editar={() => setPlataformas(true)} />
          {que === "jugar" ? (
            (r.anio.horas_jugadas > 0 || r.anio.terminados_juegos > 0) && (
              <p className="v-pie">
                En lo que va del año: {r.anio.horas_jugadas === 1 ? "1 hora jugada" : `${r.anio.horas_jugadas} horas jugadas`} y {r.anio.terminados_juegos} {r.anio.terminados_juegos === 1 ? "juego terminado" : "juegos terminados"}.
              </p>
            )
          ) : (
            (r.anio.horas_vistas > 0 || r.anio.terminados > r.anio.terminados_juegos) && (
              <p className="v-pie">
                En lo que va del año: {r.anio.horas_vistas === 1 ? "1 hora vista" : `${r.anio.horas_vistas} horas vistas`} y {r.anio.terminados - r.anio.terminados_juegos} {r.anio.terminados - r.anio.terminados_juegos === 1 ? "título terminado" : "títulos terminados"}.
              </p>
            )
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
