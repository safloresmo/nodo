import "../integraciones/integraciones.css";
import { type ReactNode, useState } from "react";
import { Copiable } from "../integraciones/Copiable.tsx";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import type { Area } from "../marco/areas.tsx";
import { telefonoActual } from "../lib/telefono.ts";

type Telefono = "iphone" | "android";

/** El atajo de iPhone listo para agregar (iOS 27). Lleva escrita la dirección de este Nodo: en otra instalación se hace a mano. */
const ATAJO = { origen: "https://nodo.safloresmo.com", enlace: "https://www.icloud.com/shortcuts/5c34b9a3b74e4885a85aa245e0ec3a0b" };

/** Conectar Apple Pay o Google Pay: cada pago con el teléfono cae solo en «Por confirmar» y se acomoda con un toque. */
export function PagosDelTelefono({ area }: { area: Area }) {
  const [telefono, setTelefono] = useState<Telefono>(telefonoActual() ?? "iphone");
  const [llave, setLlave] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const direccion = `${location.origin}/api/v1/acciones/finanzas.registrar_pago`;
  const valorLlave = llave ?? "TU_LLAVE";
  const conAtajo = location.origin === ATAJO.origen;

  async function crearLlave() {
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ token: string }>("nucleo.crear_llave", { nombre: telefono === "iphone" ? "iPhone: pagos" : "Android: pagos", areas: [{ area: area.area, nivel: "datos" }] });
      setLlave(r.token);
    } catch (e) {
      setError(e instanceof ErrorDeAccion && e.codigo === "repetido" ? "Ya tienes una llave para este teléfono. Si la perdiste, bórrala en Yo › Integraciones y crea otra aquí." : e instanceof ErrorDeAccion ? e.message : "No se pudo crear la llave.");
    }
    setOcupado(false);
  }

  const cuerpoAndroid = JSON.stringify({ area: area.area, titulo: "[not_title]", texto: "[notification]", motivo: "Google Pay" }, null, 2);

  return (
    <div className="telefono-pagos hoja">
      <p>Cada vez que pagas con el teléfono, el pago cae solo en «Por confirmar». Ahí le pones categoría y cuenta con un toque: nada se anota como gasto sin que lo veas.</p>
      {!telefonoActual() && (
        <>
          <p className="gris">Esto se configura desde el teléfono con el que pagas: abre Nodo ahí y entra a Yo › Conectar.</p>
          <div className="segmentos" role="group" aria-label="Tu teléfono">
            {(["iphone", "android"] as const).map((t) => (
              <button key={t} type="button" aria-pressed={telefono === t} onClick={() => setTelefono(t)}>
                {t === "iphone" ? "iPhone (Apple Pay)" : "Android (Google Pay)"}
              </button>
            ))}
          </div>
        </>
      )}

      {telefono === "iphone" && conAtajo && <VideoDelAtajo />}

      <h2 className="subtitulo">1. Una llave para el teléfono</h2>
      {llave ? (
        <>
          <p>Cópiala ahora: no se vuelve a mostrar. Solo sirve para anotar en «{area.nombre}».</p>
          <Copiable etiqueta="Tu llave" texto={llave} listo="Llave copiada" />
          <p className="gris">Va sola, sin espacios ni renglones de más.</p>
        </>
      ) : (
        <>
          <p>Solo puede anotar pagos en «{area.nombre}»: no ve tus otras áreas.</p>
          <button type="button" className="boton pri" disabled={ocupado} onClick={() => void crearLlave()}>
            Crear la llave
          </button>
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}

      {telefono === "iphone" ? (
        <>
          {conAtajo && (
            <>
              <h2 className="subtitulo">2. Agrega el atajo</h2>
              <p>Ya trae la automatización y la dirección. Necesita iOS 27. Ábrelo desde tu iPhone y acéptalo en la app Atajos.</p>
              <a className="boton pri enlace-boton" href={ATAJO.enlace} target="_blank" rel="noreferrer">
                Agregar el atajo
              </a>
              <h2 className="subtitulo">3. Pon tus datos</h2>
              <ol className="pasos">
                <li>En Atajos, ábrelo para editarlo. En el recuadro que dice PEGA_AQUI_TU_LLAVE, borra ese texto y pega tu llave, sin espacios ni renglones de más.</li>
                <li>En el que dice PEGA_AQUI_TU_AREA, haz lo mismo con este código:</li>
              </ol>
              <Copiable etiqueta="Tu área" texto={area.area} listo="Área copiada" />
              <ol className="pasos" start={3}>
                <li>Regresa con la flecha hasta «Biblioteca», entra a «Automatización» y enciende la que dice Nodo.</li>
                <li>Vuelve a «Todos los atajos», abre Nodo, toca ▶ una vez y elige «Permitir». Dirá que el aviso llegó sin monto: así está bien.</li>
              </ol>
              <p className="gris">Tu llave es solo tuya: no la compartas ni la dejes ver en una captura. Si compartes el atajo, quítala antes.</p>
            </>
          )}
          <Manual plegado={conAtajo}>
          <ol className="pasos">
            <li>Abre Atajos › Automatización › «Nueva automatización» y elige «Cartera» (en versiones anteriores, «Transacción»).</li>
            <li>Elige tus tarjetas, deja todas las categorías y marca «Ejecutar inmediatamente».</li>
            <li>Añade la acción «Obtener contenido de URL», pega esta dirección y, en sus opciones, elige el método POST:</li>
          </ol>
          <Copiable etiqueta="Dirección" texto={direccion} listo="Dirección copiada" />
          <ol className="pasos" start={4}>
            <li>
              En «Encabezados» añade <code>Authorization</code> con este valor, tal cual, con la palabra Bearer al inicio:
            </li>
          </ol>
          <Copiable etiqueta="Valor de Authorization" texto={`Bearer ${valorLlave}`} listo="Valor copiado" />
          <ol className="pasos" start={5}>
            <li>En «Cuerpo de la solicitud» elige JSON y añade cinco campos de tipo Texto, uno por renglón. A la izquierda va el nombre, en minúsculas; a la derecha, su valor:</li>
          </ol>
          <dl className="telefono-campos">
            <dt><code>area</code></dt>
            <dd><Copiable etiqueta="Valor de area" texto={area.area} listo="Valor copiado" /></dd>
            <dt><code>comercio</code></dt>
            <dd>Toca «Seleccionar variable», elige la entrada del atajo y luego «Comerciante».</dd>
            <dt><code>monto</code></dt>
            <dd>Igual, con «Importe». También es de tipo Texto.</dd>
            <dt><code>tarjeta</code></dt>
            <dd>Igual, con «Tarjeta o pase».</dd>
            <dt><code>motivo</code></dt>
            <dd>Escribe Apple Pay.</dd>
          </dl>
          </Manual>
          <p className="gris">Haz un pago de prueba y mira «Por confirmar» en Finanzas. A veces la Cartera tarda o manda el pago sin monto; ese aviso no se anota y te llega un error en Atajos.</p>
        </>
      ) : (
        <>
          <h2 className="subtitulo">2. Leer la notificación del pago</h2>
          <p>Google Wallet no deja automatizar pagos, pero sí avisa con una notificación. Una app gratuita como MacroDroid la lee y se la manda a Nodo.</p>
          <ol className="pasos">
            <li>En MacroDroid crea una macro con el disparador «Notificación recibida» y elige Google Wallet (y la app de tu banco, si quieres).</li>
            <li>Añade la acción «Solicitud HTTP» con método POST y esta dirección:</li>
          </ol>
          <Copiable etiqueta="Dirección" texto={direccion} listo="Dirección copiada" />
          <ol className="pasos" start={3}>
            <li>
              En los encabezados añade <code>Authorization</code> con el valor:
            </li>
          </ol>
          <Copiable etiqueta="Valor de Authorization" texto={`Bearer ${valorLlave}`} listo="Valor copiado" />
          <ol className="pasos" start={4}>
            <li>En el cuerpo, tipo JSON, pega esto. Los textos entre corchetes son el título y el texto de la notificación (en MacroDroid, «texto mágico»):</li>
          </ol>
          <Copiable etiqueta="Cuerpo" texto={cuerpoAndroid} listo="Cuerpo copiado" largo />
          <p className="gris">Nodo lee el monto, el comercio y los últimos 4 dígitos de la tarjeta. Si la notificación no trae un monto, no se anota nada.</p>
        </>
      )}
      <p className="gris">Para que Nodo sugiera la cuenta, anota en cada cuenta los últimos 4 dígitos de su tarjeta, o ponle el mismo nombre que tiene en la Cartera.</p>
    </div>
  );
}

/** Los mismos pasos en un video sin sonido; se descarga solo si se toca. */
function VideoDelAtajo() {
  const [abierto, setAbierto] = useState(false);
  return (
    <div className="telefono-video">
      <button type="button" className="boton" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
        {abierto ? "Cerrar el video" : "Ver cómo se hace (45 segundos)"}
      </button>
      {abierto && <video src="/ayuda/atajo-iphone.mp4" poster="/ayuda/atajo-iphone.jpg" width={720} height={1480} controls autoPlay muted playsInline aria-label="Cómo agregar el atajo de Apple Pay, paso a paso y sin sonido. Los mismos pasos están escritos abajo." />}
    </div>
  );
}

/** Los pasos a mano: a la vista si no hay atajo listo, y plegados si lo hay. */
function Manual({ plegado, children }: { plegado: boolean; children: ReactNode }) {
  if (!plegado)
    return (
      <>
        <h2 className="subtitulo">2. La automatización en Atajos</h2>
        {children}
      </>
    );
  return (
    <details className="telefono-manual">
      <summary>Hacerlo a mano, o con iOS 26 o anterior</summary>
      {children}
    </details>
  );
}
