import { useState } from "react";
import { CamposPropiosDelRegistro } from "../registros/CamposPropios.tsx";
import { Link, useLocation } from "wouter";
import { accion } from "../lib/api.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { Escena } from "./Dibujos.tsx";
import { FichaDeRaza } from "./FichaDeRaza.tsx";
import { FotoOEscena } from "./Portada.tsx";
import { HojaDeAlimento, HojaDeCuidado, HojaDeMascota, HojaDePeso } from "./Hojas.tsx";
import { MOTIVO, escribir, mensajeDe, useFicha } from "./cambios.ts";
import { type Ficha, diaMesAnio, diaYMes, pesoTexto, pesos, subtitulo } from "./datos.ts";
import "./mascotas.css";

/** La línea de su peso: un punto por pesada. Con una sola, solo el punto; sin ninguna, no se pinta. */
function LineaDePeso({ pesos: ps }: { pesos: Ficha["pesos"] }) {
  const ancho = 360;
  const alto = 130;
  const margen = 14;
  const k = ps.map((p) => p.kilos);
  const min = Math.min(...k);
  const max = Math.max(...k);
  const rango = max - min || 1;
  const x = (i: number) => (ps.length === 1 ? ancho / 2 : margen + (i * (ancho - 2 * margen)) / (ps.length - 1));
  const y = (v: number) => alto - 24 - ((v - min) / rango) * (alto - 48);
  const puntos = ps.map((p, i) => [x(i), y(p.kilos)] as const);
  return (
    <svg className="m-linea" viewBox={`0 0 ${ancho} ${alto}`} aria-hidden="true" focusable="false">
      <path className="eje" d={`M${margen} ${alto - 14}H${ancho - margen}`} />
      {ps.length > 1 && <path className="trazo" d={puntos.map(([a, b], i) => `${i ? "L" : "M"}${a} ${b}`).join("")} />}
      {puntos.map(([a, b], i) => (
        <circle key={i} className="punto" cx={a} cy={b} r="4.5" />
      ))}
      <text x={puntos[0]![0]} y={alto - 1} textAnchor={ps.length === 1 ? "middle" : "start"}>
        {diaYMes(ps[0]!.fecha)}
      </text>
      {ps.length > 1 && (
        <text x={puntos.at(-1)![0]} y={alto - 1} textAnchor="end">
          {diaYMes(ps.at(-1)!.fecha)}
        </text>
      )}
      <text x={puntos.at(-1)![0]} y={Math.max(11, puntos.at(-1)![1] - 10)} textAnchor="end">
        {pesoTexto(ps.at(-1)!.kilos)}
      </text>
    </svg>
  );
}

function useCasa(espacio: string | undefined) {
  const { areas } = useAreas();
  const casas = areas.filter((a) => a.modulo === "casa" && (a.nivel === "datos" || a.nivel === "definicion"));
  return casas.find((a) => a.espacio_id === espacio) ?? casas[0] ?? null;
}

