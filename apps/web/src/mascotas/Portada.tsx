import { type CSSProperties, useState } from "react";
import { Link } from "wouter";
import { useFotoDeAuto } from "../auto/Dibujo.tsx";
import { Mascara } from "../lib/Mascara.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { type FilaDeLosa, LosaDeArea } from "../ui/objetos/LosaDeArea.tsx";
import { Escena } from "./Dibujos.tsx";
import { HojaDeAlimento, HojaDeCuidado, HojaDeMascota, HojaDePeso } from "./Hojas.tsx";
import { useResumen } from "./cambios.ts";
import { type FilaDeMascota, type Toca, anchos, diaYMes, pesoTexto, pesos, subtitulo } from "./datos.ts";
import "./mascotas.css";

/** «Añadir mascota» y «Anotar un cuidado»: van en la cabecera del área y abren sus hojas aquí mismo. */
export function BotonesDeMascotas({ areaId }: { areaId: string }) {
  const { escribe } = useNivel(areaId);
  const resumen = useResumen(areaId);
  const [hoja, setHoja] = useState<"mascota" | "cuidado" | null>(null);
  if (!escribe || !resumen.datos) return null;
  const mascotas = resumen.datos.mascotas;
  return (
    <>
      <button type="button" className="boton" onClick={() => setHoja("mascota")}>
        Añadir mascota
      </button>
      {mascotas.length > 0 && (
        <button type="button" className="boton pri" onClick={() => setHoja("cuidado")}>
          Anotar un cuidado
        </button>
      )}
      <HojaDeMascota areaId={areaId} abierto={hoja === "mascota"} onCerrar={() => setHoja(null)} />
      <HojaDeCuidado areaId={areaId} mascotas={mascotas} abierto={hoja === "cuidado"} onCerrar={() => setHoja(null)} />
    </>
  );
}

const platoDe = (m: FilaDeMascota) => (m.alimento ? { plato: "con" as const, resta: m.alimento.resta } : { plato: "sin" as const, resta: 0 });

/** Su foto propia (la que se sube), si no la de su dirección y, si no hay, su escena dibujada. */
export function FotoOEscena({ m, cargar = "lazy" }: { m: FilaDeMascota; cargar?: "lazy" | "eager" }) {
  const propia = useFotoDeAuto(m.id, false);
  const foto = propia ?? m.foto;
  return foto ? <img src={foto} alt={`Foto de ${m.nombre}`} loading={cargar} /> : <EscenaDeMascota m={m} />;
}

/** La escena de una mascota: su foto si la tiene (y, si no, su dibujo), su cama y su plato con lo que queda. */
export function EscenaDeMascota({ m, className = "" }: { m: FilaDeMascota; className?: string }) {
  return <Escena especie={m.especie} color={m.color} {...platoDe(m)} className={className} />;
}

function diasDeAlimento(m: FilaDeMascota): { texto: string; aviso: boolean } {
  const a = m.alimento;
  if (!a) return { texto: "—", aviso: false };
  if (a.quedan === 0) return { texto: "Se acabó", aviso: true };
  return { texto: `${a.quedan} ${a.quedan === 1 ? "día" : "días"}`, aviso: a.quedan <= 7 };
}

function Tarjeta({ areaId, m, ancho }: { areaId: string; m: FilaDeMascota; ancho: number }) {
  const sigue = m.toca[0];
  const comida = diasDeAlimento(m);
  return (
    <article className={`hoja m-tarjeta${ancho === 12 ? " horizontal" : ""}`} style={{ "--n": ancho } as CSSProperties} data-mascota={m.id}>
      <div className="m-lienzo">
        <FotoOEscena m={m} />
      </div>
      <div className="m-cuerpo">
        <div>
          <h2>
            <Link className="m-enlace" href={`/a/${areaId}/mascota/${m.id}`}>
              {m.nombre}
            </Link>
          </h2>
          <p className="m-sub">{subtitulo(m)}</p>
        </div>
        <p className={`m-frase${sigue && sigue.dias < 0 ? " atrasada" : ""}`}>{m.frase}.</p>
        <dl className="m-cifras">
          <div>
            <dt>Pesa</dt>
            <dd>{m.peso ? pesoTexto(m.peso.kilos) : "—"}</dd>
          </div>
          <div>
            <dt>Alimento</dt>
            <dd className={comida.aviso ? "poco" : undefined}>{comida.texto}</dd>
          </div>
          <div>
            <dt>En el año</dt>
            <dd>{Number(m.costo_anio) > 0 ? <Mascara texto={pesos(m.costo_anio)} /> : "—"}</dd>
          </div>
        </dl>
      </div>
    </article>
  );
}

