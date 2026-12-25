import { useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { fotoCambio, useFotoDeAuto } from "../../auto/Dibujo.tsx";
import { accion, useAccion } from "../../lib/api.ts";
import { reducirFoto, subirTicket } from "../../lib/fotoDeTicket.ts";
import { useAreas } from "../../marco/areas.tsx";
import { useNivel } from "../../tablero/nivel.ts";
import { Atras } from "../../ui/Atras.tsx";
import { useAviso } from "../../ui/Aviso.tsx";
import { Cargable } from "../../ui/Estados.tsx";
import { fotoCambiada, urlDeFoto } from "../inventario/datos.ts";
import "../inventario/inventario.css";
import { CamposPropiosDelRegistro } from "../../registros/CamposPropios.tsx";
import { CuidadoSugerido } from "./CuidadoSugerido.tsx";
import { DialogoDePlanta, DialogoDeRiego, DialogoDeSalida, mensajeDe } from "./Dialogos.tsx";
import { type FichaDePlanta, type Historia, type ListaDePlantas, MOTIVO, type SalidaDePlantas, diaCorto, hace, plantasTexto } from "./datos.ts";
import { PlantaDibujo } from "./Dibujo.tsx";
import "./plantas.css";

/** Las plantas de la casa, por cuarto: cuándo toca regar cada una, cómo se ve y su ficha. Vive dentro de Casa. */
export function PaginaDePlantas({ areaId, plantaId }: { areaId: string; plantaId?: string | undefined }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!area || area.modulo !== "casa") {
    return (
      <div className="pagina inventario-pagina" data-area="casa">
        <div className="estado"><p>Esta área no existe, no es de Casa o no tienes acceso a ella.</p></div>
      </div>
    );
  }
  return (
    <div className="pagina inventario-pagina pl-pagina" data-area="casa">
      {plantaId ? <Ficha areaId={areaId} plantaId={plantaId} /> : <Portada areaId={areaId} nombre={area.nombre} />}
    </div>
  );
}

function useCuartos(areaId: string) {
  return useAccion<{ cuartos: { nombre: string; tipo: string }[] }>("casa.ver_cuartos", { area: areaId }).datos?.cuartos ?? [];
}

