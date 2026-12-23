import { cargadorScriptable } from "@nodo/blocks/cliente";
import { type FormEvent, useEffect, useState } from "react";
import { useAreas } from "../marco/areas.tsx";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Copiable, useCopiar } from "./Copiable.tsx";
import { Qr } from "./Qr.tsx";
import { EliminarFuerte } from "./Eliminar.tsx";
import { Pagina } from "./Pagina.tsx";
import { type Creado, GaleriaDeWidgets, SIETE } from "./WidgetsGaleria.tsx";

interface Widget {
  widget: string;
  nombre: string;
  prefijo: string;
  area: string | null;
  tablero: string | null;
  bloque: string | null;
  clase: string | null;
  con_importes: boolean;
  con_medicinas: boolean;
  bloque_existe: boolean;
  estado: "vigente" | "caducado" | "revocado";
  creado: string;
  caduca: string | null;
  ultimo_uso: string | null;
  usos: number;
}
interface Bloque {
  id: string;
  tipo: string;
  opciones: { titulo?: string };
}

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });
const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Las fórmulas de KWGT para un enlace. La sintaxis `wg(url, json, ruta)` sale de la documentación de Kustom;
 * lo marcado «por confirmar» no se ha probado en un teléfono.
 */
export function InstruccionesKwgt({ url }: { url: string }) {
  const json = `${url}.json`;
  const f = (ruta: string) => `$wg("${json}", json, "${ruta}")$`;
  return (
    <div className="instrucciones">
      <h3>En Android, con KWGT</h3>
      <p className="gris">Necesitas KWGT (la versión Pro para poner el widget en la pantalla). Cada fórmula se pega en un elemento de texto: Texto, Formula, y ahí el contenido.</p>
      <ol className="pasos">
        <li>En la pantalla de inicio añade un widget de KWGT y ábrelo para editarlo.</li>
        <li>Para <strong>una cifra</strong>, añade un elemento de texto y pega:</li>
      </ol>
      <Copiable etiqueta="Cifra" texto={f(".principal")} listo="Fórmula copiada" />
      <p className="gris">Para el título, <code>{f(".nombre")}</code>.</p>
      <ol className="pasos" start={3}>
        <li>
          Para una <strong>lista corta</strong>, un elemento de texto por renglón: cambia el número entre corchetes, de 1 en adelante (el 0 es el título). Por confirmar en el teléfono: que los índices <code>[n]</code> funcionen en la ruta.
        </li>
      </ol>
      <Copiable etiqueta="Renglón 1 de la lista" texto={f(".lineas[1]")} listo="Fórmula copiada" />
      <ol className="pasos" start={4}>
        <li>
          Para un <strong>progreso</strong>, usa un elemento de barra de progreso con este valor de 0 a 100 (por confirmar en el teléfono el nombre del elemento y su campo de valor):
        </li>
      </ol>
      <Copiable etiqueta="Porcentaje" texto={f(".porcentaje")} listo="Fórmula copiada" />
      <p className="gris">
        Se actualiza cuando KWGT lo decide: sus propios widgets suelen leer cada 10 a 50 minutos según los foros de Kustom, y Nodo responde con una caché de 1 minuto. Para fijar un ritmo, crea en KWGT un Flow con disparador cron y una acción «Web Get» (receta oficial de Kustom). Quien tenga este enlace ve lo que el widget muestra: no lo compartas. Un widget con cifras de dinero en la pantalla de bloqueo lo puede ver cualquiera.
      </p>
    </div>
  );
}