function Contenido({ areaId, f, escribe }: { areaId: string; f: Ficha; escribe: boolean }) {
  const [, ir] = useLocation();
  const avisar = useAviso();
  const area = useAreas().areas.find((a) => a.area === areaId);
  const casa = useCasa(area?.espacio_id);
  const [hoja, setHoja] = useState<"editar" | "cuidado" | "peso" | "alimento" | null>(null);
  const [archivando, setArchivando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const a = f.alimento;
  const yo = [f];
  const pendientes = f.toca.filter((t) => t.tipo === "cuidado");
  const total = Number(f.gastado_anio.total);

  async function hecho(id: string) {
    setError(null);
    try {
      const r = await escribir<{ siguiente: { fecha: string } | null }>("mascotas.hecho", { area: areaId, cuidado: id });
      avisar(r.siguiente ? `Hecho. El siguiente toca el ${diaMesAnio(r.siguiente.fecha)}.` : "Hecho");
    } catch (x) {
      setError(mensajeDe(x));
    }
  }
  async function alSuper() {
    if (!casa || !a) return;
    try {
      const h = await accion<{ repetido: boolean }>("casa.anadir_al_super", { area: casa.area, cosa: a.nombre, cantidad: `${a.costal_kg} kg`, motivo: MOTIVO });
      avisar(h.repetido ? "Ya estaba en el súper" : `Añadido al súper de ${casa.nombre}`);
    } catch (x) {
      setError(mensajeDe(x));
    }
  }
  async function archivar() {
    setOcupado(true);
    try {
      await escribir("mascotas.archivar_mascota", { area: areaId, mascota: f.id });
      avisar(`${f.nombre} quedó archivada`);
      ir(`/a/${areaId}`);
    } catch (x) {
      setError(mensajeDe(x));
      setOcupado(false);
      setArchivando(false);
    }
  }

  return (
    <>
      <section className="hoja m-hero" aria-labelledby="m-nombre">
        <div className="m-lienzo"><FotoOEscena m={f} cargar="eager" /></div>
        <div className="m-hero-datos">
          <div>
            <h1 className="m-titulo" id="m-nombre">
              {f.nombre}
            </h1>
            <p className="m-sub">{subtitulo(f)}</p>
          </div>
          <p className={`m-frase${f.toca[0] && f.toca[0].dias < 0 ? " atrasada" : ""}`}>{f.frase}.</p>
          <dl className="m-hechos">
            <div>
              <dt>Pesa</dt>
              <dd>{f.peso ? pesoTexto(f.peso.kilos) : "—"}</dd>
            </div>
            <div>
              <dt>Nació</dt>
              <dd>{f.nacimiento ? `${f.edad_aproximada ? "hacia " : ""}${diaMesAnio(f.nacimiento)}` : "—"}</dd>
            </div>
            {f.sexo && (
              <div>
                <dt>Sexo</dt>
                <dd>{f.sexo}</dd>
              </div>
            )}
            {f.chip && (
              <div>
                <dt>Chip</dt>
                <dd>
                  <Mascara texto={f.chip} />
                </dd>
              </div>
            )}
          </dl>
          {escribe && (
            <div className="m-botonera">
              <button type="button" className="boton pri" onClick={() => setHoja("cuidado")}>
                Anotar un cuidado
              </button>
              <button type="button" className="boton" onClick={() => setHoja("peso")}>
                Su peso
              </button>
              <button type="button" className="boton" onClick={() => setHoja("editar")}>
                Editar
              </button>
            </div>
          )}
        </div>
      </section>

      <div className="m-fila">
        <section className="hoja m-4" aria-labelledby="m-comida">
          <h2 id="m-comida">Su alimento</h2>
          {a ? (
            <div className="m-costal">
              <Escena especie={f.especie} color={f.color} plato="con" resta={a.resta} solo className="m-plato-solo" />
              <div>
                <p className={`m-grande${a.quedan <= 7 ? " poco" : ""}`}>{a.quedan === 0 ? "Se acabó" : <>{a.quedan} <small>{a.quedan === 1 ? "día" : "días"}</small></>}</p>
                <div className="m-barra" aria-hidden="true">
                  <i style={{ width: `${Math.round(a.resta * 100)}%` }} />
                </div>
                <p className="m-chica">
                  {a.nombre}, costal de {a.costal_kg} kg a {a.gramos_dia} g al día. {a.quedan === 0 ? (a.de_mas > 0 ? `Pasaron ${a.de_mas} días de lo que alcanzaba.` : "Ya se acabó.") : `Quedan unos ${a.kg_quedan} kg; se acaba el ${diaMesAnio(a.se_acaba)}.`}
                </p>
              </div>
            </div>
          ) : (
            <p className="gris">Anota el costal que abriste y aquí verás cuántos días le quedan.</p>
          )}
          {escribe && (
            <div className="m-botonera">
              <button type="button" className={`boton${a ? "" : " pri"}`} onClick={() => setHoja("alimento")}>
                {a ? "Abrí otro costal" : "Abrí un costal"}
              </button>
              {casa && a && (
                <button type="button" className="boton" onClick={alSuper}>
                  Pasar al súper
                </button>
              )}
            </div>
          )}
        </section>
        <section className="hoja m-4" aria-labelledby="m-peso">
          <h2 id="m-peso">Su peso</h2>
          {f.pesos.length ? (
            <>
              <LineaDePeso pesos={f.pesos} />
              {f.peso?.cambio ? <p className="m-chica">{`${Math.abs(f.peso.cambio)} kg ${f.peso.cambio > 0 ? "más" : "menos"} que la vez anterior.`}</p> : null}
            </>
          ) : (
            <p className="gris">Todavía no hay pesos. Con dos o más verás cómo va su línea.</p>
          )}
        </section>
        <section className="hoja m-4" aria-labelledby="m-anio">
          <h2 id="m-anio">{`Lo gastado en ${new Date().getFullYear()}`}</h2>
          {total > 0 ? (
            <>
              <p className="m-grande">
                <Mascara texto={pesos(f.gastado_anio.total)} />
              </p>
              <ul className="m-renglones">
                <li>
                  <span className="crece">Cuidados</span>
                  <b>
                    <Mascara texto={pesos(f.gastado_anio.cuidados)} />
                  </b>
                </li>
                <li>
                  <span className="crece">Alimento</span>
                  <b>
                    <Mascara texto={pesos(f.gastado_anio.alimento)} />
                  </b>
                </li>
              </ul>
            </>
          ) : (
            <p className="gris">Cuando anotes lo que costó un cuidado o un costal, aquí verás cuánto va en el año.</p>
          )}
          <p className="m-chica">Solo cuenta lo que anotaste con costo.</p>
        </section>
      </div>

      <div className="m-fila">
        <FichaDeRaza especie={f.especie} raza={f.raza} />
        <section className="hoja m-12" aria-labelledby="m-cartilla">
          <h2 id="m-cartilla">Su cartilla</h2>
          {error && (
            <p role="alert" className="m-error">
              {error}
            </p>
          )}
          {pendientes.length === 0 && f.cartilla.length === 0 ? (
            <p className="gris">Aquí quedan las vacunas, los baños y las consultas, cada una con su fecha y con lo que sigue.</p>
          ) : (
            <ul className="m-cartilla">
              {pendientes.map((t) => (
                <li key={t.id} className={`sigue${t.dias < 0 ? " atrasado" : ""}`}>
                  <span className="m-sello" aria-hidden="true">
                    <span>
                      <b>{Number(t.fecha.slice(8, 10))}</b>
                      {diaYMes(t.fecha).split(" ")[1]}
                    </span>
                  </span>
                  <div>
                    <b>{t.texto}</b>
                    <small>{t.dias < 0 ? `Tocaba ${t.cuando.replace("desde ", "")}` : `Toca ${t.cuando}`}</small>
                  </div>
                  {escribe && (
                    <button type="button" className="boton" aria-label={`Marcar como hecho: ${t.texto}`} onClick={() => hecho(t.id)}>
                      Hecho
                    </button>
                  )}
                </li>
              ))}
              {f.cartilla.map((c) => (
                <li key={c.id}>
                  <span className="m-sello" aria-hidden="true">
                    <span>
                      <b>{Number(c.fecha.slice(8, 10))}</b>
                      {diaYMes(c.fecha).split(" ")[1]}
                    </span>
                  </span>
                  <div>
                    <b>{c.texto}</b>
                    <small>{[diaMesAnio(c.fecha), c.quien, c.nota].filter(Boolean).join(" · ")}</small>
                  </div>
                  {c.costo && (
                    <span className="costo">
                      <Mascara texto={pesos(c.costo)} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {f.nota && (
        <section className="hoja">
          <h2>Nota</h2>
          <p>{f.nota}</p>
        </section>
      )}
      <p className="pie-pagina">Mascotas solo guarda lo que tú o tu veterinario anotan: no da calendarios de vacunas, dosis ni consejos de salud.</p>

      <HojaDeMascota areaId={areaId} mascota={f} abierto={hoja === "editar"} onCerrar={() => setHoja(null)} alArchivar={() => { setHoja(null); setArchivando(true); }} />
      <HojaDeCuidado areaId={areaId} mascotas={yo} abierto={hoja === "cuidado"} onCerrar={() => setHoja(null)} />
      <HojaDePeso areaId={areaId} mascotas={yo} abierto={hoja === "peso"} onCerrar={() => setHoja(null)} />
      <HojaDeAlimento areaId={areaId} mascotas={yo} abierto={hoja === "alimento"} onCerrar={() => setHoja(null)} />
      <Confirmar abierto={archivando} titulo={`¿Archivar a ${f.nombre}?`} texto="Se archiva con todo lo suyo (cuidados, pesos y alimento). Se puede devolver con «Deshacer» en el historial." accion="Archivar" ocupado={ocupado} onConfirmar={archivar} onCerrar={() => setArchivando(false)} />
    </>
  );
}

export function PaginaDeMascota({ areaId, mascotaId }: { areaId: string; mascotaId: string }) {
  const area = useAreas().areas.find((a) => a.area === areaId);
  const { escribe } = useNivel(areaId);
  const ficha = useFicha(areaId, mascotaId);
  const volver = <Atras a={`/a/${areaId}`} nombre={area?.nombre ?? "Mascotas"} />;
  const noHay = !area || area.modulo !== "mascotas" || (ficha.error && ["no_existe", "invalido", "sin_acceso", "prohibido"].includes(ficha.error.codigo));
  return (
    <div className="pagina m-pagina estilo-losa" data-area="mascotas">
      {volver}
      {noHay ? (
        <div className="estado">
          <p className="estado-titulo">Esta mascota no existe o no tienes acceso a ella.</p>
          <Link href="/" className="boton enlace-boton">
            Ir al inicio
          </Link>
        </div>
      ) : ficha.error ? (
        <ErrorCarga que="la mascota" error={ficha.error} reintentar={ficha.recargar} />
      ) : !ficha.datos ? (
        <Cargando que="la mascota" />
      ) : (
        <>
          <Contenido key={ficha.datos.id} areaId={areaId} f={ficha.datos} escribe={escribe} />
          <CamposPropiosDelRegistro areaId={areaId} clave="mascotas" registro={mascotaId} />
        </>
      )}
    </div>
  );
}