function Portada({ areaId, nombre }: { areaId: string; nombre: string }) {
  const lectura = useAccion<ListaDePlantas>("casa.ver_plantas", { area: areaId });
  const cuartos = useCuartos(areaId);
  const nivel = useNivel(areaId);
  const { recargar: recargarAreas } = useAreas();
  const avisar = useAviso();
  const [, ir] = useLocation();
  const [anadiendo, setAnadiendo] = useState<{ cuarto?: string } | null>(null);
  const [regando, setRegando] = useState<FichaDePlanta | null>(null);
  const [saliendo, setSaliendo] = useState(false);
  const [ocupado, setOcupado] = useState(false);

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
  async function quitarSalida(s: SalidaDePlantas) {
    try {
      await accion("casa.quitar_salida", { area: areaId, salida: s.salida, version: s.version, motivo: MOTIVO });
      avisar("Salida cancelada");
      lectura.recargar();
    } catch (e) {
      avisar(mensajeDe(e));
    }
  }

  return (
    <>
      <Atras a={`/a/${areaId}`} nombre={nombre} />
      <Cargable lectura={lectura} que="tus plantas">
        {(r) => {
          if (!r.disponible) {
            return (
              <>
                <div className="cab-pagina"><h1 className="titulo-pagina">Plantas</h1></div>
                <section className="hoja">
                  <h2>Las plantas todavía no están en esta Casa</h2>
                  <p className="gris">{nivel.define ? "Ponla al día para anotar tus plantas por cuarto y saber cuándo toca regar cada una. No cambia nada de lo que ya tienes." : "Quien administra esta Casa puede ponerla al día para usar las plantas."}</p>
                  {nivel.define && <div className="botones"><button type="button" className="boton pri" disabled={ocupado} onClick={() => void ponerAlDia()}>{ocupado ? "Poniéndola al día…" : "Activar las plantas"}</button></div>}
                </section>
              </>
            );
          }
          const recargar = () => lectura.recargar();
          const nombresDeCuartos = [...cuartos.map((c) => c.nombre), ...r.plantas.map((p) => p.cuarto ?? "Sin cuarto")].filter((c, i, a) => a.indexOf(c) === i);
          const porCuarto = nombresDeCuartos.map((c) => ({ cuarto: c, plantas: r.plantas.filter((p) => (p.cuarto ?? "Sin cuarto") === c) })).filter((g) => g.plantas.length);
          const fuera = r.salidas;
          return (
            <>
              <div className="cab-pagina">
                <div>
                  <h1 className="titulo-pagina">Plantas</h1>
                  {r.plantas.length > 0 && <p className="gris pl-resumen">{plantasTexto(r.plantas.length)}{r.tocan_hoy ? `, ${r.tocan_hoy === 1 ? "1 toca" : `${r.tocan_hoy} tocan`} regarse` : ", todas al corriente"}</p>}
                </div>
                {nivel.escribe && (
                  <div className="botones">
                    {r.plantas.length > 0 && <button type="button" className="boton" onClick={() => setSaliendo(true)}>Voy a salir</button>}
                    <button type="button" className="boton pri" onClick={() => setAnadiendo({})}>Añadir planta</button>
                  </div>
                )}
              </div>
              {fuera.map((s) => (
                <section key={s.salida} className="hoja pl-salida" aria-label="Salida anotada">
                  <div>
                    <h2>{s.nombre} sale hasta el {diaCorto(s.hasta)}</h2>
                    <p className="gris">{s.riega_nombre} riega mientras tanto{s.toca.length ? `. Le toca: ${s.toca.slice(0, 4).map((t) => `${t.nombre}${t.riegos > 1 ? ` (${t.riegos})` : ""}`).join(", ")}${s.toca.length > 4 ? ` y ${s.toca.length - 4} más` : ""}.` : ". Nada necesita agua antes de que vuelva."}</p>
                  </div>
                  {nivel.escribe && <button type="button" className="boton" onClick={() => void quitarSalida(s)}>Ya volví</button>}
                </section>
              ))}
              {r.plantas.length === 0 ? (
                <section className="hoja pl-vacio">
                  <div className="pl-vacio-dibujos" aria-hidden="true">
                    <PlantaDibujo tipo="suculenta" clase="pl-chico" />
                    <PlantaDibujo tipo="colgante" clase="pl-chico" />
                    <PlantaDibujo tipo="hierba" clase="pl-chico" />
                  </div>
                  <h2>Todavía no hay plantas</h2>
                  <p className="gris">Añade las de tu casa, cada una en su cuarto. Nodo te dice cuándo toca regarlas y aprende de cómo encuentras la tierra.</p>
                  {nivel.escribe && <div className="botones"><button type="button" className="boton pri" onClick={() => setAnadiendo({})}>Añadir la primera</button></div>}
                </section>
              ) : (
                porCuarto.map((g) => (
                  <section key={g.cuarto} className="hoja pl-cuarto" aria-label={`Plantas de ${g.cuarto}`}>
                    <h2>{g.cuarto} <span>{plantasTexto(g.plantas.length)}</span></h2>
                    <ul className="pl-lista">
                      {g.plantas.map((p) => (
                        <li key={p.planta} className="pl-tarjeta" data-toca={p.cuando === "hoy" || p.cuando === "atrasada" ? "si" : undefined}>
                          <Link href={`/a/${areaId}/casa/plantas/${p.planta}`} className="pl-enlace" aria-label={`${p.nombre}: ${p.frase}`}>
                            <PlantaDibujo tipo={p.tipo} postura={p.postura} />
                            <b className="pl-nombre">{p.nombre}</b>
                            <small className="pl-frase" data-atrasada={p.cuando === "atrasada" || undefined}>{p.frase}</small>
                          </Link>
                          {nivel.escribe && <button type="button" className={`boton${p.cuando === "hoy" || p.cuando === "atrasada" ? " pri" : ""}`} onClick={() => setRegando(p)} aria-label={`Regar ${p.nombre}`}>Regar</button>}
                        </li>
                      ))}
                    </ul>
                    {nivel.escribe && <div className="botones"><button type="button" className="boton" onClick={() => setAnadiendo({ cuarto: g.cuarto === "Sin cuarto" ? undefined : g.cuarto })}>Añadir aquí</button></div>}
                  </section>
                ))
              )}
              <p className="pie-pagina">Los días de riego con que empieza cada planta son una sugerencia por tipo, y los cambias tú. Nodo no identifica plantas ni dice cómo cuidarlas: solo guarda lo que haces y ajusta cuándo toca con lo que dices de la tierra.</p>
              {anadiendo && <DialogoDePlanta areaId={areaId} lista={r} cuartos={cuartos} cuartoInicial={anadiendo.cuarto} alCerrar={() => setAnadiendo(null)} alTerminar={(id) => { setAnadiendo(null); if (id && r.plantas.length === 0) ir(`/a/${areaId}/casa/plantas/${id}`); else recargar(); }} />}
              {regando && <DialogoDeRiego areaId={areaId} planta={regando} alCerrar={() => setRegando(null)} alTerminar={() => { setRegando(null); recargar(); }} />}
              {saliendo && <DialogoDeSalida areaId={areaId} alCerrar={() => setSaliendo(false)} alTerminar={recargar} />}
            </>
          );
        }}
      </Cargable>
    </>
  );
}