/** Scriptable en el iPhone. Las API de Scriptable salen de su documentación (scriptable.app/docs); lo marcado «por confirmar» no se ha visto en un teléfono. */
export function InstruccionesIphone({ url, nodo = false }: { url: string; nodo?: boolean }) {
  const [dinero, setDinero] = useState(false);
  const parametro = dinero && !nodo ? `${url}.json bloqueo` : `${url}.json`;
  return (
    <div className="instrucciones">
      <h3>En el iPhone, con Scriptable</h3>
      <p className="gris">Scriptable es gratis en la App Store. Se instala una sola vez y el widget se actualiza solo: el cargador baja de Nodo la versión vigente.</p>
      <ol className="pasos">
        <li>Instala <strong>Scriptable</strong> desde la App Store y ábrelo.</li>
        <li>Toca <strong>+</strong> arriba a la derecha para crear un script, pega este cargador y ponle de nombre «Nodo» (toca el título de arriba). Sale igual para todos tus widgets: no lleva ningún enlace.</li>
      </ol>
      <Copiable etiqueta="Cargador para Scriptable" texto={cargadorScriptable(location.origin)} listo="Cargador copiado" largo />
      <ol className="pasos" start={3}>
        <li>En la pantalla de inicio, mantén pulsado un espacio vacío, toca <strong>+</strong>, busca Scriptable, elige el tamaño (chico, mediano o grande) y <strong>Añadir widget</strong>.</li>
        <li>Mantén pulsado el widget y toca <strong>Editar widget</strong>. En <em>Script</em> elige «Nodo» y en <em>Parameter</em> pega el enlace de este widget (el de abajo). Un mismo script sirve para todos tus widgets: cada uno lleva el suyo.</li>
      </ol>
      {nodo ? (
        <p className="gris">En la pantalla de bloqueo este widget nunca muestra importes ni nombres de medicinas: el servidor no los manda, digan lo que digan las casillas.</p>
      ) : (
        <label className="casilla">
          <input type="checkbox" checked={dinero} onChange={(e) => setDinero(e.target.checked)} />
          <span>Mostrar cifras de dinero en la pantalla de bloqueo</span>
        </label>
      )}
      <Copiable etiqueta="Enlace para «Parameter»" texto={parametro} listo="Enlace copiado" />
      <ol className="pasos" start={5}>
        <li>
          Pantalla de bloqueo: mantén pulsada la pantalla de bloqueo, toca <strong>Personalizar</strong>, la zona de widgets, elige Scriptable (circular, rectangular o en línea) y, al tocar el widget añadido, pon el mismo script y el mismo enlace.
        </li>
      </ol>
      <p className="gris">
        Al tocar el widget se abre este tablero en Nodo en Safari (el toque lo fija el script; por confirmar en el teléfono que no pida abrir el editor). Sin conexión muestra el último dato guardado y lo dice. En la pantalla de bloqueo las cifras de dinero salen ocultas salvo que marques la casilla de arriba: cualquiera puede ver esa pantalla. Quien tenga el enlace ve lo que el widget muestra; si se pierde, revócalo. iOS decide cuándo actualiza (de 15 a 60 minutos en la práctica) y los colores siguen el modo claro u oscuro (por confirmar en el teléfono que cambien al instante).
      </p>
    </div>
  );
}

/** El calendario suscrito de un bloque de calendario. */
export function InstruccionesCalendario({ url }: { url: string }) {
  const ics = `${url}.ics`;
  return (
    <div className="instrucciones">
      <h3>Como calendario suscrito</h3>
      <p className="gris">Solo para bloques de calendario («lo que vence»): cada fecha sale como un evento de todo el día, sin alarmas. Se actualiza solo y no se duplica.</p>
      <Copiable etiqueta="Dirección del calendario" texto={ics} listo="Dirección copiada" />
      <ol className="pasos">
        <li>
          <strong>iPhone</strong>: en el teléfono, toca <a href={ics.replace(/^https?:/, "webcal:")}>Suscribirme desde el iPhone</a>; o ve a Ajustes, Calendario, Cuentas, Añadir cuenta, Otra, Añadir calendario suscrito, y pega la dirección. Cada cuánto lo revisa iOS no consta en su documentación (por confirmar).
        </li>
        <li>
          <strong>Android</strong>: en Google Calendar desde un navegador de la computadora, toca <strong>+</strong> junto a «Otros calendarios», <strong>Desde URL</strong> y pega la dirección; luego aparece en la app del teléfono. Google tarda en refrescar los calendarios por URL (por confirmar cuánto); la app del teléfono no permite añadir una URL (por confirmar).
        </li>
      </ol>
    </div>
  );
}

