import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { celdaCsv } from "@nodo/core";
import { ErrorDeAccion, accion, useAccion } from "../../lib/api.ts";
import { Mascara } from "../../lib/Mascara.tsx";
import { useAreas } from "../../marco/areas.tsx";
import { useNivel } from "../../tablero/nivel.ts";
import { Atras } from "../../ui/Atras.tsx";
import { useAviso } from "../../ui/Aviso.tsx";
import { Selector } from "../../ui/Campo.tsx";
import { Dialogo } from "../../ui/Dialogo.tsx";
import { Cargable } from "../../ui/Estados.tsx";
import { Casita } from "./Casita.tsx";
import { DialogoDeCosa, MOTIVO, mensajeDe } from "./Dialogos.tsx";
import { CosaImagen } from "./CosaImagen.tsx";
import { PaginaDeCosa } from "./PaginaDeCosa.tsx";
import { type FichaCorta, type Hallazgo, type Resumen, conteo, cosasTexto, dinero0, enDias, diaMes, garantiaCorta, mesAnio, partirPorBusqueda, urlDeFoto } from "./datos.ts";
import { cosaSvg, papelSvg } from "./dibujos.ts";
import "./inventario.css";

/** El Inventario de Casa: la casa dibujada por cuartos, lo que hay en cada uno, y la ficha de cada cosa. */
export function PaginaDeInventario({ areaId, cosaId }: { areaId: string; cosaId?: string | undefined }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!area || area.modulo !== "casa") {
    return (
      <div className="pagina inventario-pagina" data-area="casa">
        <div className="estado">
          <p>Esta área no existe, no es de Casa o no tienes acceso a ella.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="pagina inventario-pagina" data-area="casa">
      {cosaId ? <PaginaDeCosa areaId={areaId} cosaId={cosaId} /> : <Portada areaId={areaId} nombre={area.nombre} />}
    </div>
  );
}