const QUE: Record<Historia["tipo"], string> = { riego: "Riego", abono: "Abono", trasplante: "Trasplante", foto: "Foto" };
const TIERRA_TEXTO = { seca: "tierra seca", bien: "tierra bien", humeda: "tierra húmeda" } as const;

function Ficha({ areaId, plantaId }: { areaId: string; plantaId: string }) {
  const lectura = useAccion<FichaDePlanta & { historia: Historia[] }>("casa.ver_planta", { area: areaId, planta: plantaId });
  const lista = useAccion<ListaDePlantas>("casa.ver_plantas", { area: areaId });
  const cuartos = useCuartos(areaId);
  const nivel = useNivel(areaId);
  const avisar = useAviso();
  const [, ir] = useLocation();
  const [regando, setRegando] = useState(false);
  const [editando, setEditando] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const entradaPrincipal = useRef<HTMLInputElement>(null);
  const principal = useFotoDeAuto(plantaId, false);
  const recargar = () => { lectura.recargar(); lista.recargar(); };

  async function subirPrincipal(f: File | undefined) {
    if (!f) return;
    setOcupado("principal");
    try {
      await subirTicket(plantaId, await reducirFoto(f));
      fotoCambio(plantaId);
      avisar("Foto guardada");
    } catch (e) {
      avisar(`No se pudo guardar la foto: ${mensajeDe(e)}`);
    } finally {
      setOcupado(null);
      if (entradaPrincipal.current) entradaPrincipal.current.value = "";
    }
  }

  async function anotar(clave: "abonar" | "trasplantar", dicho: string) {
    setOcupado(clave);
    try {
      const r = await accion<{ ya_anotado: boolean }>(`casa.${clave}_planta`, { area: areaId, planta: plantaId, motivo: MOTIVO });
      avisar(r.ya_anotado ? "Ya estaba anotado hoy" : dicho);
      recargar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(null);
    }
  }
  async function subirFoto(f: File | undefined) {
    if (!f) return;
    setOcupado("foto");
    try {
      const lista = await reducirFoto(f);
      const r = await accion<{ cuidado: string }>("casa.anotar_foto_de_planta", { area: areaId, planta: plantaId, motivo: MOTIVO });
      try {
        await subirTicket(r.cuidado, lista);
        fotoCambiada(r.cuidado);
        avisar("Foto guardada");
      } catch (e) {
        avisar(`No se pudo guardar la foto: ${mensajeDe(e)}`);
      }
      recargar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(null);
      if (entrada.current) entrada.current.value = "";
    }
  }
  async function quitar(p: FichaDePlanta) {
    try {
      await accion("casa.quitar_planta", { area: areaId, planta: p.planta, version: p.version, motivo: MOTIVO });
      avisar(`«${p.nombre}» ya no está en tus plantas`);
      ir(`/a/${areaId}/casa/plantas`);
    } catch (e) {
      avisar(mensajeDe(e));
    }
  }

  return (
    <>
      <Atras a={`/a/${areaId}/casa/plantas`} nombre="Plantas" />
      <Cargable lectura={lectura} que="esta planta">
        {(p) => (
          <>
            <section className="hoja pl-ficha-cabeza">
              {principal ? <img src={principal} alt={p.nombre} className="pl-grande pl-foto-principal" decoding="async" /> : <PlantaDibujo tipo={p.tipo} postura={p.postura} nombre={p.nombre} clase="pl-grande" />}
              <div className="pl-ficha-datos">
                <h1 className="titulo-pagina pl-ficha-nombre">{p.nombre}</h1>
                <p className="gris">{p.dibujo}{p.cuarto ? `, en ${p.cuarto}` : ""}</p>
                <p className="pl-ficha-frase" data-atrasada={p.cuando === "atrasada" || undefined}>{p.frase}{p.postura !== "erguida" && p.dias_sin_agua !== null ? ` · ${p.dias_sin_agua === 1 ? "1 día" : `${p.dias_sin_agua} días`} sin agua` : ""}</p>
                {nivel.escribe && (
                  <div className="botones">
                    <button type="button" className="boton pri" onClick={() => setRegando(true)}>Regar</button>
                    <button type="button" className="boton" disabled={ocupado !== null} onClick={() => void anotar("abonar", "Abono anotado")}>Abonar</button>
                    <button type="button" className="boton" disabled={ocupado !== null} onClick={() => void anotar("trasplantar", "Trasplante anotado")}>Trasplantar</button>
                    <button type="button" className="boton" disabled={ocupado !== null} onClick={() => entradaPrincipal.current?.click()}>{ocupado === "principal" ? "Guardando…" : principal ? "Cambiar su foto" : "Poner su foto"}</button>
                    <input ref={entradaPrincipal} type="file" accept="image/*" hidden onChange={(e) => void subirPrincipal(e.currentTarget.files?.[0])} />
                    <button type="button" className="boton" onClick={() => setEditando(true)}>Cambiar datos</button>
                  </div>
                )}
              </div>
            </section>
            <section className="hoja pl-datos" aria-label="Sus cuidados">
              <h2>Sus cuidados</h2>
              <dl className="pl-cifras">
                <div><dt>Se riega</dt><dd>cada {p.cada_dias === 1 ? "día" : `${p.cada_dias} días`}</dd><small>{p.es_sugerencia ? "La sugerencia para este tipo: cámbiala si sabes más. Se ajusta sola con lo que digas de la tierra." : p.tierra_ultima ? `La última vez la tierra estaba ${p.tierra_ultima === "humeda" ? "húmeda" : p.tierra_ultima}.` : "Ajustada con lo que dijiste de la tierra."}</small></div>
                <div><dt>Último riego</dt><dd>{p.ultimo_riego ? diaCorto(p.ultimo_riego) : "Sin anotar"}</dd></div>
                <div><dt>Abono</dt><dd>{p.abono.ultimo ? hace(p.abono.hace_dias) : "Sin anotar"}</dd><small>{p.abono.cada_dias ? `Avisa cada ${p.abono.cada_dias} días${p.abono.toca ? ": ya toca" : ""}.` : "Sin aviso de abono."}</small></div>
                <div><dt>Trasplante</dt><dd>{p.trasplante.ultimo ? hace(p.trasplante.hace_dias) : "Sin anotar"}</dd></div>
              </dl>
              {p.nota && <p className="pl-nota">{p.nota}</p>}
            </section>
            <CuidadoSugerido nombre={p.nombre} />
            <CamposPropiosDelRegistro areaId={areaId} clave="plantas" registro={plantaId} />
            <section className="hoja pl-fotos" aria-label="Antes y ahora">
              <h2>Antes y ahora</h2>
              {p.foto_ahora ? (
                <div className="pl-par">
                  {p.foto_antes && <figure><img src={urlDeFoto(p.foto_antes)} alt={`${p.nombre}, antes`} loading="lazy" /><figcaption>Antes · {p.fecha_antes ? diaCorto(p.fecha_antes) : ""}</figcaption></figure>}
                  <figure><img src={urlDeFoto(p.foto_ahora)} alt={`${p.nombre}, ahora`} loading="lazy" /><figcaption>Ahora · {p.fecha_ahora ? diaCorto(p.fecha_ahora) : ""}</figcaption></figure>
                </div>
              ) : (
                <p className="gris">Toma una foto hoy y, más adelante, otra: aquí las verás juntas.</p>
              )}
              {nivel.escribe && (
                <div className="botones">
                  <button type="button" className="boton" disabled={ocupado !== null} onClick={() => entrada.current?.click()}>{ocupado === "foto" ? "Guardando…" : p.foto_ahora ? "Añadir otra foto" : "Añadir una foto"}</button>
                  <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void subirFoto(e.currentTarget.files?.[0])} />
                </div>
              )}
            </section>
            <section className="hoja pl-historia" aria-label="Historia">
              <h2>Historia</h2>
              {p.historia.length ? (
                <ul className="renglones">
                  {p.historia.slice(0, 15).map((h) => (
                    <li key={h.cuidado}><span className="crece"><b>{QUE[h.tipo]}{h.tierra ? `, ${TIERRA_TEXTO[h.tierra]}` : ""}</b><small>{diaCorto(h.fecha)}{h.quien ? ` · ${h.quien}` : ""}</small></span></li>
                  ))}
                </ul>
              ) : (
                <p className="gris">Todavía no hay nada anotado.</p>
              )}
            </section>
            {nivel.escribe && (
              <section className="pl-quitar">
                {quitando ? (
                  <div className="botones"><span>¿Quitar «{p.nombre}» de tus plantas?</span><button type="button" className="boton" onClick={() => setQuitando(false)}>No</button><button type="button" className="boton pri" onClick={() => void quitar(p)}>Sí, quitarla</button></div>
                ) : (
                  <button type="button" className="boton" onClick={() => setQuitando(true)}>Quitar planta</button>
                )}
              </section>
            )}
            {regando && <DialogoDeRiego areaId={areaId} planta={p} alCerrar={() => setRegando(false)} alTerminar={() => { setRegando(false); recargar(); }} />}
            {editando && lista.datos && <DialogoDePlanta areaId={areaId} lista={lista.datos} cuartos={cuartos} planta={p} alCerrar={() => setEditando(false)} alTerminar={() => { setEditando(false); recargar(); }} />}
          </>
        )}
      </Cargable>
    </>
  );
}

