import { type ReactNode, useState } from "react";
import { Copiable } from "../integraciones/Copiable.tsx";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { telefonoActual } from "../lib/telefono.ts";
import { useAreas } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import "../integraciones/integraciones.css";
import "./paginas.css";
import "./siri.css";

/** El enlace de iCloud del atajo, ya armado. Vacío: solo se ven los pasos a mano; con el enlace aparece «Agregar el atajo». */
const ATAJO = "";

const MUESTRAS = [
  "Pasos: del día de ayer, sumar.",
  "Energía activa: del día de ayer, sumar.",
  "Frecuencia cardiaca en reposo: del día de ayer, la última.",
  "Variabilidad de la frecuencia cardiaca: del día de ayer, promedio.",
  "VO₂ máx: la última.",
  "Análisis del sueño: de anoche, solo «Dormido», sumar la duración en horas.",
];

export function AppleSalud() {
  const { areas } = useAreas();
  const salud = areas.find((a) => a.modulo === "salud");
  const [llave, setLlave] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function crearLlave() {
    if (!salud) return;
    setOcupado(true);
    setError(null);
    try {
      setLlave((await accion<{ token: string }>("nucleo.crear_llave", { nombre: "iPhone: Apple Salud", areas: [{ area: salud.area, nivel: "datos" }] })).token);
    } catch (e) {
      setError(e instanceof ErrorDeAccion && e.codigo === "repetido" ? "Ya tienes una llave «iPhone: Apple Salud». Si la perdiste, bórrala en Integraciones y crea otra aquí." : e instanceof ErrorDeAccion ? e.message : "No se pudo crear la llave.");
    }
    setOcupado(false);
  }

  const origen = location.origin;
  const autorizacion = `Bearer ${llave ?? "TU_LLAVE"}`;
  const cuerpo = JSON.stringify({ motivo: "Atajo de Apple Salud", pasos: "PASOS", sueno_horas: "HORAS_DE_SUENO", pulso_reposo: "PULSO", hrv: "HRV", energia_activa: "ENERGIA", vo2max: "VO2" }, null, 2);

  if (telefonoActual() !== "iphone")
    return (
      <div className="pagina">
        <Atras a="/yo" nombre="Yo" />
        <h1 className="titulo-pagina">Apple Salud</h1>
        <section className="hoja">
          <p>El atajo se arma en el iPhone: abre Nodo ahí y entra a Yo › Conectar › Apple Salud.</p>
        </section>
      </div>
    );

  return (
    <div className="pagina">
      <Atras a="/yo" nombre="Yo" />
      <h1 className="titulo-pagina">Apple Salud</h1>
      <div className="siri">
        <section className="hoja">
          <p>Un atajo del iPhone que, cada mañana, lee de Apple Salud lo de ayer (pasos, sueño, pulso en reposo, variabilidad, energía activa y VO₂ máx, que mide tu Apple Watch) y lo manda a Salud. Si un día se repite, se corrige; lo que no llegue no se guarda como cero.</p>
          <p className="gris">Estos pasos se escribieron con la documentación de Apple y todavía no se han probado en un iPhone de verdad: si un nombre de la app Atajos cambió, busca el más parecido.</p>
        </section>

        <section className="hoja">
          <h2 className="subtitulo">1. Una llave para el atajo</h2>
          {llave ? (
            <>
              <p>Cópiala ahora: no se vuelve a mostrar.</p>
              <Copiable etiqueta="Tu llave" texto={llave} listo="Llave copiada" />
              <p className="gris">Solo puede anotar en tu Salud. No la compartas ni la dejes ver en una captura.</p>
            </>
          ) : salud ? (
            <>
              <p>La llave solo puede anotar en «{salud.nombre}».</p>
              <button type="button" className="boton pri" disabled={ocupado} onClick={() => void crearLlave()}>
                Crear la llave
              </button>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
            </>
          ) : (
            <p>Aún no tienes Salud. Créala desde Inicio, en «Nueva área».</p>
          )}
        </section>

        <section className="hoja">
          <h2 className="subtitulo">2. El atajo</h2>
          {ATAJO && (
            <a className="boton pri enlace-boton" href={ATAJO} target="_blank" rel="noreferrer">
              Agregar el atajo
            </a>
          )}
          <Pasos plegado={Boolean(ATAJO)}>
            <ol className="pasos">
              <li>En Atajos abre «Automatización», toca + y elige «Hora del día». Pon las 7:00, «Diariamente», y «Ejecutar inmediatamente» para que no pregunte.</li>
              <li>Crea un atajo nuevo con estas acciones «Buscar muestras de salud», una por cada dato:</li>
            </ol>
            <ul className="siri-frases">
              {MUESTRAS.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <ol className="pasos" start={3}>
              <li>Añade «Obtener contenido de URL», pega esta dirección y, en sus opciones, elige el método POST:</li>
            </ol>
            <Copiable etiqueta="Dirección" texto={`${origen}/api/v1/acciones/salud.desde_apple_salud`} listo="Dirección copiada" />
            <ol className="pasos" start={4}>
              <li>
                En «Encabezados» añade <code>Authorization</code> con este valor, tal cual:
              </li>
            </ol>
            <Copiable etiqueta="Valor de Authorization" texto={autorizacion} listo="Valor copiado" />
            <ol className="pasos" start={5}>
              <li>
                En «Cuerpo de la solicitud» elige JSON y añade un campo de tipo Texto por cada nombre de abajo. En «motivo» deja el texto tal cual; en los demás pon como valor el resultado de su «Buscar muestras» (donde dice PASOS, HORAS_DE_SUENO y así). Si un dato no lo tienes, borra su campo.
              </li>
            </ol>
            <Copiable etiqueta="Campos" texto={cuerpo} listo="Campos copiados" largo />
            <p className="gris">No mandes la fecha: Nodo entiende que son los datos de ayer. Los campos pueden ir con coma o punto, como los dé la app.</p>
          </Pasos>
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
