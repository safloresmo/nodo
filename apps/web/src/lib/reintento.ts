/** Pausas entre reintentos automáticos de una lectura. Cuatro esperas y, a la quinta, se rinde. */
export const PAUSAS_MS = [2_000, 5_000, 10_000, 20_000] as const;

export const MENSAJE_DE_TOPE = "Demasiadas acciones en un minuto. Espera unos segundos y vuelve a intentarlo.";

/** El tope de un minuto, no otros `limite` (un área enorme, el cupo de webhooks): esos no se arreglan esperando unos segundos. */
const VENTANA = /por minuto|en un minuto|demasiados intentos/i;
export const esTopeDeMinuto = (mensaje: string): boolean => VENTANA.test(mensaje);

export interface Espera {
  /** Cuántos reintentos automáticos quedan ya programados. */
  hechos: number;
  hasta: number;
}

/**
 * La siguiente espera, o null si ya se agotaron.
 * `Retry-After` alarga la pausa; no la acorta: un «1» haría insistir enseguida.
 */
export function programar(hechos: number, ahora: number, retryAfterSeg: number | null): Espera | null {
  const pausa = PAUSAS_MS[hechos];
  if (pausa === undefined) return null;
  const pedido = retryAfterSeg != null && retryAfterSeg > 0 ? retryAfterSeg * 1000 : 0;
  return { hechos: hechos + 1, hasta: ahora + Math.max(pausa, pedido) };
}

export function mirar(espera: Espera, ahora: number): { segundos: number; listo: boolean } {
  const falta = espera.hasta - ahora;
  if (falta <= 0) return { segundos: 0, listo: true };
  return { segundos: Math.ceil(falta / 1000), listo: false };
}

/** Segundos de `Retry-After`: un entero, o una fecha HTTP. Cero y lo ilegible no cuentan. */
export function segundosDeRetryAfter(valor: string | null, ahora: number): number | null {
  if (valor == null) return null;
  const texto = valor.trim();
  if (/^\d+$/.test(texto)) {
    const n = Number(texto);
    return n > 0 ? n : null;
  }
  const fecha = Date.parse(texto);
  if (Number.isNaN(fecha)) return null;
  const seg = Math.ceil((fecha - ahora) / 1000);
  return seg > 0 ? seg : null;
}

export interface Reloj {
  ahora(): number;
  /** Programa `fn` para dentro de `ms` y devuelve cómo cancelarla. */
  dentro(ms: number, fn: () => void): () => void;
}

export const relojReal: Reloj = {
  ahora: () => Date.now(),
  dentro: (ms, fn) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
};

export interface Ciclo {
  /** Adelanta el reintento que está en espera, sin gastar otro hueco de la escala. */
  ya(): void;
  cancelar(): void;
  /** Se cumple al terminar: con datos, con un fallo real o con el tope agotado. */
  hecho: Promise<void>;
}

/**
 * Vuelve a pedir una lectura que chocó con el tope. Una escritura no debe pasar por aquí:
 * repetirla podría crear el mismo dato dos veces.
 */
export function cicloDeLectura<T>(opciones: {
  pedir: (intento: number) => Promise<T> | T;
  /** Segundos de `Retry-After`, null si es tope sin cabecera útil, false si es otro error. */
  esTope: (e: unknown) => number | null | false;
  /** null: la petición va en camino. Un número: faltan esos segundos para el reintento. */
  alEspera: (segundos: number | null) => void;
  alExito: (datos: T) => void;
  alFallo: (e: unknown) => void;
  reloj?: Reloj;
}): Ciclo {
  const reloj = opciones.reloj ?? relojReal;
  let generacion = 0;
  let cancelado = false;
  let hechos = 0;
  let fase: "vuelo" | "espera" | "fin" = "vuelo";
  let soltar: (() => void) | null = null;
  let espera: Espera | null = null;
  let ultimo: number | null | undefined;
  let cerrado = false;
  let resolver!: () => void;
  const hecho = new Promise<void>((r) => {
    resolver = r;
  });
  const cerrar = () => {
    if (cerrado) return;
    cerrado = true;
    resolver();
  };
  // La cuenta atrás cambia cada segundo; quien escucha solo se entera cuando el número cambia de verdad.
  const avisar = (segundos: number | null) => {
    if (segundos === ultimo) return;
    ultimo = segundos;
    opciones.alEspera(segundos);
  };
  const pulsar = () => {
    if (cancelado || fase !== "espera" || !espera) return;
    const vista = mirar(espera, reloj.ahora());
    if (vista.listo) {
      soltar?.();
      soltar = null;
      intentar(hechos);
      return;
    }
    avisar(vista.segundos);
    const falta = espera.hasta - reloj.ahora();
    soltar?.();
    soltar = reloj.dentro(Math.min(1_000, Math.max(0, falta)), pulsar);
  };
  const intentar = (intento: number) => {
    if (cancelado) return;
    fase = "vuelo";
    soltar?.();
    soltar = null;
    espera = null;
    const gen = ++generacion;
    avisar(null);
    // `pedir` puede lanzar en el acto: la promesa lo recoge igual.
    Promise.resolve()
      .then(() => opciones.pedir(intento))
      .then(
        (datos) => {
          if (cancelado || gen !== generacion) return;
          fase = "fin";
          opciones.alExito(datos);
          cerrar();
        },
        (e: unknown) => {
          if (cancelado || gen !== generacion) return;
          const tope = opciones.esTope(e);
          if (tope !== false) {
            const siguiente = programar(hechos, reloj.ahora(), tope);
            if (siguiente) {
              hechos = siguiente.hechos;
              espera = siguiente;
              fase = "espera";
              pulsar();
              return;
            }
          }
          fase = "fin";
          opciones.alFallo(e);
          cerrar();
        },
      );
  };
  // Arranca solo: quien lo usa solo guarda el ciclo y espera `hecho`.
  intentar(0);
  return {
    ya: () => {
      if (cancelado || fase !== "espera") return;
      intentar(hechos);
    },
    cancelar: () => {
      if (cancelado) return;
      cancelado = true;
      generacion++;
      fase = "fin";
      soltar?.();
      soltar = null;
      cerrar();
    },
    hecho,
  };
}