function NuevoWidget({ abierto, onCerrar, alCrear }: { abierto: boolean; onCerrar: () => void; alCrear: (w: { nombre: string; url: string; tipo: string }) => void }) {
  const { areas } = useAreas();
  const [area, setArea] = useState("");
  const [tablero, setTablero] = useState("");
  const [bloque, setBloque] = useState("");
  const [nombre, setNombre] = useState("");
  const [dias, setDias] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const tableros = useAccion<{ tableros: { tablero: string; nombre: string }[] }>(area ? "nucleo.listar_tableros" : null, { area });
  const vista = useAccion<{ definicion: { bloques: Bloque[] } }>(tablero ? "nucleo.ver_tablero" : null, { tablero });
  const opciones = tableros.datos?.tableros ?? [];
  const bloques = vista.datos?.definicion.bloques ?? [];

  useEffect(() => {
    setTablero(opciones[0]?.tablero ?? "");
  }, [tableros.datos]);
  useEffect(() => {
    setBloque(bloques[0]?.id ?? "");
  }, [vista.datos]);

  async function crear(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ nombre: string; direcciones: { json: string } }>("nucleo.crear_widget", {
        tablero,
        bloque,
        ...(nombre.trim() ? { nombre: nombre.trim() } : {}),
        ...(Number(dias) > 0 ? { dias: Number(dias) } : {}),
      });
      setNombre("");
      setDias("");
      alCrear({ nombre: r.nombre, url: location.origin + r.direcciones.json.replace(/\.json$/, ""), tipo: bloques.find((b) => b.id === bloque)?.tipo ?? "" });
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo crear el widget.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Nuevo widget">
      <form className="formulario" onSubmit={crear} noValidate>
        <Selector etiqueta="Área" value={area} onChange={(e) => setArea(e.target.value)} ayuda={areas.length === 0 ? "Aún no tienes áreas: crea una desde Inicio." : undefined}>
          <option value="">Elige un área</option>
          {areas.map((a) => (
            <option key={a.area} value={a.area}>
              {a.nombre} · {a.espacio}
            </option>
          ))}
        </Selector>
        {area && (
          <Selector etiqueta="Tablero" value={tablero} onChange={(e) => setTablero(e.target.value)} disabled={opciones.length === 0} error={tableros.error?.message}>
            {opciones.length === 0 && <option value="">{tableros.cargando ? "Cargando tableros…" : tableros.error ? "No se pudieron cargar" : "Esta área no tiene tableros"}</option>}
            {opciones.map((t) => (
              <option key={t.tablero} value={t.tablero}>
                {t.nombre}
              </option>
            ))}
          </Selector>
        )}
        {tablero && (
          <Selector etiqueta="Bloque" value={bloque} onChange={(e) => setBloque(e.target.value)} disabled={bloques.length === 0} error={vista.error?.message}>
            {bloques.length === 0 && <option value="">{vista.cargando ? "Cargando bloques…" : vista.error ? "No se pudieron cargar" : "Este tablero no tiene bloques"}</option>}
            {bloques.map((b) => (
              <option key={b.id} value={b.id}>
                {b.opciones.titulo ?? b.id} ({b.tipo})
              </option>
            ))}
          </Selector>
        )}
        <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={60} ayuda="Opcional: sin él, el título del bloque." />
        <Campo etiqueta="Días que vale" type="number" min={1} max={3650} value={dias} onChange={(e) => setDias(e.target.value)} ayuda="Opcional: sin él no caduca y lo revocas cuando quieras." />
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado || !tablero || !bloque}>
            Crear widget
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

