import { useEffect, useState } from "react";
import { CamposPropiosDelRegistro } from "../../registros/CamposPropios.tsx";
import { useLocation, useSearch } from "wouter";
import { accion, useAccion } from "../../lib/api.ts";
import { Mascara } from "../../lib/Mascara.tsx";
import { useOculto } from "../../lib/useOculto.ts";
import { useNivel } from "../../tablero/nivel.ts";
import { Atras } from "../../ui/Atras.tsx";
import { useAviso } from "../../ui/Aviso.tsx";
import { Cargable } from "../../ui/Estados.tsx";
import { DialogoDeArreglo, DialogoDeCosa, DialogoDeCuarto, DialogoDeFoto, DialogoDeGarantia, DialogoDePapel, DialogoDeSalida, DialogoLigarQuehacer, DialogoUsarGarantia, DialogoVerPapel, MOTIVO, mensajeDe } from "./Dialogos.tsx";
import { CosaImagen } from "./CosaImagen.tsx";
import { type Ficha, diaMes, diaMesAnio, dinero0, enDias, fechaChica, mesesTexto, urlDeFoto } from "./datos.ts";
import { papelSvg } from "./dibujos.ts";

const cadaTexto = (d: number | null) => (d === null ? null : d % 365 === 0 ? (d === 365 ? "cada año" : `cada ${d / 365} años`) : d % 30 === 0 ? (d === 30 ? "cada mes" : `cada ${d / 30} meses`) : d % 7 === 0 ? (d === 7 ? "cada semana" : `cada ${d / 7} semanas`) : d === 1 ? "cada día" : `cada ${d} días`);

/** Una cosa: su foto o dibujo, sus datos, su garantía, sus papeles, lo que se le ha hecho y lo que ha costado. */
export function PaginaDeCosa({ areaId, cosaId }: { areaId: string; cosaId: string }) {
  const lectura = useAccion<Ficha>("casa.ver_cosa", { area: areaId, cosa: cosaId });
  return (
    <>
      <Atras a={`/a/${areaId}/casa/inventario`} nombre="Inventario" />
      <Cargable lectura={lectura} que="esta cosa">
        {(f) => (
          <>
            <Ficha areaId={areaId} f={f} recargar={lectura.recargar} />
            <CamposPropiosDelRegistro areaId={areaId} clave="cosas" registro={cosaId} />
          </>
        )}
      </Cargable>
    </>
  );
}

type Abierto = null | "datos" | "cuarto" | "foto" | "salida" | "garantia" | "usar" | "arreglo" | "quehacer" | { papel: string } | { verPapel: string };

