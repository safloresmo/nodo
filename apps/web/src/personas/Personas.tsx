import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Disco, Orbitas } from "./Dibujos.tsx";
import { useHablamos } from "./Hablamos.tsx";
import { HojaDePersona, HojaDePrivacidad } from "./Hojas.tsx";
import { escribir, mensajeDe, usePersonas } from "./cambios.ts";
import { CIRCULOS, type Lectura, type Persona, cuando, diaMesDe, porCirculo } from "./datos.ts";
import "./personas.css";

// La portada de Personas (en Yo, sin área): tu gente en órbitas, a quién quizá quieras saludar, los cumpleaños que vienen y todos por
// círculo. Es solo tuya. Nada de rachas ni de rojo: lo que toca se dice con calma.

export function PaginaDePersonas() {
  const lectura = usePersonas();
  const [hoja, setHoja] = useState<"persona" | "privacidad" | null>(null);
  const [, ir] = useLocation();
  return (
    <div className="pagina pe-pagina" data-area="personas">
      <Atras a="/yo" nombre="Yo" />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Personas</h1>
        <div className="botones">
          <button type="button" className="boton" onClick={() => setHoja("privacidad")} disabled={lectura.datos === undefined}>
            Privacidad
          </button>
          <button type="button" className="boton pri" onClick={() => setHoja("persona")} disabled={lectura.datos === undefined}>
            Añadir persona
          </button>
        </div>
      </div>
      <Cargable lectura={lectura} que="tu gente">
        {(l) => (
          <>
            <Portada l={l} alAnadir={() => setHoja("persona")} />
            <HojaDePersona abierto={hoja === "persona"} onCerrar={() => setHoja(null)} alAnadir={(id) => ir(`/personas/${id}`)} />
            <HojaDePrivacidad abierta={l.abierta_a_llaves} abierto={hoja === "privacidad"} onCerrar={() => setHoja(null)} />
          </>
        )}
      </Cargable>
    </div>
  );
}