function Toca_({ r, areaId, abrir }: { r: Toca[]; areaId: string; abrir?: ((h: "peso" | "alimento") => void) | undefined }) {
  const filas: FilaDeLosa[] = r.slice(0, 8).map((t) => ({
    clave: `${t.tipo}${t.id}`,
    href: `/a/${areaId}/mascota/${t.mascota}`,
    texto: (
      <>
        {t.texto}
        <small>{t.mascota_nombre}</small>
      </>
    ),
    valor: <span className={t.dias < 0 ? "losa-neg" : undefined}>{t.dias < 0 ? "Atrasado" : t.dias === 0 ? "Hoy" : diaYMes(t.fecha)}</span>,
  }));
  return (
    <LosaDeArea
      clase="m-toca"
      objeto="pata"
      titulo="Lo que toca"
      cifra={String(r.length)}
      frase={r.length === 0 ? "Todo al día" : undefined}
      acciones={
        abrir && (
          <>
            <button type="button" className="boton oscuro" onClick={() => abrir("peso")}>
              Anotar su peso
            </button>
            <button type="button" className="boton" onClick={() => abrir("alimento")}>
              Abrí un costal
            </button>
          </>
        )
      }
      filas={filas}
    />
  );
}

function Vacio({ areaId, puede }: { areaId: string; puede: boolean }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <section className="hoja m-vacio" aria-labelledby="m-vacio-titulo">
      <Escena especie="Otra" color={null} resta={0} plato="sin" className="m-vacio-dibujo" />
      <div>
        <h2 id="m-vacio-titulo">Añade a tu primera mascota</h2>
        <p>Anota sus vacunas, su peso y su alimento y verás qué le toca, cuántos días le quedan de croquetas y cómo va.</p>
        {puede ? (
          <>
            <button type="button" className="boton pri" onClick={() => setAbierta(true)}>
              Añadir mascota
            </button>
            <HojaDeMascota areaId={areaId} abierto={abierta} onCerrar={() => setAbierta(false)} />
          </>
        ) : (
          <p className="gris">Quien administra el área puede añadir la primera.</p>
        )}
      </div>
    </section>
  );
}

function Archivadas({ lista, areaId }: { lista: FilaDeMascota[]; areaId: string }) {
  if (!lista.length) return null;
  return (
    <section className="hoja m-ya-no" aria-labelledby="m-ya-no-titulo">
      <h2 id="m-ya-no-titulo">Ya no están con nosotros</h2>
      <ul className="m-renglones">
        {lista.map((m) => (
          <li key={m.id}>
            <span className="crece">
              <b>
                <Link className="m-enlace-suave" href={`/a/${areaId}/mascota/${m.id}`}>
                  {m.nombre}
                </Link>
              </b>
              <small>{subtitulo(m)}</small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** La portada del área: una tarjeta por mascota con su escena y lo que le toca, y debajo lo que toca de todas. */
export function PanelMascotas({ areaId }: { areaId: string }) {
  const resumen = useResumen(areaId);
  const { escribe } = useNivel(areaId);
  const [hoja, setHoja] = useState<"peso" | "alimento" | null>(null);
  if (resumen.error) return <ErrorCarga que="tus mascotas" error={resumen.error} reintentar={resumen.recargar} />;
  if (!resumen.datos) return <Cargando que="tus mascotas" />;
  const r = resumen.datos;
  if (r.mascotas.length === 0 && r.archivadas.length === 0) return <Vacio areaId={areaId} puede={escribe} />;
  const medidas = anchos(r.mascotas.length);
  return (
    <div className="m-portada">
      <div className="m-doce">
        <Toca_ r={r.lo_que_toca} areaId={areaId} abrir={escribe && r.mascotas.length > 0 ? setHoja : undefined} />
      </div>
      {r.mascotas.length > 0 && (
        <div className="m-tarjetas">
          {r.mascotas.map((m, i) => (
            <Tarjeta key={m.id} areaId={areaId} m={m} ancho={medidas[i]!} />
          ))}
        </div>
      )}
      {escribe && r.mascotas.length > 0 && (
        <>
          <HojaDePeso areaId={areaId} mascotas={r.mascotas} abierto={hoja === "peso"} onCerrar={() => setHoja(null)} />
          <HojaDeAlimento areaId={areaId} mascotas={r.mascotas} abierto={hoja === "alimento"} onCerrar={() => setHoja(null)} />
        </>
      )}
      <Archivadas lista={r.archivadas} areaId={areaId} />
    </div>
  );
}
