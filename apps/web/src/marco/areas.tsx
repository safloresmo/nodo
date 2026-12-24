import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ErrorDeAccion, type Lectura, accion, falloDeLectura, leer, previa, segundosSiTope } from "../lib/api.ts";
import { cicloDeLectura, esTopeDeMinuto } from "../lib/reintento.ts";
import { verEstado } from "../sinconexion/motor.ts";
import { Cargable } from "../ui/Estados.tsx";
import { aparte, ordenCompleto } from "./dentro-de-finanzas.ts";

export interface Area {
  area: string;
  nombre: string;
  modulo: string;
  version: number;
  nivel: "leer" | "datos" | "definicion";
  /** Nombre del espacio, para mostrarlo. Para comparar se usa `espacio_id`. */
  espacio: string;
  espacio_id: string;
  personal: boolean;
  /** Administra el espacio del área: puede compartirla y moverla. */
  administras: boolean;
  /** Más de una persona tiene acceso. */
  compartida: boolean;
  colecciones: { coleccion: string; clave: string; nombre: string; a_mano?: boolean }[];
}
export interface Espacio {
  espacio: string;
  nombre: string;
  tipo: "personal" | "compartido";
  rol: "dueno" | "administrador" | "miembro";
}

interface Valor {
  /** En el orden de la persona (lo da el servidor): el mismo en la barra, «Más», la hoja «Áreas», la paleta y el inicio. */
  areas: Area[];
  /** Las que salen como área en la barra, la lista del teléfono, el Inicio y los gestos: sin Impuestos cuando vive dentro de Finanzas. */
  enBarra: Area[];
  espacios: Espacio[];
  /** Cambia el orden: se ve al instante y se guarda en el servidor. `aviso` lo anuncia a quien usa lector de pantalla. */
  ordenar: (ids: string[], aviso?: string) => void;
  /** Texto para la región en vivo, y el fallo visible si el orden no se pudo guardar. */
  anuncio: string;
  fallo: string | null;
  /** Vuelve a pedirlas; la promesa se cumple cuando ya están al día. */
  recargar: () => Promise<void>;
}

const Contexto = createContext<Valor | null>(null);

const MODULOS_CON_ACENTO = ["finanzas", "salud", "trabajo", "casa", "proyectos", "estudio", "viajes", "deseados", "auto", "documentos", "recetario", "mascotas", "personas", "recuerdos", "ver"];
/** El módulo que da acento al contenedor; otro valor no lleva `data-area`. */
export const acentoDe = (modulo: string | undefined): string | undefined => (modulo && MODULOS_CON_ACENTO.includes(modulo) ? modulo : undefined);

type Datos = { areas: Area[]; espacios: Espacio[] };

