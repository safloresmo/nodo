import { Fragment } from "react";
import { Copiable } from "./Copiable.tsx";
import { CLIENTES, type ClienteDeAgente, VIAS, rellenar } from "./clientes.ts";
import "./guia-clientes.css";

/** Los fragmentos entre comillas invertidas se pintan como código. */
function Texto({ texto }: { texto: string }) {
  return (
    <>
      {texto.split("`").map((trozo, i) => (i % 2 ? <code key={i}>{trozo}</code> : <Fragment key={i}>{trozo}</Fragment>))}
    </>
  );
}

function Cliente({ c, dir }: { c: ClienteDeAgente; dir: { url: string; openapi: string } }) {
  const vias = [...new Set(c.metodos.map((m) => m.via))];
  return (
    <details className="cliente-guia">
      <summary>
        <span className="cliente-nombre">{c.nombre}</span>
        <span className="cliente-vias">{vias.map((v) => VIAS[v]).join(" · ")}</span>
      </summary>
      <dl className="cliente-datos">
        <dt>Plan</dt>
        <dd>{c.plan}</dd>
        <dt>Desde el teléfono</dt>
        <dd>{c.movil}</dd>
      </dl>
      {c.metodos.map((m) => (
        <section key={m.via + m.titulo} className="cliente-metodo" aria-label={m.titulo}>
          <h4>{m.titulo}</h4>
          <ol className="pasos">
            {m.pasos.map((p) => (
              <li key={p}>
                <Texto texto={rellenar(p, dir)} />
              </li>
            ))}
          </ol>
          {m.ejemplo && <Copiable etiqueta={m.ejemplo.etiqueta} texto={rellenar(m.ejemplo.texto, dir)} listo="Copiado" largo />}
        </section>
      ))}
      {c.nota && (
        <p className="gris">
          <Texto texto={c.nota} />
        </p>
      )}
      <p className="gris cliente-fuente">
        Fuente: <a href={c.fuente} target="_blank" rel="noreferrer">{new URL(c.fuente).host}</a>
      </p>
    </details>
  );
}

/** La guía de conexión por asistente, pintada del catálogo. */
export function GuiaDeClientes({ direccionMcp }: { direccionMcp: string }) {
  const dir = { url: location.origin + direccionMcp, openapi: `${location.origin}/api/docs` };
  return (
    <div className="guia-clientes">
      <h3>Conectar un asistente</h3>
      <p className="gris">Elige el tuyo. «Con inicio de sesión» no necesita llave: el asistente te lleva a Nodo y ahí eliges las áreas. «Con llave» sirve cuando no lo ofrece.</p>
      {CLIENTES.map((c) => (
        <Cliente key={c.id} c={c} dir={dir} />
      ))}
    </div>
  );
}
