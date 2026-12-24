import { type ReactNode, useState } from "react";
import { Copiable } from "../integraciones/Copiable.tsx";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { telefonoActual } from "../lib/telefono.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import "../integraciones/integraciones.css";
import "./paginas.css";
import "./siri.css";

/** Los enlaces de iCloud de cada atajo, ya armados. Vacíos: solo se ven los pasos a mano; con el enlace aparece «Agregar el atajo». */
const ATAJOS = { anota: "", dia: "" };

const FRASES = ["Gasté ochenta pesos en tacos", "Cien pesos de gasolina con Nu", "Agrega leche y dos kilos de tortilla al súper", "Me falta jabón", "Recuérdame pagar el agua mañana", "Tarea comprar foco"];
/** Finanzas, Casa y Proyectos con nivel de datos (lo que el atajo escribe); Salud, solo si se marca y solo para leer. */
const MODULOS = [
  { modulo: "finanzas", texto: "Finanzas", ayuda: "Tus gastos dictados caen en «Por confirmar»." },
  { modulo: "casa", texto: "Casa", ayuda: "Lo que falta para el súper." },
  { modulo: "proyectos", texto: "Proyectos", ayuda: "Tus tareas." },
  { modulo: "salud", texto: "Salud", ayuda: "Solo para que «Mi día» diga tus tomas y citas. No escribe nada." },
] as const;

const primera = (areas: Area[], modulo: string) => areas.find((a) => a.modulo === modulo);