/** `marco` envuelve los estados de carga y error para que no queden sin barra ni botón de tema. */
export function AreasProvider({ children, marco }: { children: ReactNode; marco: (contenido: ReactNode) => ReactNode }) {
  const [datos, setDatos] = useState<Datos>();
  const [error, setError] = useState<ErrorDeAccion>();
  const [espera, setEspera] = useState<number | null>(null);
  const [anuncio, setAnuncio] = useState("");
  const [fallo, setFallo] = useState<string | null>(null);
  const cadena = useRef<Promise<unknown>>(Promise.resolve());
  const cicloRef = useRef<{ cancelar: () => void } | null>(null);
  const yaRef = useRef<(() => void) | null>(null);
  const areasRef = useRef<Area[]>([]);
  areasRef.current = datos?.areas ?? [];

  // `fresco` salta la caché: tras una escritura hay que ver lo que de verdad quedó
  const traer = useCallback((fresco: boolean) => {
    cicloRef.current?.cancelar();
    const ciclo = cicloDeLectura<Datos>({
      pedir: async (intento) => {
        const salta = fresco || intento > 0;
        const [a, e] = await Promise.all([leer<{ areas: Area[] }>("nucleo.listar_areas", {}, salta), leer<{ espacios: Espacio[] }>("nucleo.listar_espacios", {}, salta)]);
        return { areas: a.areas, espacios: e.espacios };
      },
      esTope: segundosSiTope,
      alEspera: setEspera,
      alExito: (siguientes) => {
        setDatos(siguientes);
        setError(undefined);
        setEspera(null);
      },
      alFallo: (err) => {
        setEspera(null);
        setError(falloDeLectura(err));
      },
    });
    cicloRef.current = ciclo;
    yaRef.current = () => ciclo.ya();
    return ciclo.hecho;
  }, []);
  useEffect(() => {
    let vigente = true;
    void traer(false);
    // abre con las áreas de la última vez; si la dirección pide una que no estaba, se espera a la lista nueva
    void Promise.all([previa<{ areas: Area[] }>("nucleo.listar_areas", {}), previa<{ espacios: Espacio[] }>("nucleo.listar_espacios", {})]).then(([a, e]) => {
      const pedida = /^\/a\/([^/]+)/.exec(location.pathname)?.[1];
      if (!vigente || !a?.datos.areas.length || !e || (pedida && !a.datos.areas.some((x) => x.area === pedida))) return;
      setDatos((d) => d ?? { areas: a.datos.areas, espacios: e.datos.espacios });
    });
    return () => {
      vigente = false;
      cicloRef.current?.cancelar();
    };
  }, [traer]);
  const recargar = useCallback(() => traer(true), [traer]);

  // sin conexión no se reordena: la cola de pendientes solo guarda altas, y un orden que no llega a la cuenta engañaría en otro dispositivo
  const ordenar = useCallback(
    (ids: string[], aviso?: string) => {
      if (verEstado().sinRed) return setFallo("Sin conexión: el orden de las áreas se puede cambiar cuando vuelva la señal.");
      setFallo(null);
      ids = ordenCompleto(areasRef.current, ids);
      setDatos((d) => {
        if (!d) return d;
        const lugar = new Map(ids.map((x, i) => [x, i]));
        return { ...d, areas: [...d.areas].sort((a, b) => (lugar.get(a.area) ?? Infinity) - (lugar.get(b.area) ?? Infinity)) };
      });
      if (aviso) setAnuncio(aviso);
      // los cambios se guardan en fila: el último gana, como en pantalla
      cadena.current = cadena.current.then(() =>
        accion("nucleo.ordenar_areas", { areas: ids }).catch((err) => {
          setFallo(
            err instanceof ErrorDeAccion && err.codigo === "no_disponible"
              ? "Sin conexión: no se guardó el orden de las áreas."
              : err instanceof ErrorDeAccion && esTopeDeMinuto(err.message)
                ? err.message
                : "No se pudo guardar el orden de las áreas.",
          );
          return traer(true);
        }),
      );
    },
    [traer],
  );

  if (!datos) {
    const lectura: Lectura<Datos> = { datos, error: espera != null ? undefined : error, cargando: espera == null && !error, espera: espera ?? undefined, recargar: () => void recargar(), reintentarAhora: () => yaRef.current?.() };
    return <>{marco(<Cargable lectura={lectura} que="tus áreas">{() => null}</Cargable>)}</>;
  }
  return <Dentro datos={datos} recargar={recargar} ordenar={ordenar} anuncio={anuncio} fallo={fallo}>{children}</Dentro>;
}

function Dentro({ datos, children, ...resto }: Pick<Valor, "recargar" | "ordenar" | "anuncio" | "fallo"> & { datos: Datos; children: ReactNode }) {
  const valor = useMemo<Valor>(() => ({ areas: datos.areas, enBarra: aparte(datos.areas), espacios: datos.espacios, ...resto }), [datos, resto.recargar, resto.ordenar, resto.anuncio, resto.fallo]);
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

/** El área de Finanzas dueña de esta colección de cuentas; null fuera de la aplicación (un enlace público) o si es otra colección. */
export function useFinanzasDeCuentas(coleccion: string): string | null {
  const v = useContext(Contexto);
  return v?.areas.find((a) => a.modulo === "finanzas" && a.colecciones.some((c) => c.coleccion === coleccion && c.clave === "cuentas"))?.area ?? null;
}

export function useAreas(): Valor {
  const v = useContext(Contexto);
  if (!v) throw new Error("useAreas fuera de AreasProvider");
  return v;
}
