import { useEffect, useState, useSyncExternalStore } from "react";
import "./logo-de-marca.css";

// El logotipo de una marca (banco, tarjeta, suscripción, comercio). Siempre sale del propio servidor (/api/logo/…); si
// no lo hay todavía, o no existe, queda la inicial sobre el acento del área. La caja tiene tamaño fijo: no mueve nada
// al cargar. Va junto al nombre, así que no lleva texto alternativo propio salvo que se le dé uno (`titulo`).

type Tema = "claro" | "oscuro";

const temaActual = (): Tema => (document.documentElement.dataset.tema === "oscuro" ? "oscuro" : "claro");
function suscribirTema(aviso: () => void) {
  const o = new MutationObserver(aviso);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-tema"] });
  return () => o.disconnect();
}

// el servidor busca los logotipos en segundo plano: un 404 de ahora puede ser un logotipo en unos segundos
const REINTENTOS_MS = [12_000, 45_000];
const falloReciente = new Map<string, number>();

export interface LogoDeMarcaProps {
  /** El id de la marca o el dominio; sin él (o si no carga) se dibuja la inicial. */
  clave: string | null | undefined;
  /** De donde sale la inicial. */
  nombre: string;
  /** Texto alternativo; sin él la imagen es decorativa porque el nombre ya está al lado. */
  titulo?: string;
  tamano?: "chico" | "medio" | "grande";
  /** Sube cuando se pidió volver a buscar: fuerza a bajar la imagen otra vez en vez de usar la guardada en el navegador. */
  version?: number;
  /** Sobre un fondo de color se pide la versión de un tema fijo (la clara sobre lo oscuro), sin importar el de la página. */
  tema?: Tema;
}

export function LogoDeMarca({ clave, nombre, titulo, tamano = "medio", version = 0, tema: temaFijo }: LogoDeMarcaProps) {
  const temaDePagina = useSyncExternalStore(suscribirTema, temaActual, () => "claro" as Tema);
  const tema = temaFijo ?? temaDePagina;
  const [estado, setEstado] = useState<"carga" | "listo" | "falla">(() => (clave && Date.now() - (falloReciente.get(clave) ?? 0) < REINTENTOS_MS[0]! ? "falla" : "carga"));
  const [intento, setIntento] = useState(0);

  // solo al CAMBIAR de marca se vuelve a empezar: reiniciar también al montar tapaba un logotipo que ya había cargado de la memoria
  const [previa, setPrevia] = useState(clave);
  if (previa !== clave) {
    setPrevia(clave);
    setEstado(clave && Date.now() - (falloReciente.get(clave) ?? 0) < REINTENTOS_MS[0]! ? "falla" : "carga");
    setIntento(0);
  }
  useEffect(() => {
    if (estado !== "falla" || !clave || intento >= REINTENTOS_MS.length) return;
    const t = setTimeout(() => {
      setIntento((n) => n + 1);
      setEstado("carga");
    }, REINTENTOS_MS[intento]);
    return () => clearTimeout(t);
  }, [estado, intento, clave]);

  const inicial = nombre.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase() ?? "?";
  return (
    <span className={`logo-marca logo-${tamano}`} role={titulo ? "img" : undefined} aria-label={titulo} aria-hidden={titulo ? undefined : true}>
      <span className="logo-inicial" aria-hidden="true">{inicial}</span>
      {clave && estado !== "falla" && (
        <img
          key={`${clave}:${tema}:${intento}:${version}`}
          className={estado === "listo" ? "listo" : undefined}
          src={`/api/logo/${encodeURIComponent(clave)}?t=${tema}${version ? `&v=${version}` : ""}`}
          alt=""
          width={40}
          height={40}
          draggable={false}
          // la imagen puede estar ya cargada (de la memoria del navegador) cuando se monta: no se espera solo al evento
          ref={(el) => {
            if (el?.complete && el.naturalWidth > 0) setEstado("listo");
          }}
          onLoad={() => setEstado("listo")}
          onError={() => {
            falloReciente.set(clave, Date.now());
            setEstado("falla");
          }}
        />
      )}
    </span>
  );
}
