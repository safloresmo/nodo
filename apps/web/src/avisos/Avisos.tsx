import { useEffect, useState } from "react";
import { accion, useAccion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { type ListaDeAvisos, activarAvisos, admitePush, esIOS, estaInstalada, huellaDe, quitarEsteDispositivo, registrarSuscripcion, situacion, suscripcionActual } from "./push.ts";
import "./avisos.css";

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });
const mensaje = (e: unknown) => (e instanceof Error ? e.message : "No se pudo completar.");

/** «Avisos» en «Yo»: activar los avisos en este dispositivo, ver y quitar dispositivos, elegir cuáles y a qué hora. */
export function Avisos() {
  const lista = useAccion<ListaDeAvisos>("nucleo.listar_dispositivos");
  const avisar = useAviso();
  const [mia, setMia] = useState<string | null>(null);
  const [permiso, setPermiso] = useState<NotificationPermission | "no_hay">(() => ("Notification" in window ? Notification.permission : "no_hay"));
  const [hora, setHora] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const datos = lista.datos;

  // la huella de la suscripción de este navegador; si el servidor no la tiene (o está apagada), se vuelve a registrar sola
  useEffect(() => {
    if (!datos?.clave) return;
    let vigente = true;
    void suscripcionActual().then(async (sub) => {
      if (!vigente) return;
      if (!sub) return setMia(null);
      const huella = await huellaDe(sub.endpoint);
      setMia(huella);
      const en = datos.dispositivos.find((d) => d.huella === huella);
      if ((!en || !en.activo) && Notification.permission === "granted") {
        await registrarSuscripcion(sub).catch(() => {});
        if (vigente) lista.recargar();
      }
    });
    return () => {
      vigente = false;
    };
    // solo cuando llegan datos nuevos del servidor
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datos]);

  async function hacer(que: () => Promise<unknown>, listo?: string) {
    setOcupado(true);
    setError(null);
    try {
      await que();
      if (listo) avisar(listo);
      lista.recargar();
    } catch (e) {
      setError(mensaje(e));
    } finally {
      setPermiso("Notification" in window ? Notification.permission : "no_hay");
      setOcupado(false);
    }
  }

  if (lista.error) return <section className="hoja"><h2>Avisos</h2><ErrorCarga que="tus avisos" error={lista.error} reintentar={lista.recargar} /></section>;
  if (!datos) return <section className="hoja"><h2>Avisos</h2><Cargando que="tus avisos" /></section>;

  if (!datos.clave) return null; // el servidor no tiene los avisos configurados
  const ios = esIOS();
  const sit = situacion({ clave: datos.clave, ios, instalada: estaInstalada(), admite: admitePush(), permiso, suscrito: !!mia && datos.dispositivos.some((d) => d.huella === mia && d.activo) });
  const { ajustes } = datos;
  const ajustar = (cambio: Record<string, unknown>, listo: string) => hacer(() => accion("nucleo.ajustar_avisos", cambio), listo);
  const apagado = (id: string) => ajustes.apagados.includes(id);
  const alternar = (id: string) => ajustar({ apagados: apagado(id) ? ajustes.apagados.filter((t) => t !== id) : [...ajustes.apagados, id] }, "Preferencias guardadas");

  return (
    <section className="hoja avisos">
      <h2>Avisos</h2>
      {sit === "sin_servidor" && <p className="gris">Este servidor no tiene los avisos configurados.</p>}
      {sit === "no_admite" && <p className="gris">Este navegador no admite avisos.</p>}
      {sit === "instalar" && (
        <div className="estado">
          <p>En el iPhone los avisos solo funcionan con Nodo instalada en la pantalla de inicio (iOS 16.4 o más reciente).</p>
          <ol className="pasos">
            <li>En Safari, toca Compartir y elige «Añadir a pantalla de inicio».</li>
            <li>Abre Nodo desde su icono nuevo.</li>
            <li>Vuelve a «Yo» y activa los avisos.</li>
          </ol>
        </div>
      )}
      {sit === "bloqueado" && <p className="gris">Bloqueaste los avisos para Nodo. Cámbialo en Ajustes del teléfono, en Notificaciones, o en los permisos del sitio, y vuelve aquí.</p>}
      {sit === "apagado" && datos.clave && (
        <>
          <p className="gris">Recibe en este dispositivo el resumen de la mañana y lo que vence. Por omisión no llevan cifras en la pantalla bloqueada.</p>
          <div className="pie-hoja">
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void hacer(() => activarAvisos(datos.clave!), "Avisos activados en este dispositivo")}>
              Activar avisos en este dispositivo
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}

      {datos.dispositivos.length > 0 && (
        <ul className="filas">
          {datos.dispositivos.map((d) => (
            <li key={d.dispositivo} className="fila fila-aviso">
              <span className="crece">
                {d.etiqueta ?? "Dispositivo"}
                {d.huella === mia && " · este"}
                <small className="gris bloque">
                  Desde {fecha(d.desde)}
                  {d.ultimo_aviso ? ` · último aviso ${fecha(d.ultimo_aviso)}` : " · sin avisos todavía"}
                  {!d.activo && " · dejó de responder: actívalo otra vez desde ese dispositivo"}
                </small>
              </span>
              <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(() => (d.huella === mia ? quitarEsteDispositivo() : accion("nucleo.quitar_dispositivo", { dispositivo: d.dispositivo })), "Dispositivo quitado")}>
                Quitar
              </button>
            </li>
          ))}
        </ul>
      )}

      {datos.dispositivos.length > 0 && (
        <>
          <form
            className="formulario avisos-hora"
            onSubmit={(e) => {
              e.preventDefault();
              if (hora) void ajustar({ hora }, "Hora guardada").then(() => setHora(null));
            }}
          >
            <Campo etiqueta="Hora del resumen de la mañana" type="time" value={hora ?? ajustes.hora} onChange={(e) => setHora(e.target.value)} ayuda="En tu zona horaria." />
            <button type="submit" className="boton" disabled={ocupado || !hora || hora === ajustes.hora}>
              Guardar hora
            </button>
          </form>
          <fieldset className="avisos-tipos">
            <legend>Qué avisos quieres</legend>
            {datos.tipos.map((t) => (
              <label key={t.id} className="avisos-casilla">
                <input type="checkbox" checked={!apagado(t.id)} disabled={ocupado} onChange={() => void alternar(t.id)} />
                <span>{t.nombre}</span>
              </label>
            ))}
            <label className="avisos-casilla">
              <input type="checkbox" checked={ajustes.con_nombres} disabled={ocupado} onChange={(e) => void ajustar({ con_nombres: e.target.checked }, "Preferencias guardadas")} />
              <span>
                Mostrar nombres en el aviso
                <small className="gris bloque">Apagado, la pantalla bloqueada solo dice cuántos y de qué tipo («Hoy vencen 2 citas»); los nombres los ves al abrir Nodo.</small>
              </span>
            </label>
            <label className="avisos-casilla">
              <input type="checkbox" checked={ajustes.con_montos} disabled={ocupado} onChange={(e) => void ajustar({ con_montos: e.target.checked }, "Preferencias guardadas")} />
              <span>
                Mostrar montos en el aviso
                <small className="gris bloque">Apagado, la pantalla bloqueada no enseña cifras; las ves al abrir Nodo.</small>
              </span>
            </label>
          </fieldset>
          <div className="pie-hoja">
            <button
              type="button"
              className="boton"
              disabled={ocupado}
              onClick={() =>
                void hacer(async () => {
                  const r = await accion<{ dispositivos: number }>("nucleo.probar_aviso");
                  avisar(r.dispositivos === 1 ? "Aviso de prueba en camino" : `Aviso de prueba en camino a ${r.dispositivos} dispositivos`);
                })
              }
            >
              Enviar un aviso de prueba
            </button>
          </div>
        </>
      )}
    </section>
  );
}

