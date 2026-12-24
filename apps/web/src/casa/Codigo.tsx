import { useRef, useState } from "react";
import { type Consulta, consultar } from "../lib/consulta.ts";

interface Producto {
  codigo: string;
  nombre: string | null;
  marca: string | null;
  cantidad: string | null;
  foto: string | null;
  nutricion: { kcal: number | null; grasa: number | null; azucar: number | null; proteina: number | null; sal: number | null };
  nutriscore: string | null;
}

const nombreDe = (p: Producto) => [p.nombre, p.marca && !p.nombre?.toLowerCase().includes(p.marca.toLowerCase()) ? p.marca : null].filter(Boolean).join(" ");
type Detector = new (o: { formats: string[] }) => { detect: (i: ImageBitmap) => Promise<{ rawValue: string }[]> };
const detector = (): Detector | undefined => (window as unknown as { BarcodeDetector?: Detector }).BarcodeDetector;

/** Escribe o fotografía el código de barras de algo y trae su nombre y datos de Open Food Facts; `alElegir` recibe el nombre. */
export function BuscadorDeCodigo({ alElegir }: { alElegir: (nombre: string) => void }) {
  const [codigo, setCodigo] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [producto, setProducto] = useState<Producto | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const archivo = useRef<HTMLInputElement>(null);

  async function buscar(c = codigo) {
    const limpio = c.replace(/\D/g, "");
    if (limpio.length < 8) return setMensaje("El código tiene entre 8 y 14 números.");
    setBuscando(true);
    setMensaje(null);
    setProducto(null);
    const r: Consulta<Producto> = await consultar<Producto>("barras", { codigo: limpio });
    setBuscando(false);
    if (!r.ok) return setMensaje(r.error);
    if (!r.datos) return setMensaje("Ese código no está en Open Food Facts. Escríbelo a mano.");
    setProducto(r.datos);
  }
  async function fotografiar(f: File | undefined) {
    const D = detector();
    if (!f || !D) return;
    try {
      const hallados = await new D({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] }).detect(await createImageBitmap(f));
      const leido = hallados[0]?.rawValue;
      if (!leido) return setMensaje("No pude leer el código en la foto. Escríbelo.");
      setCodigo(leido);
      await buscar(leido);
    } catch {
      setMensaje("No pude leer el código en la foto. Escríbelo.");
    }
  }

  const n = producto?.nutricion;
  return (
    <div className="casa-codigo">
      <div className="casa-anadir">
        <label className="campo">
          <span>Código de barras</span>
          <input inputMode="numeric" value={codigo} onChange={(e) => setCodigo(e.target.value)} maxLength={20} placeholder="7501055363057" autoComplete="off" />
        </label>
        <button type="button" className="boton" disabled={buscando || !codigo.trim()} onClick={() => void buscar()}>
          {buscando ? "Buscando…" : "Buscar"}
        </button>
        {detector() && (
          <>
            <input ref={archivo} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void fotografiar(e.target.files?.[0])} />
            <button type="button" className="boton" disabled={buscando} onClick={() => archivo.current?.click()}>
              Fotografiar
            </button>
          </>
        )}
      </div>
      {mensaje && (
        <small className="gris" role="status">
          {mensaje}
        </small>
      )}
      {producto && (
        <p className="casa-codigo-hallado" role="status">
          {producto.foto && <img src={producto.foto} alt="" width={48} height={48} loading="lazy" referrerPolicy="no-referrer" />}{" "}
          <button type="button" className="boton pri" onClick={() => alElegir(nombreDe(producto) || producto.codigo)}>
            Usar «{nombreDe(producto) || producto.codigo}»
          </button>
          <small className="gris">
            {[producto.cantidad, n?.kcal != null ? `${Math.round(n.kcal)} kcal por 100 g` : null, n?.azucar != null ? `azúcar ${n.azucar} g` : null, n?.sal != null ? `sal ${n.sal} g` : null, producto.nutriscore ? `Nutri-Score ${producto.nutriscore}` : null].filter(Boolean).join(" · ")}
            {" · Datos de Open Food Facts (ODbL)"}
          </small>
        </p>
      )}
    </div>
  );
}
