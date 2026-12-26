import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Cargando } from "../ui/Estados.tsx";
import "./publico.css";

// El aviso de privacidad de la instancia. Cada afirmación se comprobó contra el código el
// 2026-12-14; lo que no se pudo confirmar no se afirma (y aquí se dice). Es un texto informativo, no una revisión legal.

interface Responsable {
  nombre: string;
  correo: string;
}

function QuienResponde() {
  const [r, setR] = useState<Responsable | null | undefined>(undefined);
  useEffect(() => {
    fetch("/api/privacidad", { credentials: "omit" })
      .then((x) => x.json())
      .then((x: { responsable: Responsable | null }) => setR(x.responsable))
      .catch(() => setR(null));
  }, []);
  if (r === undefined) return <Cargando que="la página" />;
  if (!r) return <p className="nota">Esta instancia aún no ha configurado quién responde por ella. Hasta que lo haga, este aviso no trae un contacto: pregúntale a quien te invitó.</p>;
  return (
    <p>
      Responde por esta instancia <strong>{r.nombre}</strong>. Para cualquier duda sobre tus datos, escribe a <a href={`mailto:${r.correo}`}>{r.correo}</a>.
    </p>
  );
}

export function Privacidad() {
  return (
    <article className="texto-largo" aria-labelledby="privacidad-titulo">
      <h1 className="titulo-pagina" id="privacidad-titulo">
        Aviso de privacidad
      </h1>
      <p className="nota">Este texto es informativo: cuenta con claridad lo que Nodo hace con tus datos. No es una revisión legal ni sustituye una. Última revisión: 21 de diciembre de 2026.</p>
      <QuienResponde />

      <h2>Qué guarda Nodo y dónde</h2>
      <p>Todo vive en la base de datos del servidor de esta instancia. Nodo no usa otra base ni guarda tus datos en servicios de terceros, salvo lo que se dice más abajo.</p>
      <ul>
        <li>
          <strong>Tu cuenta</strong>: nombre, nombre de usuario y correo. La contraseña se guarda transformada con una función de hash, nunca en claro. Si usas passkeys o verificación en dos pasos, se guarda lo que esos mecanismos necesitan.
        </li>
        <li>
          <strong>Tu contenido</strong>: tus espacios, áreas, colecciones, registros, tableros y notas, tal como los escribes (en claro dentro de la base, para poder sumarlos y calcular tus tableros), y el libro de cambios: quién cambió qué, cuándo, el valor anterior y el nuevo, y el motivo. También las fotos que agregas (de perfil, recetas, registros y tickets de compra); la de un ticket la ve quien tenga acceso a esa área de Finanzas.
        </li>
        <li>
          <strong>Tus sesiones</strong>: por cada una, el navegador y la dirección IP con la que llegó la petición (la que reenvía el túnel), mientras la sesión exista. Para frenar intentos repetidos, la librería de acceso guarda también en la base una cuenta por dirección y ruta; Nodo no define cuánto tiempo se conserva y no lo afirmo aquí.
        </li>
        <li>
          <strong>Lo que conectas</strong>: las llaves de agentes se guardan solo como hash; las llaves de servicios externos que pegas, cifradas con una clave que no está en la base. Los dispositivos con avisos, tu hora y tu zona horaria. Los trabajos en segundo plano guardan su tipo y su fecha, nunca contenido.
        </li>
        <li>
          <strong>En tu navegador</strong>: una cookie de sesión necesaria para entrar, tu tema y la forma de las gráficas, y una copia de lo que leíste junto con la cola de cambios pendientes para poder trabajar sin conexión.
        </li>
      </ul>

      <p>
        Si pides acceso sin tener cuenta, se guardan el nombre, el correo y el mensaje que escribas. Solo los ve quien opera la instancia, para responderte, y se borran cuando quita tu solicitud.
      </p>

      <h2>Quién puede verlo</h2>
      <ul>
        <li>
          <strong>Tú, y con quien decidas compartir</strong>. Otras cuentas no ven nada tuyo: lo impone la base de datos con reglas por fila, comprobadas con pruebas automáticas.
        </li>
        <li>
          <strong>Quien opera la instancia</strong>. La aplicación no tiene ninguna pantalla que muestre contenido de otras personas. Desde ella, el operador maneja los códigos de registro y las solicitudes de acceso, y ve un panel de uso: de cada cuenta, el nombre, el nombre de usuario, cuándo se creó, el último día de uso, cuántos días y cuántos cambios hizo en los últimos meses y cuántas áreas tiene. También ve totales de toda la instancia, como cuántos registros hay o qué tipos de área se usan más; de un tipo de área con menos de 3 cuentas no ve la cifra. Nunca qué áreas tienes tú, qué guardas en ellas, tu correo ni tu dirección IP. Pero tiene acceso técnico al servidor y a la base, y desde ahí podría leer lo que no esté cifrado. Es una promesa de conducta, no una imposibilidad técnica. Nodo todavía no ofrece áreas cifradas de extremo a extremo y no las promete.
        </li>
        <li>
          <strong>Acceso de soporte</strong>: la aplicación solo le deja al operador mirar un espacio tuyo si tú se lo concedes antes (todo lo tuyo, un espacio o un área; 24 horas por omisión y 7 días como máximo), en solo lectura, sin llaves ni conexiones. Queda anotado en tu libro y lo ves en «Tu cuenta», y lo revocas al instante.
        </li>
        <li>
          <strong>Agentes y llaves</strong>: solo lo que les des, con el nivel que les des; todo lo que hacen queda en el libro a su nombre.
        </li>
        <li>
          <strong>Enlaces públicos</strong>: cualquiera que tenga el enlace ve los bloques que elegiste, sin cuenta. Por omisión no muestran montos ni quién añadió cada registro, no se indexan en buscadores y pueden pedir una contraseña corta y caducar. Se cuenta cuántas veces se abrieron por día; no se guarda nada de quien los abre.
        </li>
        <li>
          <strong>Webhooks</strong>: si registras uno, el destino que tú elegiste recibe avisos firmados. Por omisión solo llevan qué pasó, dónde y los identificadores; el contenido del registro solo viaja si lo activas para ese webhook.
        </li>
        <li>
          <strong>Lo que escribas en áreas de otras personas</strong> se queda con ellas si borras tu cuenta, ya sin tu nombre.
        </li>
      </ul>

      <h2>Respaldos</h2>
      <p>
        Se hace un respaldo de la base cada cierto tiempo, cifrado con una clave pública: el servidor no puede leer sus propios respaldos. Se conservan todos los de los últimos 7 días, el último de cada día hasta 30 días y los 3 meses más recientes. Por eso, lo que borres puede seguir en un respaldo hasta unos 120 días; al restaurar uno, primero se vuelve a aplicar la lista de lo que se borró (solo identificadores y fecha). Además, el operador puede bajar copias cifradas a su propio equipo; cuánto las conserva allí no lo controla Nodo.
      </p>

      <h2>Terceros que intervienen</h2>
      <ul>
        <li>
          <strong>El proveedor del servidor</strong>, donde corre la instancia.
        </li>
        <li>
          <strong>Cloudflare</strong>, que da el túnel por el que llegas a la instancia: tu tráfico pasa por su red.
        </li>
        <li>
          <strong>Los servicios de avisos de tu navegador</strong> (Google, Apple, Mozilla o Microsoft), solo si activas los avisos: reciben la dirección de tu dispositivo y el mensaje cifrado. Por omisión el aviso no lleva cifras de dinero.
        </li>
        <li>
          <strong>Los servicios que tú conectes</strong> (una app de entrenamiento, un tipo de cambio…): Nodo los llama con la llave que pegaste y guarda en tus áreas lo que trae. Su tratamiento de tus datos es el que diga cada servicio.
        </li>
        <li>
          <strong>Logotipos</strong>: para mostrar la marca de una tienda o servicio, el servidor visita el sitio de esa marca (y, si la instancia lo configuró, un servicio de logotipos) con solo su dominio.
        </li>
        <li>
          <strong>Los destinos de tus webhooks</strong> y quienes abran tus enlaces públicos, como se dijo arriba.
        </li>
      </ul>

      <h2>Lo que Nodo no hace</h2>
      <ul>
        <li>No muestra publicidad.</li>
        <li>No vende ni cede tus datos.</li>
        <li>No usa analítica ni rastreadores de terceros: la letra y los estilos viajan con la propia aplicación y no se cargan recursos de otros sitios.</li>
        <li>No te manda correos: esta versión de Nodo no envía ninguno.</li>
      </ul>

      <h2>Tus datos: exportar, corregir y borrar</h2>
      <ul>
        <li>
          <strong>Exportar</strong>: en <Link href="/yo/datos">Yo, Mis datos</Link> pides un archivo con todo lo tuyo en formatos abiertos (JSON y CSV). Se prepara en segundo plano, se guarda cifrado en el servidor, caduca a las 24 horas y se baja una sola vez. Hasta 3 por día.
        </li>
        <li>
          <strong>Corregir</strong>: editas tus datos tú mismo, y el libro guarda el historial.
        </li>
        <li>
          <strong>Borrar tu cuenta</strong>: se desactiva al instante (sesiones, llaves, conexiones, enlaces y webhooks dejan de servir) y a los 30 días se borra de verdad. En ese plazo puedes cancelarlo. Si eres dueña de un espacio compartido, decides antes si pasa a otra persona o se elimina. Los respaldos pueden conservar lo borrado hasta unos 120 días, como se explicó.
        </li>
      </ul>

      <h2>Avisos al teléfono</h2>
      <p>Si los activas, recibes un resumen de la mañana con lo que toca o vence. Puedes apagarlo, elegir la hora y decidir si lleva cifras. El aviso de que un webhook se apagó por fallos también llega por ahí.</p>

      <h2>Cambios a este aviso</h2>
      <p>Si algo de lo anterior cambia, este texto se actualiza antes de que el cambio entre en uso, y la fecha de revisión de arriba cambia con él.</p>
    </article>
  );
}
