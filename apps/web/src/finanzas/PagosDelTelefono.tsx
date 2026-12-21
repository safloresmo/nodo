import "../integraciones/integraciones.css";
import { useState } from "react";
import { Copiable } from "../integraciones/Copiable.tsx";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import type { Area } from "../marco/areas.tsx";

type Telefono = "iphone" | "android";

/** Conectar Apple Pay o Google Pay: cada pago con el teléfono cae solo en «Por confirmar» y se acomoda con un toque. */
export function PagosDelTelefono({ area }: { area: Area }) {
  const [telefono, setTelefono] = useState<Telefono>(/android/i.test(navigator.userAgent) ? "android" : "iphone");
  const [llave, setLlave] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const direccion = `${location.origin}/api/v1/acciones/finanzas.registrar_pago`;
  const valorLlave = llave ?? "TU_LLAVE";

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

  const cuerpoIphone = JSON.stringify({ area: area.area, comercio: "‹Comerciante›", monto: "‹Importe›", tarjeta: "‹Tarjeta›", motivo: "Apple Pay" }, null, 2);
  const cuerpoAndroid = JSON.stringify({ area: area.area, titulo: "[not_title]", texto: "[notification]", motivo: "Google Pay" }, null, 2);

  return (
    <div className="telefono-pagos hoja">
      <p>Cada vez que pagas con el teléfono, el pago cae solo en «Por confirmar». Ahí le pones categoría y cuenta con un toque: nada se anota como gasto sin que lo veas.</p>
      <div className="segmentos" role="group" aria-label="Tu teléfono">
        {(["iphone", "android"] as const).map((t) => (
          <button key={t} type="button" aria-pressed={telefono === t} onClick={() => setTelefono(t)}>
            {t === "iphone" ? "iPhone (Apple Pay)" : "Android (Google Pay)"}
          </button>
        ))}
      </div>

      <h2 className="subtitulo">1. Una llave para el teléfono</h2>
      {llave ? (
        <>
          <p>Cópiala ahora: no se vuelve a mostrar. Solo sirve para anotar en «{area.nombre}».</p>
          <Copiable etiqueta="Tu llave" texto={llave} listo="Llave copiada" />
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
          <h2 className="subtitulo">2. La automatización en Atajos</h2>
          <ol className="pasos">
            <li>Abre Atajos › Automatización › «Nueva automatización» y elige «Cartera» (en versiones anteriores, «Transacción»).</li>
            <li>Elige tus tarjetas, deja todas las categorías y marca «Ejecutar inmediatamente».</li>
            <li>Añade la acción «Obtener contenido de URL» con esta dirección y el método POST:</li>
          </ol>
          <Copiable etiqueta="Dirección" texto={direccion} listo="Dirección copiada" />
          <ol className="pasos" start={4}>
            <li>
              En «Encabezados» añade <code>Authorization</code> con el valor:
            </li>
          </ol>
          <Copiable etiqueta="Valor de Authorization" texto={`Bearer ${valorLlave}`} listo="Valor copiado" />
          <ol className="pasos" start={5}>
            <li>En «Cuerpo de la solicitud» elige JSON y añade estos campos de texto. Donde dice ‹…›, toca «Entrada del atajo» y elige ese dato:</li>
          </ol>
          <Copiable etiqueta="Campos" texto={cuerpoIphone} listo="Campos copiados" largo />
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
