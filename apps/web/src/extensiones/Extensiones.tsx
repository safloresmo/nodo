import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useAreas } from "../marco/areas.tsx";
import { CrearArea, PLANTILLA_ARCHIVO } from "../paginas/CrearArea.tsx";
import { ordenadas, usePlantillas } from "../paginas/Plantillas.tsx";
import { Selector } from "../ui/Campo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { Pagina } from "../integraciones/Pagina.tsx";
import { PlantillasCompartidas } from "./CompartirPlantilla.tsx";
import { GuardarPlantilla } from "./GuardarPlantilla.tsx";
import { useInstaladas } from "./plantilla.ts";
import "../paginas/paginas.css";
import "./extensiones.css";

/** Lo que Nodo se puede extender: plantillas, instalar desde un archivo, guardar un área como plantilla y el permiso de crear áreas para agentes. */
export function Extensiones() {
  const [, irA] = useLocation();
  const plantillas = usePlantillas(true);
  const instaladas = useInstaladas();
  const { areas } = useAreas();
  const [instalando, setInstalando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [elegida, setElegida] = useState("");
  const area = elegida || areas[0]?.area || "";

  return (
    <section className="hoja" aria-label="Extensiones">
      <p className="gris">Nodo se amplía con piezas declarativas: colecciones, campos, tableros y notas. Nunca corre código ajeno. Un área puede salir de una plantilla, de un archivo o de lo que arme un agente.</p>

      <h3 className="sub-hoja">Qué puede armar un agente</h3>
      <p className="gris">
        Con el permiso «Crear áreas nuevas», un agente arma un área completa en un solo paso: colecciones relacionadas, tableros y notas. Antes la ensaya sin escribir nada y recibe todos los errores juntos. Para dárselo, enciéndelo en el espacio que quieras al crear una llave o al autorizar una conexión, o después desde la lista de llaves en <Link href="/integraciones" className="enlace-texto">Integraciones</Link>. Lo que arme lo puedes ver y deshacer en «Qué hizo».
      </p>

      <h3 className="sub-hoja">Plantillas disponibles</h3>
      <Cargable lectura={plantillas} que="las plantillas">
        {({ plantillas: lista }) => {
          const de = ordenadas(lista).filter((p) => p.plantilla !== "blanco");
          return de.length + instaladas.length === 0 ? (
            <Vacio titulo="Aún no hay plantillas" />
          ) : (
            <ul className="filas lista-plantillas">
              {de.map((p) => (
                <li key={p.plantilla} className="fila">
                  <div className="crece">
                    <strong>{p.nombre}</strong> <span className="etiqueta">De Nodo</span>
                    <div className="gris detalle">
                      {p.colecciones.length} {p.colecciones.length === 1 ? "colección" : "colecciones"} · {p.tableros.length} {p.tableros.length === 1 ? "tablero" : "tableros"}
                    </div>
                  </div>
                </li>
              ))}
              {instaladas.map((x) => (
                <li key={x.id} className="fila">
                  <div className="crece">
                    <strong>{x.nombre}</strong> <span className="etiqueta">De un archivo</span>
                  </div>
                </li>
              ))}
            </ul>
          );
        }}
      </Cargable>
      <p className="gris detalle">Las instaladas desde un archivo duran mientras esta pestaña siga abierta: Nodo aún no guarda una biblioteca de extensiones.</p>

      <div className="pie-hoja">
        <button type="button" className="boton pri" onClick={() => setInstalando(true)}>
          Instalar desde un archivo
        </button>
      </div>

      <h3 className="sub-hoja">Guardar un área como plantilla</h3>
      {areas.length === 0 ? (
        <p className="gris">Cuando tengas un área, podrás guardarla aquí como plantilla.</p>
      ) : (
        <div className="formulario">
          <Selector etiqueta="Área" value={area} onChange={(e) => setElegida(e.target.value)}>
            {areas.map((a) => (
              <option key={a.area} value={a.area}>
                {a.nombre} · {a.espacio}
              </option>
            ))}
          </Selector>
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setGuardando(true)} disabled={!area}>
              Guardar como plantilla
            </button>
          </div>
        </div>
      )}

      <h3 className="sub-hoja">Compartir un área como plantilla</h3>
      <p className="gris">Un enlace público a la estructura del área de arriba: colecciones, campos, listas de opciones y tableros. Nunca registros ni notas. Quien lo abre ve de qué se arma y, con su cuenta, lo instala en su Nodo.</p>
      <PlantillasCompartidas areaId={area} />

      <CrearArea abierto={instalando} onCerrar={() => setInstalando(false)} plantilla={PLANTILLA_ARCHIVO} alCrear={(a) => irA(`/a/${a}`)} />
      {guardando && <GuardarPlantilla areaId={area} abierto onCerrar={() => setGuardando(false)} />}
    </section>
  );
}

export function PaginaExtensiones() {
  return (
    <Pagina titulo="Extensiones">
      <Extensiones />
    </Pagina>
  );
}
