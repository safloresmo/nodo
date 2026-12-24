import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Disco } from "./Dibujos.tsx";
import { useHablamos } from "./Hablamos.tsx";
import { HojaDeLigas, HojaDePersona, HojaDeRecuerdo } from "./Hojas.tsx";
import { escribir, mensajeDe, useFicha } from "./cambios.ts";
import { CIRCULOS, type Ficha, NOMBRE_DE_LIGA, type Recuerdo, TIPOS_DE_RECUERDO, cuando, diaMesDe, diaYMes } from "./datos.ts";
import "./personas.css";

// La ficha de una persona: cuándo hablaron, su cumpleaños, lo que hay que recordar de ella y con qué la ligaste. Lo ligado se lee de
// donde vive (Para regalar, tus cuentas entre amigos, tu casa): aquí no se copia nada.

export function FichaDePersona({ id }: { id: string }) {
  const lectura = useFicha(id);
  return (
    <div className="pagina pe-pagina" data-area="personas">
      <Atras a="/personas" nombre="Personas" />
      <Cargable lectura={lectura} que="esta persona">
        {(f) => <Contenido f={f} />}
      </Cargable>
    </div>
  );
}

function Contenido({ f }: { f: Ficha }) {
  const p = f.persona;
  const oculto = useOculto();
  const avisar = useAviso();
  const [, ir] = useLocation();
  const { hablar, ocupada, hoja } = useHablamos();
  const [abierta, setAbierta] = useState<"editar" | "recuerdo" | "ligas" | "quitar" | null>(null);
  const [recuerdo, setRecuerdo] = useState<Recuerdo | undefined>();
  const [quitando, setQuitando] = useState(false);
  const ligadas = new Set(f.ligas.map((l) => l.tipo));
  async function cambiarCirculo(circulo: number) {
    try {
      await escribir("personas.guardar_persona", { persona: p.id, version: p.version, circulo });
    } catch (e) {
      avisar(mensajeDe(e));
    }
  }
  async function quitarLiga(tipo: string) {
    try {
      await escribir("personas.desligar", { persona: p.id, tipo });
      avisar("Ya no está ligada");
    } catch (e) {
      avisar(mensajeDe(e));
    }
  }
  async function quitarRecuerdo(r: Recuerdo) {
    try {
      await escribir("personas.quitar_recuerdo", { recuerdo: r.id });
    } catch (e) {
      avisar(mensajeDe(e));
    }
  }
  async function quitarCharla(id: string) {
    try {
      await escribir("personas.quitar_charla", { charla: id });
    } catch (e) {
      avisar(mensajeDe(e));
    }
  }
  async function quitar() {
    setQuitando(true);
    try {
      await escribir("personas.archivar_persona", { persona: p.id, version: p.version });
      avisar(`${p.nombre} salió de tu lista`);
      ir("/personas");
    } catch (e) {
      avisar(mensajeDe(e));
      setQuitando(false);
    }
  }
  return (
    <>
      <section className="hoja pe-hero" aria-labelledby="pe-nombre">
        <Disco p={p} grande />
        <div className="pe-hero-datos">
          <div>
            <h1 id="pe-nombre" className="pe-titulo">
              <Mascara texto={oculto ? "••••" : p.nombre} />
            </h1>
            {p.relacion && <p className="gris pe-sub">{p.relacion}</p>}
          </div>
          <p className="pe-frase">{p.frase}</p>
          {p.ultima?.nota && <p className="gris pe-sub">«{p.ultima.nota}»</p>}
          <div className="pe-botonera">
            <button type="button" className="boton pri pe-grande" disabled={ocupada !== null} onClick={() => void hablar(p)}>
              Hablamos
            </button>
            <button type="button" className="boton" onClick={() => setAbierta("editar")}>
              Editar
            </button>
          </div>
        </div>
      </section>

      <div className="pe-fila">
        <section className="hoja pe-7" aria-labelledby="pe-ritmo">
          <h2 id="pe-ritmo">Cada cuánto</h2>
          <div className="pe-chips" role="radiogroup" aria-label="Cada cuánto quieres hablarle">
            {CIRCULOS.map((c) => (
              <button key={c.circulo} type="button" role="radio" aria-checked={p.circulo === c.circulo} className={`pe-chip${p.circulo === c.circulo ? " marcado" : ""}`} onClick={() => void cambiarCirculo(c.circulo)}>
                {c.nombre}
              </button>
            ))}
          </div>
          <p className="gris pe-chica">{p.circulo === 4 ? "Sin ritmo: nunca te sugiere saludarla. Tú decides cuándo." : p.toca ? "Ya pasó el ritmo que elegiste. Un mensaje corto basta." : "Todo en orden: aún no toca."}</p>
        </section>
        <section className="hoja pe-5" aria-labelledby="pe-cumple">
          <h2 id="pe-cumple">Cumpleaños</h2>
          {p.cumple ? (
            <>
              <p className="pe-grande-cifra">{diaMesDe(p.cumple.mes, p.cumple.dia)}</p>
              <p className="gris">
                {p.cumple.texto}, {cuando(p.cumple.dias).toLowerCase()}
              </p>
              {p.cumple.de === "regalos" && <p className="gris pe-chica">La fecha viene de «Para regalar».</p>}
            </>
          ) : (
            <p className="gris">Aún no lo anotas. Añádelo al editar.</p>
          )}
        </section>
      </div>

      <div className="pe-fila">
        <section className="hoja pe-7" aria-labelledby="pe-recordar">
          <h2 id="pe-recordar">Cosas que recordar</h2>
          {p.recuerdos.length === 0 ? (
            <p className="gris">Sus hijos, lo que no come, lo que le gusta: lo que te gustaría tener a la mano antes de verla.</p>
          ) : (
            <ul className="pe-renglones">
              {TIPOS_DE_RECUERDO.flatMap((t) => p.recuerdos.filter((r) => r.tipo === t.tipo)).map((r) => (
                <li key={r.id}>
                  <span className="crece">
                    <small>{r.etiqueta}</small>
                    <b>{oculto ? "••••" : r.texto}</b>
                  </span>
                  <button type="button" className="boton texto" onClick={() => (setRecuerdo(r), setAbierta("recuerdo"))}>
                    Cambiar
                  </button>
                  <button type="button" className="boton texto" onClick={() => void quitarRecuerdo(r)}>
                    Quitar
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="pe-botones">
            <button type="button" className="boton" onClick={() => (setRecuerdo(undefined), setAbierta("recuerdo"))}>
              Añadir algo
            </button>
          </div>
        </section>
        <section className="hoja pe-5" aria-labelledby="pe-ligas">
          <h2 id="pe-ligas">Ligada con</h2>
          {f.ligas.length === 0 ? (
            <p className="gris">Si ya la tienes en «Para regalar», en una cuenta entre amigos o en tu casa, puedes ligarla. No se copia nada.</p>
          ) : (
            <ul className="pe-renglones">
              {f.ligas.map((l) => (
                <li key={l.tipo}>
                  <span className="crece">
                    <small>{NOMBRE_DE_LIGA[l.tipo]}</small>
                    <b>{l.ir ? <Link className="pe-enlace" href={l.ir}>{l.nombre}</Link> : l.nombre}</b>
                    {l.detalle && <small>{l.detalle}</small>}
                  </span>
                  <button type="button" className="boton texto" onClick={() => void quitarLiga(l.tipo)}>
                    Desligar
                  </button>
                </li>
              ))}
            </ul>
          )}
          {ligadas.size < 3 && (
            <div className="pe-botones">
              <button type="button" className="boton" onClick={() => setAbierta("ligas")}>
                Ligar con…
              </button>
            </div>
          )}
        </section>
      </div>

      <section className="hoja" aria-labelledby="pe-charlas">
        <h2 id="pe-charlas">Lo que han hablado</h2>
        {f.charlas.length === 0 ? (
          <p className="gris">Cuando toques «Hablamos» quedará aquí, con una línea de qué.</p>
        ) : (
          <ul className="pe-renglones">
            {f.charlas.map((c) => (
              <li key={c.id}>
                <span className="crece">
                  <b>{c.nota ? (oculto ? "••••" : c.nota) : "Hablaron"}</b>
                </span>
                <span className="der">
                  <b>{diaYMes(c.fecha)}</b>
                  <small>{c.fecha.slice(0, 4)}</small>
                </span>
                <button type="button" className="boton texto" onClick={() => void quitarCharla(c.id)}>
                  Quitar
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="pe-pie">
        <button type="button" className="boton" onClick={() => setAbierta("quitar")}>
          Quitar de mi lista
        </button>
        <p className="gris pe-chica">No se borra nada: queda guardada y puedes traerla de vuelta.</p>
      </div>

      <HojaDePersona persona={p} abierto={abierta === "editar"} onCerrar={() => setAbierta(null)} />
      <HojaDeRecuerdo persona={p} recuerdo={recuerdo} abierto={abierta === "recuerdo"} onCerrar={() => setAbierta(null)} />
      <HojaDeLigas persona={p} abierto={abierta === "ligas"} onCerrar={() => setAbierta(null)} />
      <Confirmar abierto={abierta === "quitar"} titulo={`Quitar a ${p.nombre}`} texto="Sale de tu lista, pero conserva lo que anotaste y lo ligado. Puedes traerla de vuelta cuando quieras." accion="Quitar" ocupado={quitando} onConfirmar={() => void quitar()} onCerrar={() => setAbierta(null)} />
      {hoja}
    </>
  );
}