function Ficha({ areaId, f, recargar }: { areaId: string; f: Ficha; recargar: () => void }) {
  const { escribe } = useNivel(areaId);
  const oculto = useOculto();
  const avisar = useAviso();
  const busqueda = useSearch();
  const [, ir] = useLocation();
  const [abierto, setAbierto] = useState<Abierto>(null);
  const [ocupado, setOcupado] = useState(false);
  const c = f.cosa;
  const g = f.garantia;
  const tiene = c.estado === "Tengo";

  // los atajos de «Por completar» abren de una vez lo que falta
  useEffect(() => {
    const p = new URLSearchParams(busqueda);
    if (!escribe || !tiene) return;
    if (p.get("papel")) setAbierto({ papel: p.get("papel")! });
    else if (p.get("foto")) setAbierto("foto");
    if (p.size) history.replaceState(null, "", location.pathname);
  }, [busqueda, escribe, tiene]);

  const cerrar = () => setAbierto(null);
  const terminar = () => {
    cerrar();
    recargar();
  };
  async function ligar(p: Ficha["ligas_propuestas"][number]) {
    setOcupado(true);
    try {
      await accion("casa.ligar_garantia", { area: areaId, cosa: c.cosa, version: c.version, vencimiento: p.vencimiento, motivo: MOTIVO });
      avisar("Garantía ligada");
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      recargar();
    }
  }
  async function volver() {
    setOcupado(true);
    try {
      await accion("casa.sacar_cosa", { area: areaId, cosa: c.cosa, version: c.version, como: "la_tengo", motivo: MOTIVO });
      avisar(`«${c.nombre}» volvió a lo que tienes`);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      recargar();
    }
  }
  const dato = (que: string, valor: React.ReactNode, vacio = "Sin anotar") => (
    <div>
      <dt>{que}</dt>
      <dd className={valor ? undefined : "gris"}>{valor || vacio}</dd>
    </div>
  );
  const papelAbierto = abierto && typeof abierto === "object" && "verPapel" in abierto ? f.papeles.find((p) => p.papel === abierto.verPapel) : undefined;
  const hechoFoto = (papel: Ficha["papeles"][number]) => (oculto ? "Foto, oculta" : papel.con_foto ? "Foto" : papel.enlace ? "Enlace" : "Sin foto");

  return (
    <>
      {!tiene && (
        <section className="hoja salida" role="status">
          <h2>{c.estado === "Dada" ? "La diste" : "La vendiste"}{c.salio_el ? ` el ${diaMesAnio(c.salio_el)}` : ""}</h2>
          <p className="gris">{c.vendida_en ? <>En <Mascara texto={dinero0(c.vendida_en)} />. </> : ""}Ya no cuenta en lo que tienes ni en el total, pero sus datos y sus papeles se quedan aquí.</p>
          {escribe && <div className="botones"><button type="button" className="boton" disabled={ocupado} onClick={() => void volver()}>Volver a tenerla</button></div>}
        </section>
      )}
      <section className="hoja auto-hero cosa-hero">
        <div className="viaje-foto">
          <CosaImagen id={c.cosa} dibujo={c.dibujo} conFoto={c.con_foto} nombre={c.nombre} clase="grande" />
        </div>
        <div className="auto-hero-datos">
          <div className="auto-nombre">
            <div>
              <h1>{c.nombre}</h1>
              <p>{c.cuarto ?? "Sin cuarto"}</p>
            </div>
          </div>
          <dl className="auto-hechos">
            {dato("Costó", c.costo ? <Mascara texto={dinero0(c.costo)} className="num" /> : null, "Sin precio: no suma al total")}
            {dato("Comprado", c.compra_el ? diaMesAnio(c.compra_el) : null)}
            {dato("Tienda", c.tienda)}
            {dato("Modelo", c.modelo)}
            {dato("Serie, termina en", c.serie_termina_en ? (oculto ? <Mascara texto="oculto" /> : <span className="num">{c.serie_termina_en}</span>) : null)}
            {dato("Lo usas desde hace", f.uso?.texto ?? null, "Sin fecha de compra")}
          </dl>
          {escribe && (
            <div className="botones">
              <button type="button" className="boton pri" onClick={() => setAbierto("datos")}>Cambiar datos</button>
              <button type="button" className="boton" onClick={() => setAbierto("cuarto")}>Mover de cuarto</button>
              <button type="button" className="boton" onClick={() => setAbierto("foto")}>{c.con_foto ? "Cambiar la foto" : "Añadir una foto"}</button>
              {tiene && <button type="button" className="boton" onClick={() => setAbierto("salida")}>Ya no la tengo</button>}
            </div>
          )}
        </div>
      </section>

      <div className="doce">
        <section className="hoja" style={{ "--n": 5 } as React.CSSProperties}>
          <h2>Garantía {g.meses ? <span>{mesesTexto(g.meses)}</span> : null}</h2>
          {g.estado === "sin" ? (
            <>
              <p className="gris">Todavía no hay una garantía anotada para esta cosa.</p>
              {f.ligas_propuestas.map((p) => (
                <div key={p.vencimiento} className="propuesta">
                  <p>Ya tienes anotado «{p.concepto}», que vence el {diaMesAnio(p.fecha)}. ¿Es la de esta cosa?</p>
                  {escribe && <button type="button" className="boton" disabled={ocupado} onClick={() => void ligar(p)}>Sí, ligarla</button>}
                </div>
              ))}
              {escribe && f.con_garantias && tiene && <div className="botones al-fondo"><button type="button" className="boton" onClick={() => setAbierto("garantia")}>Añadir la garantía</button></div>}
            </>
          ) : (
            <>
              <p className="cifra">
                {g.estado === "vigente" ? (g.dias === 0 ? "Termina hoy" : <>{g.dias} {g.dias === 1 ? "día" : "días"} <small>hasta el {diaMes(g.hasta!)}</small></>) : g.estado === "vencida" ? <>Venció <small>{enDias(g.dias!)}, el {diaMes(g.hasta!)}</small></> : "Ya la usaste"}
              </p>
              {g.avance !== null && (
                <>
                  <div className="vigencia" role="img" aria-label={`Han pasado ${g.dias_pasados} de ${g.dias_total} días de garantía`}><i style={{ width: `${Math.min(100, g.avance)}%` }} /></div>
                  <p className="eje"><span>{fechaChica(g.desde!)}</span><span>{fechaChica(g.hasta!)}</span></p>
                </>
              )}
              <p style={{ marginTop: 14 }}>{g.estado === "vigente" ? "Si algo falla, es buen momento para pedir la revisión." : g.estado === "vencida" ? "Ya terminó. Guarda el recibo por si te sirve más adelante." : "Quedó anotada como cumplida."}</p>
              {g.estado === "vigente" && g.avisa_el && g.aviso_dias !== null && <p className="chica" style={{ marginTop: 4 }}>Te avisa el {diaMes(g.avisa_el)}, {g.aviso_dias} días antes.</p>}
              <div className="botones al-fondo">
                {g.estado !== "cumplida" && <button type="button" className="boton" onClick={() => setAbierto("usar")}>Usar la garantía</button>}
                {escribe && f.con_garantias && tiene && <button type="button" className="boton" onClick={() => setAbierto("garantia")}>Corregir</button>}
              </div>
            </>
          )}
        </section>

        <section className="hoja" style={{ "--n": 7 } as React.CSSProperties}>
          <h2>Papeles</h2>
          {f.compartida && <p className="chica" style={{ margin: "-6px 0 10px" }}>Los papeles y la serie los ve quien ve esta Casa.</p>}
          <div className="papeles">
            {f.papeles.map((p) => (
              <button key={p.papel} type="button" onClick={() => setAbierto({ verPapel: p.papel })} aria-label={`${p.tipo}: abrir`}>
                {p.con_foto && !oculto ? <img className="papel-foto" src={urlDeFoto(p.papel)} alt="" loading="lazy" /> : <span className="dibujo-papel" aria-hidden="true" dangerouslySetInnerHTML={{ __html: papelSvg(p.tipo, c.nombre, { total: c.costo ? dinero0(c.costo) : null, dia: p.fecha ? fechaChica(p.fecha) : null, tienda: c.tienda }) }} />}
                <span><b>{p.tipo}</b><small>{p.enlace && !p.con_foto ? "Enlace a la página de la marca" : `${hechoFoto(p)}${p.fecha ? `, ${diaMesAnio(p.fecha)}` : ""}`}</small></span>
              </button>
            ))}
            {escribe && tiene && <button type="button" className="nuevo" onClick={() => setAbierto({ papel: f.papeles.some((p) => p.tipo === "Recibo") ? "Manual" : "Recibo" })}>{f.papeles.length ? "Añadir otro papel" : "Añadir el recibo o el manual"}</button>}
          </div>
          {f.papeles.length === 0 && !escribe && <p className="gris">No hay papeles anotados.</p>}
        </section>

        <section className="hoja" style={{ "--n": 7 } as React.CSSProperties}>
          <h2>Lo que le has hecho</h2>
          {f.mantenimiento.length === 0 ? (
            <p className="gris">Todavía no le has anotado nada. Anota un arreglo o liga un quehacer de la casa, como limpiarla o cambiarle el filtro.</p>
          ) : (
            <ul className="renglones">
              {f.mantenimiento.map((m, i) => (
                <li key={m.arreglo ?? `${m.que}-${i}`}>
                  <span className="crece"><b>{m.que}</b><small>{m.costo ? <>Costó <Mascara texto={dinero0(m.costo)} /></> : cadaTexto(m.cada_dias) ? `Toca ${cadaTexto(m.cada_dias)}` : "Sin costo anotado"}</small></span>
                  <span className="der">{diaMes(m.fecha)}{m.sigue && <small>sigue el {diaMes(m.sigue)}</small>}</span>
                </li>
              ))}
            </ul>
          )}
          {escribe && tiene && (
            <div className="botones al-fondo">
              <button type="button" className="boton" onClick={() => setAbierto("arreglo")}>Anotar lo que le hiciste</button>
              {f.con_liga_de_quehaceres && f.quehaceres_sueltos.length > 0 && <button type="button" className="boton" onClick={() => setAbierto("quehacer")}>Ligar un quehacer</button>}
            </div>
          )}
        </section>

        <section className="hoja" style={{ "--n": 5 } as React.CSSProperties}>
          <h2>Lo que te ha costado</h2>
          <p className="cifra"><Mascara texto={dinero0(f.gastado.total)} /></p>
          <p className="chica" style={{ margin: "4px 0 12px" }}>
            {f.gastado.sin_precio ? "Falta lo que costó al comprarla: ponlo para ver el total." : <><Mascara texto={dinero0(f.gastado.compra)} /> al comprarla{Number(f.gastado.arreglos) > 0 && <> y <Mascara texto={dinero0(f.gastado.arreglos)} /> de mantenimiento</>}</>}
          </p>
          {f.por_mes && f.uso && <p className="al-fondo">Son unos <Mascara texto={dinero0(f.por_mes)} /> por cada {f.uso.meses === 1 ? "mes de uso" : <>uno de sus {f.uso.meses} meses</>}.</p>}
        </section>
      </div>
      <p className="pie-pagina">Es lo que costó, no lo que vale hoy.</p>

      {abierto === "datos" && <DialogoDeCosa areaId={areaId} cosa={c} cuartos={f.lista_de_cuartos} compartida={f.compartida} conGarantias={f.con_garantias} alCerrar={cerrar} alTerminar={terminar} />}
      {abierto === "cuarto" && <DialogoDeCuarto areaId={areaId} cosa={c} cuartos={f.lista_de_cuartos} alCerrar={cerrar} alTerminar={terminar} />}
      {abierto === "foto" && <DialogoDeFoto cosa={c} alCerrar={cerrar} alTerminar={terminar} />}
      {abierto === "salida" && <DialogoDeSalida areaId={areaId} cosa={c} alCerrar={cerrar} alTerminar={terminar} alQuitada={() => ir(`/a/${areaId}/casa/inventario`)} />}
      {abierto === "garantia" && <DialogoDeGarantia areaId={areaId} cosa={c} alCerrar={cerrar} alTerminar={terminar} />}
      {abierto === "usar" && <DialogoUsarGarantia ficha={f} oculto={oculto} alCerrar={cerrar} alVerPapel={(p) => setAbierto({ verPapel: p })} />}
      {abierto === "arreglo" && <DialogoDeArreglo areaId={areaId} cosa={c} quehaceres={f.quehaceres_sueltos} alCerrar={cerrar} alTerminar={terminar} />}
      {abierto === "quehacer" && <DialogoLigarQuehacer areaId={areaId} cosa={c} quehaceres={f.quehaceres_sueltos} alCerrar={cerrar} alTerminar={terminar} />}
      {abierto && typeof abierto === "object" && "papel" in abierto && <DialogoDePapel areaId={areaId} cosa={c} tipoInicial={abierto.papel} compartida={f.compartida} alCerrar={cerrar} alTerminar={terminar} />}
      {papelAbierto && <DialogoVerPapel areaId={areaId} papel={papelAbierto} escribe={escribe} oculto={oculto} alCerrar={cerrar} alCambiar={recargar} />}
    </>
  );
}
