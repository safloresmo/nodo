import { useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { Copiable } from "./Copiable.tsx";
import { LlaveNueva } from "./Llaves.tsx";
import { Pagina } from "./Pagina.tsx";
import "../paginas/paginas.css";
import "./conectar.css";

/** El texto de secrets.yaml: la llave va ahí y no en la configuración. */
export const secretos = (token: string) => `nodo_llave: "Bearer ${token}"`;

/** Lo que se pega en Home Assistant. Nunca lleva la llave: va en secrets.yaml. */
export function yamlParaHomeAssistant(origen: string, area: string): string {
  const url = `${origen}/api/v1/acciones`;
  return `rest_command:
  nodo_lectura:
    url: "${url}/casa.anotar_lectura"
    method: post
    headers:
      authorization: !secret nodo_llave
      content-type: application/json
    payload: >-
      {{ dict(area='${area}', tipo=tipo, cuarto=cuarto | default(none), valor=valor | float, motivo='Home Assistant') | tojson }}
  nodo_pendiente:
    url: "${url}/casa.registrar_vencimiento"
    method: post
    headers:
      authorization: !secret nodo_llave
      content-type: application/json
    payload: >-
      {{ dict(area='${area}', concepto=concepto, fecha=now().date() | string, motivo='Home Assistant') | tojson }}

automation:
  # Temperatura de cada cuarto. El cuarto se llama igual que en Nodo; repite el bloque por cada uno.
  - alias: Nodo - temperatura de la sala
    trigger:
      - platform: time_pattern
        minutes: "/30"
    condition: "{{ is_number(states('sensor.sala_temperatura')) }}"
    action:
      - service: rest_command.nodo_lectura
        data:
          tipo: temperatura
          cuarto: Sala
          valor: "{{ states('sensor.sala_temperatura') }}"

  # La lavadora terminó: aparece «Tender la ropa» entre lo que vence hoy.
  - alias: Nodo - tender la ropa
    trigger:
      - platform: state
        entity_id: sensor.lavadora_estado
        from: "running"
        to: "idle"
    action:
      - service: rest_command.nodo_pendiente
        data:
          concepto: Tender la ropa

  # Energía de la casa: kWh de hoy hasta ahora (un sensor utility_meter diario). El último del día gana.
  - alias: Nodo - energía del día
    trigger:
      - platform: time_pattern
        hours: "/1"
    condition: "{{ is_number(states('sensor.energia_diaria')) }}"
    action:
      - service: rest_command.nodo_lectura
        data:
          tipo: energia
          valor: "{{ states('sensor.energia_diaria') }}"
`;
}

/** Home Assistant en la casa empuja lecturas a Nodo: la casa nunca se abre al internet, y la llave solo escribe en Casa y se revoca. */
export function PaginaHomeAssistant() {
  const { areas } = useAreas();
  const casas = areas.filter((a) => a.modulo === "casa" && a.nivel !== "leer");
  const [elegida, setElegida] = useState("");
  const [nueva, setNueva] = useState<{ token: string; nombre: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const casa = casas.find((a) => a.area === elegida) ?? casas[0];

  async function crear() {
    if (!casa) return;
    setOcupado(true);
    setError(null);
    try {
      // las casas hechas antes no guardan lecturas hasta ponerlas al día; quien no administra la casa lo hace ella
      if (casa.nivel === "definicion") await accion("casa.actualizar_casa", { area: casa.area, motivo: "Para guardar lo que mida Home Assistant" });
      setNueva(await accion<{ token: string; nombre: string }>("nucleo.crear_llave", { nombre: "Home Assistant", areas: [{ area: casa.area, nivel: "datos" }] }));
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo crear la llave.");
    }
    setOcupado(false);
  }

  return (
    <Pagina titulo="Home Assistant">
      <p className="gris">Home Assistant, desde tu casa, manda a Nodo la temperatura de cada cuarto, la energía y los avisos como «la lavadora terminó». Nodo nunca abre ni cierra nada en tu casa y tu casa no se abre al internet: Home Assistant es quien llama a Nodo.</p>

      <section className="hoja" aria-labelledby="ha-1">
        <h2 id="ha-1">1. Crea su llave</h2>
        {casas.length === 0 ? (
          <p className="gris">Necesitas un área de Casa en la que puedas escribir.</p>
        ) : (
          <>
            <p className="gris">La llave solo escribe en esta casa (nivel «datos»): no ve ni toca nada más, y la revocas cuando quieras en Mis llaves.</p>
            {casas.length > 1 && (
              <label className="campo">
                <span>Casa</span>
                <select value={casa?.area} onChange={(e) => setElegida(e.target.value)}>
                  {casas.map((a) => (
                    <option key={a.area} value={a.area}>
                      {a.nombre}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {error && (
              <p className="error-formulario" role="alert">
                {error}
              </p>
            )}
            {nueva ? (
              <>
                <LlaveNueva nueva={nueva} alCerrar={() => setNueva(null)} />
                <Copiable etiqueta="Para secrets.yaml de Home Assistant" texto={secretos(nueva.token)} listo="Copiado" />
              </>
            ) : (
              <div className="acciones-conector">
                <button type="button" className="boton pri" disabled={ocupado} onClick={() => void crear()}>
                  Crear llave para Home Assistant
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {casa && (
        <section className="hoja" aria-labelledby="ha-2">
          <h2 id="ha-2">2. Pega esto en Home Assistant</h2>
          <p className="gris">En configuration.yaml. La llave va en secrets.yaml con el nombre nodo_llave. Cambia los sensores por los tuyos y pon en «cuarto» el nombre de cada cuarto tal como está en Nodo.</p>
          <Copiable etiqueta="Configuración de Home Assistant" texto={yamlParaHomeAssistant(location.origin, casa.area)} listo="Configuración copiada" largo />
        </section>
      )}

      <section className="hoja" aria-labelledby="ha-3">
        <h2 id="ha-3">3. Comprueba</h2>
        <p className="gris">Espera a la siguiente media hora o lanza la automatización a mano en Home Assistant. Después abre Casa: cada cuarto muestra su temperatura, y la energía del mes aparece al recibir la primera lectura de energía.</p>
      </section>
    </Pagina>
  );
}
