import { useEffect, useRef, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { type Area } from "../marco/areas.tsx";
import { type Conexion, Conectar, type Servicio, resumenDeCorrida } from "../integraciones/Biblioteca.tsx";
import { AvisoDeRetorno, BannerReautorizar, BotonDeAplicacion, BotonOauth, ESTADO, FaltaAplicacion, credencialDe, mensajeDeDesconexion, textoDeDesconexion } from "../integraciones/ConectarOauth.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Seccion } from "./comun.tsx";
import { avisarCambioDeSalud } from "./datos.ts";

const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const SERVICIOS = [
  { id: "hevy", nombre: "Hevy", para: "Tus entrenamientos con sus ejercicios y series, cada 30 minutos" },
  { id: "withings", nombre: "Withings", para: "Tu báscula: cada pesaje y tu composición corporal llegan solos" },
  { id: "fatsecret", nombre: "FatSecret", para: "Tu diario de comidas del día, con calorías y macros" },
];

/** «Conexiones»: los servicios que traen datos a esta área; ves cuándo se sincronizó por última vez y puedes lanzarla a mano. */
export function Conexiones({ area }: { area: Area }) {
  const catalogo = useAccion<{ servicios: Servicio[]; es_operador: boolean }>("nucleo.listar_catalogo_de_apis");
  const conexiones = useAccion<{ conexiones: (Conexion & { area: string | null })[] }>("nucleo.listar_conexiones");
  const { define, escribe } = useNivel(area.area);
  const [conectando, setConectando] = useState<Servicio | null>(null);
  const recargar = () => {
    catalogo.recargar();
    conexiones.recargar();
    avisarCambioDeSalud();
  };
  return (
    <>
      <AvisoDeRetorno />
      <Cargable lectura={catalogo} que="los servicios">
        {({ servicios, es_operador }) => (
          <Cargable lectura={conexiones} que="tus conexiones">
            {({ conexiones: lista }) => {
              // con solo OAuth, sin la aplicación registrada y sin ser operador no hay nada que hacer: no se muestra
              const disponible = (id: string) => {
                const s = servicios.find((x) => x.id === id);
                return !!s && (es_operador || s.autorizacion !== "oauth" || s.oauth?.configurada === true || lista.some((c) => c.conector === id && c.area === area.area));
              };
              if (!SERVICIOS.some((d) => disponible(d.id))) return <p className="gris">Este servidor aún no tiene conexiones para Salud.</p>;
              return (
              <>
                {SERVICIOS.map((def) => {
                  const servicio = servicios.find((s) => s.id === def.id);
                  if (!servicio || !disponible(def.id)) return null;
                  const mias = lista.filter((c) => c.conector === def.id);
                  const aqui = mias.filter((c) => c.area === area.area);
                  const otras = mias.filter((c) => c.area !== area.area);
                  const oauth = servicio.oauth?.configurada === true;
                  return (
                    <Seccion key={def.id} titulo={def.nombre}>
                      <p>{def.para}.</p>
                      {aqui.map((c) => (
                        <Fila key={c.conexion} c={c} servicio={servicio} area={area.area} alCambiar={recargar} puede={escribe} />
                      ))}
                      {otras.map((c) => (
                        <p key={c.conexion} className="gris">
                          Ya tienes {def.nombre} conectada a otra área ({c.area_nombre ?? "que no ves"}). Desconéctala desde «Integraciones» si quieres traer tus datos aquí.
                        </p>
                      ))}
                      {aqui.length === 0 &&
                        (escribe ? (
                          <>
                            {es_operador && servicio.oauth && !oauth && <FaltaAplicacion servicio={servicio} esOperador={es_operador} alCambiar={recargar} />}
                            <div className="sal-conectar">
                              {oauth && <BotonOauth etiqueta={`Conectar con ${def.nombre}`} conector={def.id} area={area.area} volver={`/a/${area.area}/salud/conexiones`} />}
                              {servicio.autorizacion !== "oauth" && (
                                <>
                                  <button type="button" className="boton" onClick={() => setConectando(servicio)}>
                                    Conectar con una llave
                                  </button>
                                  <small className="gris">Se guarda cifrada y no se vuelve a mostrar.</small>
                                </>
                              )}
                              {oauth && es_operador && <BotonDeAplicacion servicio={servicio} alCambiar={recargar} />}
                            </div>
                          </>
                        ) : (
                          <p className="gris">Quien puede escribir en el área puede conectar {def.nombre}.</p>
                        ))}
                    </Seccion>
                  );
                })}
              </>
              );
            }}
          </Cargable>
        )}
      </Cargable>
      {define && <small className="gris">Las demás opciones de una conexión (nombre, agentes, usos) están en «Integraciones».</small>}
      {conectando && <Conectar servicio={conectando} onCerrar={() => setConectando(null)} alConectar={recargar} areaInicial={area.area} />}
    </>
  );
}

function Fila({ c, servicio, area, alCambiar, puede }: { c: Conexion; servicio: Servicio; area: string; alCambiar: () => void; puede: boolean }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [desconectando, setDesconectando] = useState(false);
  const [prueba, setPrueba] = useState<{ ok: boolean; mensaje: string } | null>(null);
  const antes = useRef(c.ultima_sync);
  const espera = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(espera.current), []);
  // tras pedir la sincronización se vuelve a mirar unos segundos: la corrida la hace el servidor aparte
  const [mirando, setMirando] = useState(0);
  useEffect(() => {
    if (!mirando) return;
    espera.current = window.setTimeout(() => {
      alCambiar();
      setMirando((n) => (c.ultima_sync !== antes.current || n >= 6 ? 0 : n + 1));
    }, 4000);
    return () => clearTimeout(espera.current);
    // alCambiar cambia en cada vuelta y no debe reiniciar la espera
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mirando, c.ultima_sync]);

  const reautorizar = c.estado === "reautorizar";
  const volver = `/a/${area}/salud/conexiones`;

  async function sincronizar() {
    setOcupado(true);
    try {
      antes.current = c.ultima_sync;
      await accion("nucleo.sincronizar_ahora", { conexion: c.conexion });
      avisar("Se pidió la sincronización: los datos nuevos llegan en un momento");
      setMirando(1);
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo pedir la sincronización.");
    }
    setOcupado(false);
  }
  async function probar() {
    setOcupado(true);
    setPrueba(null);
    try {
      setPrueba(await accion<{ ok: boolean; mensaje: string }>("nucleo.probar_conexion", { conexion: c.conexion }));
      alCambiar();
    } catch (e) {
      setPrueba({ ok: false, mensaje: e instanceof ErrorDeAccion ? e.message : "No se pudo probar." });
    }
    setOcupado(false);
  }
  async function desconectar() {
    setDesconectando(false);
    setOcupado(true);
    try {
      const r = await accion<{ revocada: boolean | null }>("nucleo.desconectar_conexion", { conexion: c.conexion });
      alCambiar();
      avisar(mensajeDeDesconexion(c, r.revocada));
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo desconectar.");
    }
    setOcupado(false);
  }
  return (
    <div className="sal-conexion" data-estado={c.estado}>
      <div className="sal-conexion-cab">
        <strong>{c.nombre}</strong>
        {c.estado !== "activa" && <span className="sal-estado">{ESTADO[c.estado]}</span>}
      </div>
      {reautorizar && puede && <BannerReautorizar c={c} volver={volver} />}
      <p className="gris">{credencialDe(c)}</p>
      <p className="gris">{c.ultima_sync ? `Última sincronización: ${fechaHora(c.ultima_sync)}.` : "Aún no sincroniza: la primera corrida llega en unos minutos, o lánzala ahora."}</p>
      {c.ultima_corrida && <p className="gris">{resumenDeCorrida(c.ultima_corrida)}.</p>}
      {c.ultimo_error && (
        <p className="error-formulario" role="alert">
          Último error: {c.ultimo_error}
        </p>
      )}
      {prueba && (
        <p className={`api-resultado${prueba.ok ? "" : " falla"}`} role="status">
          {prueba.mensaje}
        </p>
      )}
      {puede && (
        <>
          <div className="sal-fila-botones">
            <button type="button" className="boton pri" disabled={ocupado || mirando > 0 || reautorizar} onClick={() => void sincronizar()}>
              {mirando > 0 ? "Sincronizando…" : "Sincronizar ahora"}
            </button>
            <button type="button" className="boton" disabled={ocupado} onClick={() => void probar()}>
              Probar
            </button>
            <button type="button" className="boton" disabled={ocupado} onClick={() => setDesconectando(true)}>
              Desconectar
            </button>
          </div>
          {reautorizar && <small className="gris">«Sincronizar ahora» está apagado: vuelve a autorizar la conexión primero.</small>}
          {c.credencial === "llave" && servicio.autorizacion === "ambas" && servicio.oauth?.configurada && (
            <div className="sal-conectar">
              <BotonOauth etiqueta={`Pasar a iniciar sesión con ${servicio.nombre}`} secundario conector={c.conector} conexion={c.conexion} volver={volver} />
              <small className="gris">Lo que ya trajo no se duplica: la conexión sigue siendo la misma.</small>
            </div>
          )}
        </>
      )}
      <Confirmar abierto={desconectando} titulo={`Desconectar ${servicio.nombre}`} texto={textoDeDesconexion(c)} accion="Desconectar" ocupado={ocupado} onCerrar={() => setDesconectando(false)} onConfirmar={() => void desconectar()} />
    </div>
  );
}
