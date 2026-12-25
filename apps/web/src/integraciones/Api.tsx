import { Link } from "wouter";
import { GuiaAtajo } from "../finanzas/GuiaAtajo.tsx";
import { Copiable } from "./Copiable.tsx";
import { ExploradorApi } from "./ExploradorApi.tsx";
import { GuiaDeClientes } from "./GuiaDeClientes.tsx";
import { CrearLlave } from "./Llaves.tsx";
import { Pagina } from "./Pagina.tsx";
import "../paginas/paginas.css";
import "./conectar.css";

const DIRECCION = "/api/v1/acciones/{accion}";


function PanelMcp({ direccion }: { direccion: string }) {
  const url = location.origin + direccion;
  return (
    <>
      <Copiable etiqueta="Dirección del servidor MCP" texto={url} listo="Dirección copiada" />
      <p className="gris">Si tu cliente admite OAuth, basta con la dirección: te pedirá entrar y elegir qué áreas ve, y la conexión aparece en la lista de llaves para revocarla. Si no, usa una llave:</p>
      <ol className="pasos">
        <li>Crea una llave en esta página y cópiala: solo se muestra una vez.</li>
        <li>En tu cliente MCP añade un servidor remoto de tipo HTTP con la dirección de arriba.</li>
        <li>
          Pon la cabecera <code>Authorization: Bearer</code> seguida de tu llave.
        </li>
        <li>
          Pídele que empiece con <code>quien_soy</code>: te dirá qué áreas ve.
        </li>
      </ol>
      <GuiaDeClientes direccionMcp={direccion} />
    </>
  );
}

/** La API por HTTP: la dirección de las acciones, un ejemplo y el esquema OpenAPI. */
export function PaginaApi() {
  const url = location.origin + DIRECCION.replace("{accion}", "nucleo.listar_areas");
  const ejemplo = `curl -X POST '${url}' \\\n  -H 'Authorization: Bearer TU_LLAVE' \\\n  -H 'Content-Type: application/json' \\\n  -d '{}'`;
  return (
    <Pagina titulo="API y servidor">
      <section className="hoja" aria-labelledby="int-mcp">
        <h2 id="int-mcp">Servidor MCP</h2>
        <p className="gris">Para clientes que no inician sesión solos. Una llave ve solo las áreas que le des; la misma sirve para MCP y para la API.</p>
        <div className="acciones-conector">
          <CrearLlave siguiente={<p>Pégala como cabecera <code>Authorization: Bearer</code> seguida de la llave, en el cliente que la pide.</p>} />
          <Link href="/integraciones/llaves" className="boton enlace-boton">
            Mis llaves
          </Link>
        </div>
        <PanelMcp direccion="/mcp" />
      </section>
      <section className="hoja" aria-labelledby="int-api">
        <h2 id="int-api">Acciones por HTTP</h2>
        <p className="gris">Las mismas acciones por HTTP, para scripts y atajos, con las mismas llaves.</p>
        <Copiable etiqueta="Dirección de las acciones" texto={location.origin + DIRECCION} listo="Dirección copiada" />
        <p className="gris">Cada acción es una llamada POST con su entrada en JSON. Cambia TU_LLAVE por una que crees en Llaves.</p>
        <Copiable etiqueta="Ejemplo con curl" texto={ejemplo} listo="Ejemplo copiado" />
        <Copiable etiqueta="Esquema OpenAPI de las acciones" texto={`${location.origin}/api/docs`} listo="Dirección copiada" />
        <p className="gris">Para asistentes que importan un esquema OpenAPI en lugar de conectarse por MCP: el esquema trae las mismas acciones que ve una llave, con los mismos nombres.</p>
        <GuiaAtajo />
      </section>
      <section className="hoja" aria-labelledby="int-explorar">
        <h2 id="int-explorar">Explorar las acciones</h2>
        <p className="gris">Busca una acción, copia su ejemplo y pruébala aquí con tu sesión. Las que cambian datos piden confirmación antes.</p>
        <ExploradorApi />
      </section>
    </Pagina>
  );
}
