import { Link } from "wouter";
import { Copiable } from "./Copiable.tsx";
import { ASISTENTES, HERRAMIENTAS, poner } from "./asistentes.ts";
import { CrearLlave } from "./Llaves.tsx";
import { NoExiste, Pagina } from "./Pagina.tsx";
import "./conectar.css";

const direccion = () => `${location.origin}/mcp`;

function Comandos({ lista, url }: { lista: string[]; url: string }) {
  return (
    <>
      {lista.map((c) => (
        <Copiable key={c} etiqueta="Comando" texto={poner(c, url)} listo="Comando copiado" />
      ))}
    </>
  );
}

/** Si no hace falta llave lo dice; si puede hacer falta, la crea aquí mismo con el nombre puesto. */
function Llave({ nombre, hace }: { nombre: string; hace: boolean }) {
  if (!hace)
    return (
      <p className="gris">
        <strong>No necesitas llave.</strong> Inicias sesión en Nodo y eliges qué áreas ve.
      </p>
    );
  return (
    <>
      <p className="gris">Si te pide una llave en vez de iniciar sesión, créala aquí.</p>
      <div className="acciones-conector">
        <CrearLlave etiqueta={`Crear llave para ${nombre}`} nombre={nombre.slice(0, 40)} principal={false} siguiente={<p>Pégala en {nombre} donde te la pida, como cabecera <code>Authorization: Bearer</code> seguida de la llave. Luego pídele que llame a <code>quien_soy</code>.</p>} />
      </div>
    </>
  );
}

function SiNoConecta({ arriba }: { arriba: boolean }) {
  return (
    <section className="hoja" aria-labelledby="si-falla">
      <h2 id="si-falla">Si no conecta</h2>
      <p className="gris">
        Revisa que la dirección sea exactamente la de arriba y que hayas entrado a Nodo. Si no inicia sesión solo, crea una llave {arriba ? "arriba" : <>en <Link href="/integraciones/llaves">Mis llaves</Link></>} y pégala donde te la pida.
      </p>
    </section>
  );
}

/** Una página por asistente: su botón o comando, los pasos y lo que anota el catálogo. */
export function PaginaAsistente({ id }: { id: string }) {
  const a = ASISTENTES.find((x) => x.id === id);
  if (!a) return <NoExiste />;
  const url = direccion();
  return (
    <Pagina titulo={a.nombre}>
      <section className="hoja" aria-labelledby="como-conectar">
        <h2 id="como-conectar">Cómo conectarlo</h2>
        <p className="gris">{a.sesion}</p>
        <Copiable etiqueta="Dirección de Nodo para tu asistente" texto={url} listo="Dirección copiada" />
        {a.abrir && (
          <div className="acciones-conector">
            <a className="boton pri enlace-boton" href={poner(a.abrir.url, encodeURIComponent(url))} target="_blank" rel="noreferrer">
              {a.abrir.texto}
              <span className="solo-lector"> (se abre en otra pestaña)</span>
            </a>
          </div>
        )}
        <ol className="pasos">
          {a.pasos.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ol>
        {a.comandos && <Comandos lista={a.comandos} url={url} />}
        {a.nota && <p className="gris">{a.nota}</p>}
        <Llave nombre={a.nombre} hace={!a.sesion.includes("(OAuth)")} />
      </section>
      <SiNoConecta arriba={!a.sesion.includes("(OAuth)")} />
    </Pagina>
  );
}

/** Una página por herramienta de programación. */
export function PaginaHerramienta({ id }: { id: string }) {
  const h = HERRAMIENTAS.find((x) => x.id === id);
  if (!h) return <NoExiste />;
  const url = direccion();
  const boton = h.boton?.(url);
  return (
    <Pagina titulo={h.nombre}>
      <section className="hoja" aria-labelledby="como-conectar">
        <h2 id="como-conectar">Cómo conectarla</h2>
        <p className="gris">Copia el comando o usa el botón, ejecútalo e inicia sesión: sin llave.</p>
        {boton && (
          <div className="acciones-conector">
            <a className="boton pri enlace-boton" href={boton.href}>
              {boton.texto}
            </a>
          </div>
        )}
        {h.comandos && <Comandos lista={h.comandos} url={url} />}
        {h.donde && (
          <p className="gris">
            {h.donde} La dirección es <code>{url}</code>.
          </p>
        )}
        {h.despues && <p className="gris">{h.despues}</p>}
        <Llave nombre={h.nombre} hace={h.id === "windsurf"} />
      </section>
      <SiNoConecta arriba={h.id === "windsurf"} />
    </Pagina>
  );
}
