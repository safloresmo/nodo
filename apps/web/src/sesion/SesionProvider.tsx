import { type ReactNode, Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { quitarEsteDispositivo } from "../avisos/push.ts";
import { ErrorDeAccion, accion, avisarSinSesion, falloDeLectura, leer, olvidarLecturas, segundosSiTope } from "../lib/api.ts";
import { cicloDeLectura } from "../lib/reintento.ts";
import { iniciarEnVivo } from "../lib/enVivo.ts";
import { abrirHoja, confirmarPersona, enviarAhora, guardarYo, iniciarMotor, marcarRed, olvidarTodo, olvidarYo, verEstado, yoGuardado } from "../sinconexion/motor.ts";

const SesionVencida = lazy(() => import("./SesionVencida.tsx").then((m) => ({ default: m.SesionVencida })));

export interface Yo {
  usuario: string;
  nombre_de_usuario: string;
  nombre: string;
  zona_horaria: string;
  operador: boolean;
  /** Las invitaciones sin contestar al abrir la sesión; el aviso las vuelve a contar después. */
  invitaciones_pendientes?: number;
}

export type Sesion =
  | { estado: "cargando" }
  | { estado: "esperando"; segundos: number }
  | { estado: "fuera" }
  | { estado: "error"; error: ErrorDeAccion }
  | { estado: "dentro"; yo: Yo };

interface Valor {
  sesion: Sesion;
  /** Vuelve a preguntar quién soy; se llama tras entrar, registrarse o salir. */
  recargar: () => Promise<void>;
  /** Adelanta la espera del tope, si la hay. */
  reintentarAhora: () => void;
  cerrarSesion: () => Promise<void>;
}

/** Aquí no se abre con la última persona: son pantallas de entrar, o de quien no tiene cuenta. */
const SIN_PERSONA = /^\/(entrar|registro|solicitar-acceso|invitacion|privacidad|e)(\/|$)/;

const Contexto = createContext<Valor | null>(null);

export function SesionProvider({ children }: { children: ReactNode }) {
  const [sesion, setSesion] = useState<Sesion>({ estado: "cargando" });
  const [vencida, setVencida] = useState(false);
  const actual = useRef(sesion);
  actual.current = sesion;
  const cicloRef = useRef<{ cancelar: () => void } | null>(null);
  const yaRef = useRef<(() => void) | null>(null);
  /** Quien se pintó antes de que el servidor contestara; null cuando ya contestó. */
  const supuesta = useRef<string | null>(null);
  const contestada = useRef(false);

  // `quien_soy` es una lectura: si el tope la frena, se espera. `accion` no, porque también escribe.
  const recargar = useCallback(() => {
    cicloRef.current?.cancelar();
    olvidarLecturas();
    const ciclo = cicloDeLectura<Yo>({
      pedir: async () => {
        try {
          return await leer<Yo>("nucleo.quien_soy", {}, true);
        } catch (e) {
          const error = e instanceof ErrorDeAccion ? e : new ErrorDeAccion("no_disponible", "Nodo no respondió.");
          if (error.codigo !== "no_disponible") throw error;
          // sin señal se abre con la última persona que entró en este teléfono
          const guardada = await yoGuardado<Yo>();
          if (!guardada) throw error;
          marcarRed(false);
          return guardada;
        }
      },
      esTope: segundosSiTope,
      alEspera: (segundos) => {
        if (supuesta.current) return;
        if (segundos == null) setSesion((s) => (s.estado === "dentro" ? s : { estado: "cargando" }));
        else setSesion((s) => (s.estado === "esperando" && s.segundos === segundos ? s : { estado: "esperando", segundos }));
      },
      alExito: (yo) => {
        const antes = supuesta.current;
        supuesta.current = null;
        contestada.current = true;
        if (antes && antes !== yo.usuario) {
          // lo que se pintó es de otra persona: se oculta ya y se abre de nuevo con la correcta
          document.documentElement.style.visibility = "hidden";
          return void guardarYo(yo).then(() => location.assign("/"));
        }
        confirmarPersona(yo.usuario);
        void guardarYo(yo);
        setSesion({ estado: "dentro", yo });
      },
      alFallo: (e) => {
        const error = falloDeLectura(e);
        supuesta.current = null;
        contestada.current = true;
        if (error.codigo === "sin_sesion") {
          // sin sesión, la próxima vez no se abre con sus datos
          confirmarPersona(null);
          void olvidarYo();
        }
        setSesion(error.codigo === "sin_sesion" ? { estado: "fuera" } : { estado: "error", error });
      },
    });
    cicloRef.current = ciclo;
    yaRef.current = () => ciclo.ya();
    return ciclo.hecho;
  }, []);

  useEffect(() => {
    void recargar();
    if (!SIN_PERSONA.test(location.pathname))
      void yoGuardado<Yo>().then((yo) => {
        if (!yo || contestada.current) return;
        supuesta.current = yo.usuario;
        setSesion({ estado: "dentro", yo });
      });
    return () => cicloRef.current?.cancelar();
  }, [recargar]);

  // lo guardado y la cola son de esta persona; se sueltan al cambiar de sesión
  const persona = sesion.estado === "dentro" ? sesion.yo.usuario : null;
  useEffect(() => (persona ? iniciarMotor(persona) : undefined), [persona]);
  useEffect(() => (persona ? iniciarEnVivo() : undefined), [persona]);

  // una acción que responde «sin sesión» con la pantalla ya abierta: pide entrar encima, sin perder lo escrito
  useEffect(() => avisarSinSesion(() => actual.current.estado === "dentro" && !supuesta.current && setVencida(true)), []);

  // quien vuelve a entrar puede ser otra persona: sus datos no deben quedar sobre lo que había en pantalla
  const entrarDeNuevo = useCallback(async () => {
    const antes = actual.current.estado === "dentro" ? actual.current.yo.usuario : null;
    olvidarLecturas();
    const yo = await accion<Yo>("nucleo.quien_soy");
    if (yo.usuario !== antes) {
      // lo que hay en pantalla es de la persona anterior: se oculta ya, sin esperar a que cargue la recarga
      document.documentElement.style.visibility = "hidden";
      return void location.assign("/");
    }
    confirmarPersona(yo.usuario);
    setSesion({ estado: "dentro", yo });
    setVencida(false);
    void enviarAhora(true);
  }, []);

  const cerrarSesion = useCallback(async () => {
    // lo que espera enviarse es de esta persona: se decide antes de salir, no se pierde en silencio
    if (verEstado().renglones.length) {
      abrirHoja(true);
      throw new ErrorDeAccion("pendientes", "Tienes envíos pendientes: envíalos o descártalos para cerrar sesión.");
    }
    // quitar el dispositivo de los avisos pide sesión: va antes de salir
    await quitarEsteDispositivo().catch(() => {});
    const salio = await (await import("./cliente.ts")).clienteAuth.signOut().then((r) => !r?.error, () => false);
    if (!salio) throw new ErrorDeAccion("no_disponible", "Para cerrar sesión hace falta conexión con Nodo.");
    olvidarLecturas();
    confirmarPersona(null);
    await olvidarTodo();
    setSesion({ estado: "fuera" });
  }, []);

  const reintentarAhora = useCallback(() => yaRef.current?.(), []);
  const valor = useMemo(() => ({ sesion, recargar, reintentarAhora, cerrarSesion }), [sesion, recargar, reintentarAhora, cerrarSesion]);
  return (
    <Contexto.Provider value={valor}>
      {children}
      {vencida && (
        <Suspense fallback={null}>
          <SesionVencida abierta alEntrar={entrarDeNuevo} alCerrar={() => setVencida(false)} />
        </Suspense>
      )}
    </Contexto.Provider>
  );
}

export function useSesion(): Valor {
  const v = useContext(Contexto);
  if (!v) throw new Error("useSesion fuera de SesionProvider");
  return v;
}

/** Para pantallas que solo existen con sesión (el marco ya garantiza que la hay). */
export function useYo(): Yo {
  const { sesion } = useSesion();
  if (sesion.estado !== "dentro") throw new Error("useYo sin sesión");
  return sesion.yo;
}
