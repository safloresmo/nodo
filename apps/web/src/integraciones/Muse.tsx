import { Link } from "wouter";
import { useAccion } from "../lib/api.ts";
import { Cargable } from "../ui/Estados.tsx";
import { useCopiar } from "./Copiable.tsx";
import { CrearLlave, type Llave, fechaHora } from "./Llaves.tsx";
import { Pagina } from "./Pagina.tsx";
import "./conectar.css";

const AYUDA_META = "https://www.meta.com/help/superintelligence/1687253048996149/";

/** El mensaje para pegar en el chat de Muse. Nunca lleva una llave: solo la dirección pública del servidor. */
export const mensajeParaMuse = (url: string) =>
  [
    "Quiero conectar un servidor MCP con un conector personalizado (Custom Connector).",
    "",
    "Nombre: Nodo",
    `Dirección del servidor: ${url}`,
    "Tipo: HTTP con streaming (Streamable HTTP).",
    "",
    "Primero intenta iniciar sesión con OAuth y mándame el enlace para entrar.",
    "Si no puedes, pídeme la llave en tu ventana segura (no en este chat) y úsala en la cabecera «Authorization: Bearer» seguida de la llave.",
    "Nunca me pidas escribir la llave en el chat.",
    "",
    "Al terminar, llama a la herramienta quien_soy de Nodo para comprobar que quedó conectado y dime qué áreas ves.",
  ].join("\n");

function Comprobar({ lista }: { lista: ReturnType<typeof useAccion<{ llaves: Llave[] }>> }) {
  return (
    <Cargable lectura={lista} que="las llaves">
      {({ llaves }) => {
        const deMuse = llaves.filter((l) => l.tipo === "llave" && l.estado === "vigente" && l.nombre.trim().toLowerCase() === "muse");
        return (
          <>
            {deMuse.length === 0 ? (
              <p className="gris">Aún no hay una llave «Muse». Si entró con un enlace, la conexión está en Mis llaves.</p>
            ) : (
              <ul className="filas">
                {deMuse.map((l) => (
                  <li key={l.llave} className="fila">
                    <div className="crece">
                      Llave «{l.nombre}» <code>{l.prefijo}…</code>
                      <div className="gris detalle" role="status">
                        {l.ultimo_uso ? `Se usó por última vez el ${fechaHora(l.ultimo_uso)}.` : "Todavía no se ha usado."}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="acciones-conector">
              <button type="button" className="boton" onClick={lista.recargar}>
                Revisar de nuevo
              </button>
            </div>
          </>
        );
      }}
    </Cargable>
  );
}

export function PaginaMuse() {
  const copiar = useCopiar();
  const url = `${location.origin}/mcp`;
  const mensaje = mensajeParaMuse(url);
  const llaves = useAccion<{ llaves: Llave[] }>("nucleo.listar_llaves");
  return (
    <Pagina titulo="Muse (Meta)">
      <p className="gris">
        Aún no se ha probado con Nodo: puede que no funcione. Meta no revisa estas conexiones, así que dale solo las áreas que necesite.{" "}
        <a href={AYUDA_META} target="_blank" rel="noreferrer">
          Ayuda de Meta<span className="solo-lector"> (se abre en otra pestaña)</span>
        </a>
      </p>

      <section className="hoja" aria-labelledby="muse-1">
        <h2 id="muse-1">1. Pídeselo a Muse</h2>
        <p className="gris">Copia el mensaje y pégalo en su chat. No lleva ninguna llave.</p>
        <div className="acciones-conector">
          <button type="button" className="boton pri" onClick={() => copiar(mensaje, "Mensaje copiado")}>
            Copiar mensaje para Muse
          </button>
        </div>
        <details className="plegable">
          <summary>Ver el mensaje</summary>
          <div className="copiable">
            <pre tabIndex={0} role="group" aria-label="Mensaje para Muse">
              {mensaje}
            </pre>
          </div>
        </details>
      </section>

      <section className="hoja" aria-labelledby="muse-2">
        <h2 id="muse-2">2. Si te manda un enlace</h2>
        <p className="gris">Ábrelo, entra a Nodo y elige qué áreas ve. No hace falta crear una llave.</p>
      </section>

      <section className="hoja" aria-labelledby="muse-3">
        <h2 id="muse-3">3. Si te pide una llave</h2>
        <p className="gris">Créala aquí y pégala solo en su ventana segura, nunca en el chat.</p>
        <div className="acciones-conector">
          <CrearLlave etiqueta="Crear llave para Muse" nombre="Muse" alTerminar={llaves.recargar} siguiente={<p>Pégala solo en la ventana segura que te abra Muse, nunca en el chat. Luego sigue en el paso 4.</p>} />
        </div>
      </section>

      <section className="hoja" aria-labelledby="muse-4">
        <h2 id="muse-4">4. Comprueba</h2>
        <p className="gris">Pídele: «Llama a quien_soy de Nodo y dime qué áreas ves». Si te dice las que elegiste, quedó.</p>
        <Comprobar lista={llaves} />
      </section>

      <details className="hoja plegable">
        <summary>Si no conecta</summary>
        <ul className="pasos">
          <li>Muse dice que no puede crear el conector: puede que no acepte servidores MCP de fuera. Vuelve a pegar el mensaje; si insiste, por ahora no hay otra vía.</li>
          <li>Pide la llave en el chat: dile que no la escribirás ahí y que la pida en su ventana segura. Si ya la pegaste en el chat, revócala y crea otra.</li>
          <li>Dice que la llave no sirve: puede haberse revocado, caducado o pegado incompleta. La cabecera es «Authorization: Bearer» seguida de la llave; crea otra si dudas.</li>
        </ul>
        <p className="gris">
          Para quitarle el acceso, revoca la llave «Muse» (o la conexión, si entró con un enlace) en <Link href="/integraciones/llaves">Mis llaves</Link>: deja de servir en su siguiente petición.
        </p>
      </details>
    </Pagina>
  );
}