function Portada({ areaId, nombre }: { areaId: string; nombre: string }) {
  const lectura = useAccion<Resumen>("casa.resumen_inventario", { area: areaId });
  const deseados = useAccion<{ deseados: { deseado: string; cosa: string; costo: string | null; comprado_el: string | null; tienda: string | null }[] }>("casa.deseados_por_traer", { area: areaId });
  const nivel = useNivel(areaId);
  const { recargar: recargarAreas } = useAreas();
  const avisar = useAviso();
  const [, ir] = useLocation();
  const [elegido, setElegido] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [anadiendo, setAnadiendo] = useState<{ cuarto?: string } | null>(null);
  const [trayendo, setTrayendo] = useState<{ deseado: string; cosa: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const recargar = () => {
    lectura.recargar();
    deseados.recargar();
  };

  async function ponerAlDia() {
    setOcupado(true);
    try {
      await accion("casa.actualizar_casa", { area: areaId, motivo: MOTIVO });
      await recargarAreas();
      lectura.recargar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  async function descargar() {
    try {
      const r = await accion<{ archivo: string; csv: string }>("casa.exportar_inventario", { area: areaId });
      const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = r.archivo;
      a.click();
      URL.revokeObjectURL(url);
      avisar("Lista descargada");
    } catch (e) {
      avisar(mensajeDe(e));
    }
  }

  // un área anterior todavía no guarda el inventario: quien la administra la pone al día
  if (lectura.error && lectura.error instanceof ErrorDeAccion && lectura.error.codigo === "invalido" && /actualizar_casa/.test(lectura.error.message)) {
    return (
      <>
        <Atras a={`/a/${areaId}`} nombre={nombre} />
        <div className="cab-pagina"><h1 className="titulo-pagina">Inventario</h1></div>
        <section className="hoja">
          <h2>El inventario todavía no está en esta Casa</h2>
          <p className="gris">{nivel.define ? "Ponla al día para anotar lo que hay en tu casa, por cuarto, con su garantía y sus papeles. No cambia nada de lo que ya tienes." : "Quien administra esta Casa puede ponerla al día para usar el inventario."}</p>
          {nivel.define && (
            <div className="botones"><button type="button" className="boton pri" disabled={ocupado} onClick={() => void ponerAlDia()}>{ocupado ? "Poniéndola al día…" : "Activar el inventario"}</button></div>
          )}
        </section>
      </>
    );
  }

  return (
    <>
      <Atras a={`/a/${areaId}`} nombre={nombre} />
      <Cargable lectura={lectura} que="tu inventario">
        {(r) => {
          const vacio = r.cosas === 0 && r.salieron.length === 0 && r.cuartos.length === 0;
          return (
            <>
              <div className="cab-pagina">
                <h1 className="titulo-pagina">Inventario</h1>
                <div className="botones">
                  <Link className="boton" href={`/a/${areaId}/casa/cuartos`}>Tus cuartos</Link>
                  <button type="button" className="boton" onClick={() => void descargar()}>Descargar lista</button>
                  {nivel.escribe && <button type="button" className="boton pri" onClick={() => setAnadiendo({})}>Añadir cosa</button>}
                </div>
              </div>
              {!vacio && <Buscador valor={q} alCambiar={setQ} />}
              {q.trim() ? (
                <Resultados areaId={areaId} q={q} lista={r.lista} salieron={r.salieron} />
              ) : vacio ? (
                <Primero escribe={nivel.escribe} alAnadir={() => setAnadiendo({})} />
              ) : (
                <Contenido areaId={areaId} r={r} elegido={elegido} alElegir={setElegido} escribe={nivel.escribe} alAnadir={(c) => setAnadiendo({ cuarto: c })} alCambiar={recargar} irACosa={(id, extra) => ir(`/a/${areaId}/casa/inventario/${id}${extra}`)} />
              )}
              {nivel.escribe && !q.trim() && (deseados.datos?.deseados.length ?? 0) > 0 && (
                <section className="hoja" aria-label="Lo que ya compraste">
                  <h2>Ya los compraste</h2>
                  <p className="gris chica">Cosas que marcaste como compradas en «Por comprar». Las traes con sus datos y no se repiten.</p>
                  <ul className="renglones">
                    {deseados.datos!.deseados.slice(0, 6).map((d) => (
                      <li key={d.deseado}>
                        <span className="crece"><b>{d.cosa}</b><small>{[d.tienda, d.comprado_el ? mesAnio(d.comprado_el) : null].filter(Boolean).join(". ") || "Sin más datos"}</small></span>
                        <span className="der">{d.costo && <b><Mascara texto={dinero0(d.costo)} /></b>}<button type="button" className="boton" onClick={() => setTrayendo({ deseado: d.deseado, cosa: d.cosa })}>Traer</button></span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <p className="pie-pagina">{r.nota_del_total.replace(" Lo que no tiene precio no suma.", "")} La lista sirve si un seguro te la pide.</p>
              {anadiendo && (
                <DialogoDeCosa areaId={areaId} cuartos={r.lista_de_cuartos} cuartoInicial={anadiendo.cuarto ?? elegido} compartida={r.compartida} conGarantias={r.con_garantias} alCerrar={() => setAnadiendo(null)} alTerminar={(id) => { setAnadiendo(null); recargar(); if (id) ir(`/a/${areaId}/casa/inventario/${id}`); }} />
              )}
              {trayendo && <DialogoTraer areaId={areaId} cuartos={r.lista_de_cuartos} deseo={trayendo} alCerrar={() => setTrayendo(null)} alTerminar={() => { setTrayendo(null); recargar(); }} />}
            </>
          );
        }}
      </Cargable>
    </>
  );
}

function Buscador({ valor, alCambiar }: { valor: string; alCambiar: (v: string) => void }) {
  return (
    <label className="busca-casa">
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M12.7 12.7L17 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
      <input type="search" value={valor} onChange={(e) => alCambiar(e.target.value)} placeholder="Buscar cosa, recibo o manual" aria-label="Buscar en el inventario" autoComplete="off" />
    </label>
  );
}

function Marcado({ texto, q }: { texto: string; q: string }) {
  return <>{partirPorBusqueda(texto, q).map((p, i) => (p.m ? <mark key={i}>{p.t}</mark> : <span key={i}>{p.t}</span>))}</>;
}

/** Lo que encontró la búsqueda: cosas y papeles, con lo buscado marcado. */
function Resultados({ areaId, q, lista, salieron }: { areaId: string; q: string; lista: FichaCorta[]; salieron: Resumen["salieron"] }) {
  const [hallazgos, setHallazgos] = useState<Hallazgo[] | null>(null);
  const [fallo, setFallo] = useState(false);
  useEffect(() => {
    let vigente = true;
    setFallo(false);
    const t = setTimeout(() => {
      accion<{ hallazgos: Hallazgo[] }>("casa.buscar_inventario", { area: areaId, texto: q.trim() })
        .then((r) => vigente && setHallazgos(r.hallazgos))
        .catch(() => vigente && setFallo(true));
    }, 220);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [areaId, q]);
  const porId = useMemo(() => new Map<string, { nombre: string; costo: string | null; dibujo: string; foto: boolean }>([...lista.map((c) => [c.cosa, { nombre: c.nombre, costo: c.costo, dibujo: c.dibujo, foto: c.con_foto }] as const), ...salieron.map((c) => [c.cosa, { nombre: c.nombre, costo: null, dibujo: c.dibujo, foto: c.con_foto }] as const)]), [lista, salieron]);
  if (fallo) return <section className="hoja"><p role="alert">No se pudo buscar. Inténtalo otra vez.</p></section>;
  if (hallazgos === null) return <section className="hoja" aria-busy="true"><p className="gris">Buscando…</p></section>;
  if (hallazgos.length === 0) {
    return (
      <section className="hoja" role="status">
        <h2>No hay nada con «{q.trim()}»</h2>
        <p className="gris">Prueba con otra palabra, con el cuarto, la tienda o lo que dice el recibo.</p>
      </section>
    );
  }
  const cosas = hallazgos.filter((h) => h.tipo === "cosa").length;
  const papeles = hallazgos.length - cosas;
  const titulo = [cosas ? conteo(cosas, "cosa", "cosas", true) : null, papeles ? conteo(papeles, "papel", "papeles") : null].filter(Boolean).join(" y ");
  return (
    <section className="hoja" aria-live="polite">
      <h2>{titulo.charAt(0).toUpperCase() + titulo.slice(1)}</h2>
      <ul className="renglones hallazgos">
        {hallazgos.map((h) => {
          const c = porId.get(h.cosa);
          return (
            <li key={`${h.tipo}-${h.papel ?? h.cosa}`}>
              <span className="hallazgo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: h.tipo === "cosa" ? cosaSvg(c?.dibujo ?? "Otro") : papelSvg(h.titulo.startsWith("Recibo") ? "Recibo" : h.titulo.startsWith("Manual") ? "Manual" : "Otro", c?.nombre ?? "") }} />
              <span className="crece">
                <Link href={`/a/${areaId}/casa/inventario/${h.cosa}`}><b><Marcado texto={h.titulo} q={q} /></b></Link>
                <small>{h.tipo === "cosa" ? (h.detalle ?? "") : h.detalle ? <>Dice: <Marcado texto={h.detalle} q={q} /></> : "Papel de la cosa"}</small>
              </span>
              {c?.costo && <span className="der"><b><Mascara texto={dinero0(c.costo)} /></b></span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Primero({ escribe, alAnadir }: { escribe: boolean; alAnadir: () => void }) {
  return (
    <section className="hoja primero" aria-label="Tu inventario está vacío">
      <div className="primero-casa"><Casita cuartos={[{ cuarto: "Toda la casa", cosas: 0, total: "0", sin_precio: 0 }]} elegido={null} /></div>
      <h2>Aquí vive lo que hay en tu casa</h2>
      <p className="gris">Anota tus cosas por cuarto, con lo que costaron, su garantía y sus papeles. Para empezar basta el nombre, el cuarto y, si quieres, una foto.</p>
      {escribe ? <div className="botones"><button type="button" className="boton pri" onClick={alAnadir}>Añadir la primera cosa</button></div> : <p className="gris chica">Quien puede anotar en esta Casa añadirá la primera.</p>}
    </section>
  );
}

function Contenido({ areaId, r, elegido, alElegir, escribe, alAnadir, alCambiar, irACosa }: { areaId: string; r: Resumen; elegido: string | null; alElegir: (c: string) => void; escribe: boolean; alAnadir: (c: string) => void; alCambiar: () => void; irACosa: (id: string, extra: string) => void }) {
  const avisar = useAviso();
  const cuartos = r.cuartos;
  const porTotal = [...cuartos].sort((a, b) => Number(b.total) - Number(a.total) || b.cosas - a.cosas);
  const cuarto = elegido && cuartos.some((c) => c.cuarto === elegido) ? elegido : (cuartos[0]?.cuarto ?? null);
  const fila = cuartos.find((c) => c.cuarto === cuarto);
  const mayor = Math.max(0, ...cuartos.map((c) => Number(c.total)));
  const delCuarto = r.lista.filter((c) => (c.cuarto ?? "Sin cuarto") === cuarto);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const visibles = cuartos.filter((c) => c.cuarto !== "Sin cuarto");

  async function ligar(p: Resumen["ligas_propuestas"][number]) {
    setOcupado(p.vencimiento);
    try {
      const c = r.lista.find((x) => x.cosa === p.cosa)!;
      await accion("casa.ligar_garantia", { area: areaId, cosa: p.cosa, version: c.version, vencimiento: p.vencimiento, motivo: MOTIVO });
      avisar(`La garantía de «${p.nombre}» quedó ligada`);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(null);
      alCambiar();
    }
  }
  async function volver(s: Resumen["salieron"][number]) {
    try {
      await accion("casa.sacar_cosa", { area: areaId, cosa: s.cosa, version: s.version, como: "la_tengo", motivo: MOTIVO });
      avisar(`«${s.nombre}» volvió a lo que tienes`);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      alCambiar();
    }
  }
  const faltas = [
    { clave: "recibo", n: r.por_completar.sin_recibo, texto: (n: number) => `${n} sin recibo`, extra: "?papel=Recibo" },
    { clave: "foto", n: r.por_completar.sin_foto, texto: (n: number) => `${n} sin foto`, extra: "?foto=1", pie: "Mientras, llevan un dibujo" },
    { clave: "manual", n: r.por_completar.sin_manual, texto: (n: number) => `${n} sin manual`, extra: "?papel=Manual", pie: "Puedes pegar el enlace de la marca" },
  ].filter((f) => f.n.length > 0);
  const nombres = (l: { nombre: string }[]) => {
    const n = l.slice(0, 3).map((x) => x.nombre);
    if (l.length > 3) return `${n.join(", ")} y ${l.length - 3} más`;
    return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} y ${n[n.length - 1]}`;
  };

  return (
    <>
      <div className="doce">
        <section className="hoja hoja-casa" style={{ "--n": 8 } as React.CSSProperties} aria-label="Tu casa, por cuartos">
          <Casita cuartos={visibles.length ? visibles : cuartos} elegido={cuarto} alElegir={alElegir} />
        </section>
        <section className="hoja" style={{ "--n": 4 } as React.CSSProperties}>
          <h2>Lo que hay en tu casa</h2>
          <p className="cifra"><Mascara texto={dinero0(r.total)} /></p>
          <p className="chica" style={{ margin: "4px 0 14px" }}>
            {cosasTexto(r.cosas)[0]!.toUpperCase() + cosasTexto(r.cosas).slice(1)}, a lo que costaron
            {r.sin_precio > 0 && <> · <span>{r.sin_precio === 1 ? "1 sin precio, no suma" : `${r.sin_precio} sin precio, no suman`}</span></>}
          </p>
          <ul className="por-cuarto">
            {porTotal.map((c) => (
              <li key={c.cuarto} className={c.cuarto === cuarto ? "este" : undefined}>
                <button type="button" className="fila-cuarto" aria-pressed={c.cuarto === cuarto} onClick={() => alElegir(c.cuarto)} aria-label={`${c.cuarto}, ${cosasTexto(c.cosas)}, ${c.cosas ? dinero0(c.total) : "sin precio"}`}>
                  <span>{c.cuarto}<small>{cosasTexto(c.cosas)}</small></span>
                  <b className="num">{c.cosas ? <Mascara texto={dinero0(c.total)} /> : ""}</b>
                  <span className="barra fina" aria-hidden="true"><i style={{ width: `${mayor ? (Number(c.total) / mayor) * 100 : 0}%` }} /></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {cuarto && fila && (
        <>
          <h2 className="titulo-grupo">{cuarto} <span>{cosasTexto(fila.cosas)}{fila.cosas ? <>, <Mascara texto={dinero0(fila.total)} /></> : ""}</span></h2>
          {delCuarto.length === 0 ? (
            <section className="hoja" aria-label={`${cuarto}, sin cosas`}>
              <h2>{cuarto} todavía no tiene cosas</h2>
              <p className="gris">{escribe ? "Anota lo primero que hay aquí: basta el nombre y una foto." : "Aún no hay nada anotado en este cuarto."}</p>
              {escribe && <div className="botones"><button type="button" className="boton pri" onClick={() => alAnadir(cuarto)}>Añadir una cosa en {cuarto}</button></div>}
            </section>
          ) : (
            <div className="medicinas" data-n={delCuarto.length}>
              {delCuarto.map((c) => (
                <Link key={c.cosa} className="hoja medicina aparato" href={`/a/${areaId}/casa/inventario/${c.cosa}`}>
                  <CosaImagen id={c.cosa} dibujo={c.dibujo} conFoto={c.con_foto} nombre={c.nombre} />
                  <div className="medicina-cuerpo">
                    <div>
                      <h3>{c.nombre}</h3>
                      <p className="chica">{c.compra_el ? `Se compró en ${mesAnio(c.compra_el)}` : "Sin fecha de compra"}</p>
                    </div>
                    <p className="quedan">
                      <strong>{c.costo ? <Mascara texto={dinero0(c.costo)} /> : <span className="sin-precio">Sin precio</span>}</strong>
                      <span className={c.garantia.estado === "vigente" ? "" : "gris"}>{garantiaCorta(c.garantia)}</span>
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </>
      )}

      <div className="doce">
        <section className="hoja" style={{ "--n": 7 } as React.CSSProperties}>
          <h2>Garantías por terminar</h2>
          {r.garantias_por_terminar.length === 0 ? (
            <p className="gris">Ninguna por ahora. Cuando anotes la garantía de una cosa, aquí verás cuándo termina.</p>
          ) : (
            <ul className="renglones">
              {r.garantias_por_terminar.map((g) => (
                <li key={g.cosa}>
                  <span className="crece"><Link href={`/a/${areaId}/casa/inventario/${g.cosa}`}><b>{g.nombre}</b></Link><small>{g.cuarto ?? "Sin cuarto"}. {g.con_recibo && g.con_manual ? "Tienes recibo y manual" : g.con_recibo ? "Tienes el recibo" : "Falta el recibo"}</small></span>
                  <span className="der">{diaMes(g.hasta)}<small>{enDias(g.dias)}</small></span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="hoja" style={{ "--n": 5 } as React.CSSProperties}>
          <h2>Por completar</h2>
          {faltas.length === 0 ? (
            <p className="gris">{r.cosas === 0 ? "Nada que completar todavía." : "Todo lo que anotaste tiene su recibo, su foto y su manual."}</p>
          ) : (
            <ul className="renglones">
              {faltas.map((f) => (
                <li key={f.clave}>
                  <span className="crece"><b>{f.texto(f.n.length)}</b><small>{f.pie && f.clave !== "recibo" && f.n.length > 3 ? f.pie : nombres(f.n)}</small></span>
                  {escribe && <span className="der"><button type="button" className="boton boton-primera" aria-label={`Añadir ${f.clave} a ${f.n[0]!.nombre}`} onClick={() => irACosa(f.n[0]!.cosa, f.extra)}>{f.n.length > 1 ? `Añadir a ${f.n[0]!.nombre}` : "Añadir"}</button></span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {r.ligas_propuestas.length > 0 && escribe && (
        <section className="hoja" aria-label="Garantías que ya tienes anotadas">
          <h2>Garantías que ya tenías anotadas</h2>
          <p className="gris chica">Estas ya están en tus vencimientos y parecen de una cosa. Si las ligas no se duplican ni te avisan dos veces; no se cambia nada de ellas.</p>
          <ul className="renglones">
            {r.ligas_propuestas.map((p) => (
              <li key={p.vencimiento}>
                <span className="crece"><b>{p.concepto}</b><small>¿Es la de «{p.nombre}»? Vence el {diaMes(p.fecha)}</small></span>
                <span className="der"><button type="button" className="boton" disabled={ocupado !== null} onClick={() => void ligar(p)}>Sí, ligarla</button></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.salieron.length > 0 && (
        <details className="hoja salieron">
          <summary>Lo que salió <span className="gris">{r.salieron.length}</span></summary>
          <ul className="renglones">
            {r.salieron.map((s) => (
              <li key={s.cosa}>
                <span className="crece"><Link href={`/a/${areaId}/casa/inventario/${s.cosa}`}><b>{s.nombre}</b></Link><small>{s.estado === "Dada" ? "La diste" : "La vendiste"}{s.salio_el ? ` el ${diaMes(s.salio_el)}` : ""}{s.vendida_en ? <>, en <Mascara texto={dinero0(s.vendida_en)} /></> : ""}</small></span>
                {escribe && <span className="der"><button type="button" className="boton" onClick={() => void volver(s)}>Volver a tenerla</button></span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function DialogoTraer({ areaId, deseo, cuartos, alCerrar, alTerminar }: { areaId: string; cuartos: { nombre: string }[]; deseo: { deseado: string; cosa: string }; alCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const [cuarto, setCuarto] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function traer(ev: FormEvent) {
    ev.preventDefault();
    if (!cuarto) return setError("Elige en qué cuarto está.");
    setOcupado(true);
    try {
      await accion("casa.traer_deseado", { area: areaId, deseado: deseo.deseado, cuarto, motivo: MOTIVO });
      avisar(`«${deseo.cosa}» ya está en el inventario`);
      alTerminar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={`Traer «${deseo.cosa}»`} area="casa" clase="inv-ficha">
      <form onSubmit={(ev) => void traer(ev)}>
        <p className="gris chica">Se trae con lo que pagaste, la fecha y la tienda. En «Por comprar» no cambia nada.</p>
        <Selector etiqueta="Cuarto" value={cuarto} onChange={(e) => setCuarto(e.target.value)}>
          <option value="" disabled>Elige un cuarto</option>
          {cuartos.map((c) => <option key={c.nombre} value={c.nombre}>{c.nombre}</option>)}
        </Selector>
        {error && <p role="alert" className="inv-error">{error}</p>}
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>Cancelar</button>
          <button type="submit" className="boton pri" disabled={ocupado}>{ocupado ? "Trayendo…" : "Traer"}</button>
        </div>
      </form>
    </Dialogo>
  );
}