function Portada({ l, alAnadir }: { l: Lectura; alAnadir: () => void }) {
  const { hablar, ocupada, hoja } = useHablamos();
  if (l.personas.length === 0) {
    return (
      <section className="hoja pe-vacio" aria-labelledby="pe-vacio-titulo">
        <Orbitas personas={[]} />
        <div>
          <h2 id="pe-vacio-titulo">Las personas que te importan</h2>
          <p>Añade a quienes quieres tener cerca y dile a Nodo cada cuánto quieres hablarles. Un toque en «Hablamos» y queda anotado, con una línea de qué. Sin rachas ni reproches: solo para que nadie importante se pierda.</p>
          <button type="button" className="boton pri" onClick={alAnadir}>
            Añadir persona
          </button>
          <p className="gris pe-chica">Solo es tuyo. No lee tus contactos ni tus mensajes: lo escribes tú.</p>
        </div>
      </section>
    );
  }
  const por = new Map(l.personas.map((p) => [p.id, p]));
  const saludar = l.para_saludar.map((id) => por.get(id)!).slice(0, 8);
  const cumples = l.cumples.map((id) => por.get(id)!);
  const grupos = porCirculo(l.personas);
  return (
    <div className="pe-portada">
      <div className="pe-doce">
        <section className="hoja pe-mapa" aria-labelledby="pe-mapa-titulo">
          <h2 id="pe-mapa-titulo">Tu gente</h2>
          <Orbitas personas={l.personas} />
          <ul className="pe-leyenda" aria-label="Cuántas personas hay en cada círculo">
            {CIRCULOS.map((c) => (
              <li key={c.circulo}>
                <span>{c.corto}</span>
                <b>{l.personas.filter((p) => p.circulo === c.circulo).length}</b>
              </li>
            ))}
          </ul>
        </section>
        <div className="pe-lado">
          <section className="hoja" aria-labelledby="pe-saludar-titulo">
            <h2 id="pe-saludar-titulo">Para saludar</h2>
            {saludar.length === 0 ? (
              <p className="gris">Estás al día con todos, sin prisa. Cuando pase el ritmo que elegiste con alguien, aparecerá aquí.</p>
            ) : (
              <ul className="pe-renglones">
                {saludar.map((p) => (
                  <Renglon key={p.id} p={p} detalle={p.frase} hablar={hablar} ocupada={ocupada === p.id} />
                ))}
              </ul>
            )}
          </section>
          <section className="hoja" aria-labelledby="pe-cumples-titulo">
            <h2 id="pe-cumples-titulo">Cumpleaños que vienen</h2>
            {cumples.length === 0 ? (
              <p className="gris">Ninguno en los próximos 60 días. Añade el cumpleaños de cada quien al editarla.</p>
            ) : (
              <ul className="pe-renglones">
                {cumples.slice(0, 6).map((p) => (
                  <li key={p.id}>
                    <Disco p={p} />
                    <span className="crece">
                      <b>
                        <Link className="pe-enlace" href={`/personas/${p.id}`}>
                          {p.nombre}
                        </Link>
                      </b>
                      <small>{p.cumple!.texto}</small>
                    </span>
                    <span className="der">
                      <b>{diaMesDe(p.cumple!.mes, p.cumple!.dia)}</b>
                      <small>{cuando(p.cumple!.dias)}</small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
      <div className="pe-circulos-lista">
        {grupos.map((g) => (
          <section key={g.circulo.circulo} className="hoja" aria-labelledby={`pe-c${g.circulo.circulo}`}>
            <h2 id={`pe-c${g.circulo.circulo}`}>
              {g.circulo.nombre}
              <span>{g.personas.length}</span>
            </h2>
            <ul className="pe-renglones">
              {g.personas.map((p) => (
                <Renglon key={p.id} p={p} detalle={p.relacion ? `${p.relacion} · ${p.frase.toLowerCase()}` : p.frase} hablar={hablar} ocupada={ocupada === p.id} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {l.archivadas.length > 0 && <Archivadas lista={l.archivadas} />}
      <p className="pie-pagina">Personas solo guarda lo que tú escribes. No lee tus contactos ni tus mensajes, y nadie más lo ve.</p>
      {hoja}
    </div>
  );
}

function Renglon({ p, detalle, hablar, ocupada }: { p: Persona; detalle: string; hablar: (p: Persona) => Promise<void>; ocupada: boolean }) {
  const oculto = useOculto();
  return (
    <li>
      <Disco p={p} />
      <span className="crece">
        <b>
          <Link className="pe-enlace" href={`/personas/${p.id}`}>
            <Mascara texto={oculto ? "••••" : p.nombre} />
          </Link>
        </b>
        <small>{detalle}</small>
      </span>
      <button type="button" className="boton pe-hablamos" disabled={ocupada} onClick={() => void hablar(p)} aria-label={`Hablamos con ${p.nombre}`}>
        Hablamos
      </button>
    </li>
  );
}

function Archivadas({ lista }: { lista: Lectura["archivadas"] }) {
  return (
    <section className="hoja" aria-labelledby="pe-quitadas">
      <h2 id="pe-quitadas">Quitadas de tu lista</h2>
      <ul className="pe-renglones">
        {lista.map((a) => (
          <li key={a.id}>
            <span className="crece">
              <b>{a.nombre}</b>
              <small>Sigue guardada con todo lo que anotaste</small>
            </span>
            <Restaurar a={a} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Restaurar({ a }: { a: Lectura["archivadas"][number] }) {
  const avisar = useAviso();
  return (
    <button type="button" className="boton" onClick={() => void escribir("personas.archivar_persona", { persona: a.id, version: a.version, restaurar: true }).then(() => avisar(`${a.nombre} volvió a tu lista`)).catch((e) => avisar(mensajeDe(e)))}>
      Traer de vuelta
    </button>
  );
}
