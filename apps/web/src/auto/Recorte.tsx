import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";

/** Todas las fotos de un auto se guardan con esta forma: así la tarjeta y la ficha las muestran sin cortar el auto. */
export const FORMA_DE_FOTO = 5 / 3;
const LADO = 1600;

interface Vista {
  x: number;
  y: number;
  ancho: number;
  alto: number;
}

/** La parte de la foto que se ve: la forma fija, acercada `zoom` veces y centrada en (cx, cy) sin salirse de la imagen. */
function region(nw: number, nh: number, zoom: number, cx: number, cy: number): Vista {
  const base = nw / nh >= FORMA_DE_FOTO ? { ancho: nh * FORMA_DE_FOTO, alto: nh } : { ancho: nw, alto: nw / FORMA_DE_FOTO };
  const ancho = base.ancho / zoom;
  const alto = base.alto / zoom;
  return { ancho, alto, x: Math.min(nw - ancho, Math.max(0, cx - ancho / 2)), y: Math.min(nh - alto, Math.max(0, cy - alto / 2)) };
}

/**
 * Elegir qué parte de una foto se ve: se arrastra, se acerca con el control o se mueve con las flechas. Entrega la foto ya recortada.
 * `fuente` es una dirección de la propia página (la foto guardada o una vista previa en data:).
 */
export function Recorte({ fuente, alTerminar, alCancelar }: { fuente: string; alTerminar: (foto: Blob) => void; alCancelar: () => void }) {
  const img = useRef<HTMLImageElement>(null);
  const marco = useRef<HTMLDivElement>(null);
  const [medidas, setMedidas] = useState<{ nw: number; nh: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [centro, setCentro] = useState<{ cx: number; cy: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const arrastre = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const i = new Image();
    i.onload = () => {
      setMedidas({ nw: i.naturalWidth, nh: i.naturalHeight });
      setCentro({ cx: i.naturalWidth / 2, cy: i.naturalHeight / 2 });
    };
    i.onerror = () => setError("No se pudo abrir esa imagen.");
    i.src = fuente;
  }, [fuente]);

  if (error) return <p role="alert">{error}</p>;
  if (!medidas || !centro) return <p className="auto-chica" role="status">Abriendo la foto…</p>;
  const { nw, nh } = medidas;
  const v = region(nw, nh, zoom, centro.cx, centro.cy);
  // los porcentajes son del marco: la foto se coloca sin medir nada
  const estilo = { width: `${(nw / v.ancho) * 100}%`, left: `${(-v.x / v.ancho) * 100}%`, top: `${(-v.y / v.alto) * 100}%` };

  const mover = (dx: number, dy: number) => {
    const r = region(nw, nh, zoom, centro.cx + dx, centro.cy + dy);
    setCentro({ cx: r.x + r.ancho / 2, cy: r.y + r.alto / 2 });
  };
  const alAcercar = (z: number) => {
    const r = region(nw, nh, z, centro.cx, centro.cy);
    setZoom(z);
    setCentro({ cx: r.x + r.ancho / 2, cy: r.y + r.alto / 2 });
  };
  const alPresionar = (e: PointerEvent) => {
    arrastre.current = { x: e.clientX, y: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const alArrastrar = (e: PointerEvent) => {
    const a = arrastre.current;
    const caja = marco.current?.getBoundingClientRect();
    if (!a || !caja) return;
    mover((-(e.clientX - a.x) / caja.width) * v.ancho, (-(e.clientY - a.y) / caja.height) * v.alto);
    arrastre.current = { x: e.clientX, y: e.clientY };
  };
  const alTeclear = (e: KeyboardEvent) => {
    const paso = v.ancho * 0.05;
    const mapa: Record<string, [number, number]> = { ArrowLeft: [-paso, 0], ArrowRight: [paso, 0], ArrowUp: [0, -paso], ArrowDown: [0, paso] };
    const m = mapa[e.key];
    if (!m) return;
    e.preventDefault();
    mover(m[0], m[1]);
  };

  async function listo() {
    const el = img.current;
    if (!el) return;
    const ancho = Math.min(LADO, Math.round(v.ancho));
    const lienzo = document.createElement("canvas");
    lienzo.width = ancho;
    lienzo.height = Math.round(ancho / FORMA_DE_FOTO);
    const ctx = lienzo.getContext("2d");
    if (!ctx) return setError("El navegador no pudo preparar la foto.");
    ctx.drawImage(el, v.x, v.y, v.ancho, v.alto, 0, 0, lienzo.width, lienzo.height);
    const webp = await new Promise<Blob | null>((r) => lienzo.toBlob(r, "image/webp", 0.85));
    const blob = webp?.type === "image/webp" ? webp : await new Promise<Blob | null>((r) => lienzo.toBlob(r, "image/jpeg", 0.85));
    if (!blob) return setError("El navegador no pudo preparar la foto.");
    alTerminar(blob);
  }

  return (
    <div className="auto-recorte-caja">
      <div
        ref={marco}
        className="auto-recorte"
        tabIndex={0}
        role="group"
        aria-label="Encuadre de la foto. Arrastra o usa las flechas para moverla"
        onPointerDown={alPresionar}
        onPointerMove={alArrastrar}
        onPointerUp={() => (arrastre.current = null)}
        onPointerCancel={() => (arrastre.current = null)}
        onKeyDown={alTeclear}
      >
        <img ref={img} src={fuente} alt="" draggable={false} style={estilo} />
      </div>
      <label className="auto-acercar">
        <span>Acercar</span>
        <input type="range" min={1} max={3} step={0.05} value={zoom} onChange={(e) => alAcercar(Number(e.target.value))} aria-valuetext={`${Math.round(zoom * 100)} %`} />
      </label>
      <p className="auto-chica">Elige lo que se ve en la tarjeta y en la ficha: procura que el auto quede entero.</p>
      <div className="auto-recorte-acciones">
        <button type="button" className="boton" onClick={alCancelar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" onClick={() => void listo()}>
          Listo
        </button>
      </div>
    </div>
  );
}