function PanelWidgets({ creado }: { creado: Creado | null }) {
  const lista = useAccion<{ widgets: Widget[] }>("nucleo.listar_widgets");
  const copiar = useCopiar();
  const avisar = useAviso();
  const [abierto, setAbierto] = useState(false);
  const [nuevo, setNuevo] = useState<{ nombre: string; url: string; tipo: string; nodo?: boolean } | null>(null);
  useEffect(() => {
    if (creado) {
      setNuevo({ nombre: creado.nombre, url: creado.url, tipo: "", nodo: true });
      lista.recargar();
    }
  }, [creado]);
  const [ver, setVer] = useState<"iphone" | "kwgt" | "calendario" | null>(null);
  const [revocando, setRevocando] = useState<Widget | null>(null);
  const [eliminando, setEliminando] = useState<Widget | null>(null);
  const [ocultarRevocados, setOcultarRevocados] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  async function eliminar(w: Widget) {
    await accion("nucleo.eliminar_widget", { widget: w.widget });
    setEliminando(null);
    lista.recargar();
    avisar(`«${w.nombre}» eliminado`);
  }

  async function revocar(w: Widget) {
    setRevocando(null);
    setOcupado(true);
    try {
      await accion("nucleo.revocar_widget", { widget: w.widget });
      lista.recargar();
      avisar("Widget revocado");
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo revocar el widget.");
    }
    setOcupado(false);
  }

  return (
    <>
      <p className="gris">Muestra ese bloque y nada más, y no sirve en la API ni en MCP. Se pide como <code>.json</code> (datos), <code>.txt</code> (texto listo para pintar) o, en bloques de calendario, <code>.ics</code> (calendario suscrito).</p>
      <div className="pie-hoja arriba">
        <button type="button" className="boton pri" onClick={() => setAbierto(true)}>
          Nuevo widget
        </button>
        {(["iphone", "kwgt", "calendario"] as const).map((p) => (
          <button key={p} type="button" className="boton" aria-expanded={ver === p} onClick={() => setVer(ver === p ? null : p)}>
            {ver === p ? "Ocultar instrucciones" : { iphone: "Instrucciones para iPhone", kwgt: "Instrucciones para KWGT", calendario: "Calendario suscrito" }[p]}
          </button>
        ))}
      </div>
      {ver === "iphone" && <InstruccionesIphone url={`${location.origin}/w/TU_ENLACE`} />}
      {ver === "kwgt" && <InstruccionesKwgt url={`${location.origin}/w/TU_ENLACE`} />}
      {ver === "calendario" && <InstruccionesCalendario url={`${location.origin}/w/TU_ENLACE`} />}
      {nuevo && (
        <div className="enlace-nuevo" role="status">
          <Campo etiqueta={`Enlace «${nuevo.nombre}»`} readOnly value={`${nuevo.url}.json`} onFocus={(e) => e.currentTarget.select()} ayuda={`Cópialo ahora: no se volverá a mostrar. Quien lo tenga ve ${nuevo.nodo ? "ese widget" : "ese bloque"}; si se pierde, revócalo.`} />
          <div className="acciones">
            <button type="button" className="boton pri" onClick={() => copiar(`${nuevo.url}.json`, "Enlace .json copiado")}>
              Copiar .json
            </button>
            {!nuevo.nodo && (
              <button type="button" className="boton" onClick={() => copiar(`${nuevo.url}.txt`, "Enlace .txt copiado")}>
                Copiar .txt
              </button>
            )}
            <button type="button" className="boton" onClick={() => setNuevo(null)}>
              Ya lo guardé
            </button>
          </div>
          <div className="instrucciones">
            <h3>Pásalo al teléfono</h3>
            <Qr texto={`${nuevo.url}.json`} />
            <p className="gris">Escanéalo con la cámara del teléfono y copia el enlace que aparece. Quien lo escanee ve lo mismo que el widget; no lo compartas.</p>
          </div>
          <InstruccionesIphone url={nuevo.url} nodo={nuevo.nodo ?? false} />
          {nuevo.tipo === "calendario" && <InstruccionesCalendario url={nuevo.url} />}
          {!nuevo.nodo && <InstruccionesKwgt url={nuevo.url} />}
        </div>
      )}
      <Cargable lectura={lista} que="los widgets">
        {({ widgets: todos }) => {
          const revocados = todos.filter((w) => w.estado === "revocado").length;
          const widgets = ocultarRevocados ? todos.filter((w) => w.estado !== "revocado") : todos;
          return todos.length === 0 ? (
            <Vacio titulo="Aún no tienes enlaces">
              <p>Elige uno de los siete de arriba, o crea uno de un bloque de un tablero.</p>
            </Vacio>
          ) : (
            <>
              {revocados > 0 && (
                <label className="interruptor filtro-revocadas">
                  <input type="checkbox" role="switch" checked={ocultarRevocados} onChange={(e) => setOcultarRevocados(e.target.checked)} />
                  <span>Ocultar los revocados ({revocados})</span>
                </label>
              )}
            <ul className="filas">
              {widgets.map((w) => (
                <li key={w.widget} className="fila fila-miembro">
                  <div className="crece">
                    <div>
                      {w.nombre} {w.estado === "caducado" && <span className="etiqueta caducada">Caducado</span>}
                      {w.estado === "revocado" && <span className="etiqueta revocada">Revocado</span>}
                      {!w.bloque_existe && <span className="etiqueta caducada">Bloque borrado</span>}
                    </div>
                    <div className="gris detalle">
                      <code>{w.prefijo}…</code> · {w.area ?? "Área que ya no ves"} · {w.clase ? `${SIETE.find((x) => x.clase === w.clase)?.nombre ?? w.clase}${w.con_importes ? " · con importes" : ""}${w.con_medicinas ? " · con medicinas" : ""}` : `${w.tablero ?? "tablero"} · ${w.bloque}`}
                    </div>
                    <div className="gris detalle">
                      Creado el {fecha(w.creado)} · {w.ultimo_uso ? `último uso ${fechaHora(w.ultimo_uso)}` : "sin usar"}
                      {w.caduca ? ` · caduca el ${fecha(w.caduca)}` : ""}
                    </div>
                  </div>
                  <div className="acciones-fila">
                    {w.estado !== "revocado" && (
                      <button type="button" className="boton" disabled={ocupado} onClick={() => setRevocando(w)} aria-label={`Revocar «${w.nombre}»`}>
                        Revocar
                      </button>
                    )}
                    <button type="button" className="boton peligro-suave" disabled={ocupado} onClick={() => setEliminando(w)} aria-label={`Eliminar «${w.nombre}»`}>
                      Eliminar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            </>
          );
        }}
      </Cargable>
      <NuevoWidget
        abierto={abierto}
        onCerrar={() => setAbierto(false)}
        alCrear={(w) => {
          setAbierto(false);
          setNuevo(w);
          lista.recargar();
        }}
      />
      <EliminarFuerte
        abierto={!!eliminando}
        nombre={eliminando?.nombre ?? ""}
        titulo={eliminando ? `Eliminar el widget «${eliminando.nombre}»` : ""}
        borra={["El enlace y su permiso de lectura: lo que lo use dejará de mostrar datos.", "La fila en esta lista."]}
        conserva={["El tablero, el bloque y todos sus datos."]}
        boton="Eliminar para siempre"
        onCerrar={() => setEliminando(null)}
        onConfirmar={() => (eliminando ? eliminar(eliminando) : Promise.resolve())}
      />
      <Confirmar
        abierto={!!revocando}
        titulo="Revocar widget"
        texto={`«${revocando?.nombre ?? ""}» dejará de mostrar datos al instante, para siempre. Tendrás que crear otro enlace y ponerlo de nuevo en el widget.`}
        accion="Revocar"
        ocupado={ocupado}
        onCerrar={() => setRevocando(null)}
        onConfirmar={() => revocando && void revocar(revocando)}
      />
    </>
  );
}

export function PaginaWidgets() {
  const [creado, setCreado] = useState<Creado | null>(null);
  return (
    <Pagina titulo="Widgets">
      <GaleriaDeWidgets alCrear={setCreado} />
      <section className="hoja" aria-labelledby="int-widgets">
        <h2 id="int-widgets">Tus enlaces</h2>
        <p className="gris">Un enlace de solo lectura por widget o por bloque, para pintarlo en el teléfono o el escritorio, sin dar acceso a nada más.</p>
        <PanelWidgets creado={creado} />
      </section>
    </Pagina>
  );
}