export function Siri() {
  const { areas } = useAreas();
  const [elegidos, setElegidos] = useState<Record<string, boolean>>(() => ({ finanzas: true, casa: true, proyectos: true, salud: false }));
  const [detalle, setDetalle] = useState(false);
  const [llave, setLlave] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function crearLlave() {
    const dadas = MODULOS.flatMap((m) => {
      const a = primera(areas, m.modulo);
      if (!a || !elegidos[m.modulo]) return [];
      return [{ area: a.area, nivel: m.modulo === "salud" || a.nivel === "leer" ? ("leer" as const) : ("datos" as const) }];
    });
    if (!dadas.some((d) => d.nivel === "datos")) return setError("Elige al menos Finanzas, Casa o Proyectos, donde puedas anotar.");
    setOcupado(true);
    setError(null);
    try {
      setLlave((await accion<{ token: string }>("nucleo.crear_llave", { nombre: "iPhone: voz", areas: dadas })).token);
    } catch (e) {
      setError(e instanceof ErrorDeAccion && e.codigo === "repetido" ? "Ya tienes una llave «iPhone: voz». Si la perdiste, bórrala en Integraciones y crea otra aquí." : e instanceof ErrorDeAccion ? e.message : "No se pudo crear la llave.");
    }
    setOcupado(false);
  }

  const origen = location.origin;
  const valorLlave = llave ?? "TU_LLAVE";
  const autorizacion = `Bearer ${valorLlave}`;
  const cuerpoAnota = JSON.stringify({ frase: "TEXTO_DICTADO", motivo: "Siri" }, null, 2);
  const cuerpoDia = JSON.stringify({ detalle }, null, 2);

  if (telefonoActual() !== "iphone")
    return (
      <div className="pagina">
        <Atras a="/yo" nombre="Yo" />
        <h1 className="titulo-pagina">Siri</h1>
        <section className="hoja">
          <p>Siri se conecta desde el iPhone: abre Nodo ahí y entra a Yo › Conectar › Siri.</p>
        </section>
      </div>
    );

  return (
    <div className="pagina">
      <Atras a="/yo" nombre="Yo" />
      <h1 className="titulo-pagina">Siri</h1>
      <div className="siri">
        <section className="hoja">
          <p>Dos atajos para hablarle a Nodo: «Anota en Nodo» apunta un gasto, algo del súper o una tarea, y «Mi día en Nodo» te lee lo de hoy. Lo que dictes con dinero cae en «Por confirmar», nunca directo en tus movimientos, porque la voz se equivoca. Si Nodo duda, no anota nada y te pregunta.</p>
          <h2 className="subtitulo">Frases de ejemplo</h2>
          <ul className="siri-frases">
            {FRASES.map((f) => (
              <li key={f}>«{f}»</li>
            ))}
          </ul>
        </section>

        <section className="hoja">
          <h2 className="subtitulo">1. Una llave para la voz</h2>
          {llave ? (
            <>
              <p>Cópiala ahora: no se vuelve a mostrar.</p>
              <Copiable etiqueta="Tu llave" texto={llave} listo="Llave copiada" />
              <p className="gris">Va sola, sin espacios ni renglones de más. No la compartas ni la dejes ver en una captura.</p>
            </>
          ) : (
            <>
              <fieldset className="siri-areas">
                <legend>A qué llega la llave</legend>
                {MODULOS.map((m) => {
                  const a = primera(areas, m.modulo);
                  return (
                    <label key={m.modulo} className="siri-fila">
                      <input type="checkbox" disabled={!a} checked={Boolean(a) && elegidos[m.modulo]} onChange={(e) => setElegidos({ ...elegidos, [m.modulo]: e.target.checked })} />
                      <span>
                        {m.texto}
                        <small className="gris">{a ? m.ayuda : `Aún no tienes ${m.texto}.`}</small>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
              <button type="button" className="boton pri" disabled={ocupado} onClick={() => void crearLlave()}>
                Crear la llave
              </button>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
        </section>

        <section className="hoja">
          <h2 className="subtitulo">2. Qué tanto dice en voz alta</h2>
          <label className="siri-fila">
            <input type="checkbox" role="switch" checked={detalle} onChange={(e) => setDetalle(e.target.checked)} />
            <span>
              Decir montos y salud en voz alta
              <small className="gris">Apagado, «Mi día» dice «te tocan dos medicinas» y no lee montos ni documentos. Encendido los dice tal cual: cualquiera junto a la bocina puede oírlos. Solo cambia el cuerpo de «Mi día en Nodo».</small>
            </span>
          </label>
        </section>

        <section className="hoja">
          <h2 className="subtitulo">3. «Anota en Nodo»</h2>
          {ATAJOS.anota && (
            <a className="boton pri enlace-boton" href={ATAJOS.anota} target="_blank" rel="noreferrer">
              Agregar el atajo
            </a>
          )}
          <Pasos plegado={Boolean(ATAJOS.anota)}>
            <ol className="pasos">
              <li>En Atajos toca + y ponle nombre «Anota en Nodo». Añade la acción «Dictar texto» (idioma Español).</li>
              <li>Añade «Obtener contenido de URL», pega esta dirección y, en sus opciones, elige el método POST:</li>
            </ol>
            <Copiable etiqueta="Dirección" texto={`${origen}/api/v1/acciones/nucleo.dictar`} listo="Dirección copiada" />
            <ol className="pasos" start={3}>
              <li>
                En «Encabezados» añade <code>Authorization</code> con este valor, tal cual:
              </li>
            </ol>
            <Copiable etiqueta="Valor de Authorization" texto={autorizacion} listo="Valor copiado" />
            <ol className="pasos" start={4}>
              <li>
                En «Cuerpo de la solicitud» elige JSON y añade dos campos de tipo Texto: <code>frase</code>, con la variable «Texto dictado» (donde dice TEXTO_DICTADO), y <code>motivo</code>, con la palabra Siri.
              </li>
            </ol>
            <Copiable etiqueta="Cuerpo" texto={cuerpoAnota} listo="Cuerpo copiado" largo />
            <ol className="pasos" start={5}>
              <li>
                Añade «Obtener valor del diccionario», elige «Valor» para la clave <code>decir</code> y, de entrada, «Contenido de URL».
              </li>
              <li>Añade «Leer texto» (o «Decir texto») con ese valor. Siri te lo dirá en voz alta.</li>
            </ol>
          </Pasos>
        </section>

        <section className="hoja">
          <h2 className="subtitulo">4. «Mi día en Nodo»</h2>
          {ATAJOS.dia && (
            <a className="boton pri enlace-boton" href={ATAJOS.dia} target="_blank" rel="noreferrer">
              Agregar el atajo
            </a>
          )}
          <Pasos plegado={Boolean(ATAJOS.dia)}>
            <ol className="pasos">
              <li>Crea otro atajo, «Mi día en Nodo». Añade «Obtener contenido de URL» con método POST y esta dirección:</li>
            </ol>
            <Copiable etiqueta="Dirección" texto={`${origen}/api/v1/acciones/nucleo.mi_dia_en_voz`} listo="Dirección copiada" />
            <ol className="pasos" start={2}>
              <li>
                En «Encabezados» añade <code>Authorization</code> con el mismo valor de antes, y en el cuerpo elige JSON con este campo, de tipo Booleano: <code>detalle</code>.
              </li>
            </ol>
            <Copiable etiqueta="Cuerpo" texto={cuerpoDia} listo="Cuerpo copiado" largo />
            <ol className="pasos" start={3}>
              <li>
                Añade «Obtener valor del diccionario» para la clave <code>decir</code> y luego «Leer texto».
              </li>
            </ol>
          </Pasos>
          <p className="gris">Para llamarlos con la voz, di «Oye Siri» y el nombre del atajo. Si algo falla, Siri te dice en palabras qué pasó.</p>
        </section>
      </div>
    </div>
  );
}

/** Los pasos a mano: a la vista si no hay atajo listo, plegados si lo hay. */
function Pasos({ plegado, children }: { plegado: boolean; children: ReactNode }) {
  if (!plegado) return <>{children}</>;
  return (
    <details className="telefono-manual">
      <summary>Hacerlo a mano</summary>
      {children}
    </details>
  );
}
