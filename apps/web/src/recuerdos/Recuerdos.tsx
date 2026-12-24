import { useState } from "react";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { Atras } from "../ui/Atras.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Calendario, PaginaVacia } from "./Dibujos.tsx";
import { HojaDePrivacidad, HojaDelDia } from "./Hojas.tsx";
import { useCuenta, useRecuerdos } from "./cambios.ts";
import { type ComoHoy, type Lectura, diaLargo, direccionDeFoto, mover, nombreDeMes } from "./datos.ts";
import "./recuerdos.css";

// La portada de Recuerdos (en Yo, sin área): arriba lo que escribiste un día como hoy en años anteriores, la línea de hoy y el mes en un
// calendario con un punto en los días que tienen algo. Es solo tuya. Nada de rachas ni de días vacíos que reprochar.

export function PaginaDeRecuerdos() {
  const [mes, setMes] = useState<string | undefined>(undefined);
  const lectura = useRecuerdos(mes);
  const [dia, setDia] = useState<string | null>(null);
  const [privacidad, setPrivacidad] = useState(false);
  const datos = lectura.datos;
  return (
    <div className="pagina re-pagina" data-area="recuerdos">
      <Atras a="/yo" nombre="Yo" />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Recuerdos</h1>
        <div className="botones">
          <button type="button" className="boton" onClick={() => setPrivacidad(true)} disabled={datos === undefined}>
            Privacidad
          </button>
          <button type="button" className="boton pri" onClick={() => datos && setDia(datos.hoy)} disabled={datos === undefined}>
            {datos?.de_hoy ? "Cambiar la de hoy" : "Escribir hoy"}
          </button>
        </div>
      </div>
      <Cargable lectura={lectura} que="tus recuerdos">
        {(l) => (
          <>
            <Portada l={l} mes={mes ?? l.mes} setMes={setMes} alAbrir={setDia} />
            <HojaDelDia dia={dia} onCerrar={() => setDia(null)} />
            <HojaDePrivacidad abierta={l.abierta_a_llaves} recordatorio={l.recordatorio} abierto={privacidad} onCerrar={() => setPrivacidad(false)} />
          </>
        )}
      </Cargable>
    </div>
  );
}

function Portada({ l, mes, setMes, alAbrir }: { l: Lectura; mes: string; setMes: (m: string) => void; alAbrir: (d: string) => void }) {
  const oculto = useOculto();
  return (
    <div className="re-portada">
      <section className="hoja re-apertura" aria-labelledby="re-frase">
        <div className="re-apertura-texto">
          <h2 id="re-frase" className="re-frase">
            {l.frase}
          </h2>
          {l.como_hoy.length === 0 && (
            <p className="gris">
              {l.escritos === 0 ? "Escribe una línea de lo que pasó hoy y, dentro de un año, aquí estará esperándote." : "Un día como hoy aún no hay nada escrito. Lo que escribas hoy te lo traerá el próximo año."}
            </p>
          )}
          {l.de_hoy && (
            <p className="re-hoy">
              <b>Hoy:</b> <Mascara texto={oculto ? PALABRA : l.de_hoy.texto} />
            </p>
          )}
        </div>
        {l.como_hoy.length === 0 && l.escritos === 0 && <PaginaVacia />}
      </section>
      {l.como_hoy.length > 0 && (
        <section className="re-como-hoy" aria-label="Un día como hoy">
          <ul>
            {l.como_hoy.map((c) => (
              <Tarjeta key={c.id} c={c} oculto={oculto} alAbrir={alAbrir} />
            ))}
          </ul>
        </section>
      )}
      <section className="hoja" aria-labelledby="re-mes">
        <div className="re-mes-cab">
          <button type="button" className="boton" onClick={() => setMes(mover(mes, -1))} aria-label="Mes anterior">
            ‹
          </button>
          <h2 id="re-mes">{nombreDeMes(mes)}</h2>
          <button type="button" className="boton" onClick={() => setMes(mover(mes, 1))} aria-label="Mes siguiente" disabled={mes >= l.hoy.slice(0, 7)}>
            ›
          </button>
        </div>
        <Calendario mes={mes} hoy={l.hoy} dias={l.dias} alAbrir={alAbrir} />
        <p className="re-leyenda gris">
          <i className="lleno" aria-hidden="true" /> con una línea <i className="otras" aria-hidden="true" /> con algo de tus otras áreas
        </p>
      </section>
      <p className="pie-pagina">Recuerdos solo guarda lo que tú escribes. Lo de tus otras áreas se lee de ellas y no se copia, y nadie más lo ve.</p>
    </div>
  );
}

function Tarjeta({ c, oculto, alAbrir }: { c: ComoHoy; oculto: boolean; alAbrir: (d: string) => void }) {
  const rev = useCuenta();
  return (
    <li>
      <button type="button" className="re-tarjeta" onClick={() => alAbrir(c.dia)}>
        {c.foto && !oculto && <img src={direccionDeFoto(c.id, rev)} alt="" loading="lazy" onError={(e) => (e.currentTarget.hidden = true)} />}
        <span className="re-tarjeta-texto">
          <b>{c.hace}</b>
          <small>{diaLargo(c.dia)}</small>
          <span>
            <Mascara texto={oculto ? PALABRA : c.texto} />
          </span>
        </span>
      </button>
    </li>
  );
}
