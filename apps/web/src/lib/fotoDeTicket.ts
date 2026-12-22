const LADO_MAXIMO = 2000;
const CALIDAD = 0.82;
const TOPE = 5 * 1024 * 1024;

/** Reduce la foto en el navegador (2000 px de lado mayor, WebP o JPEG): el texto del ticket se lee y no viajan EXIF ni ubicación. */
export async function reducirFoto(archivo: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(archivo);
  } catch {
    throw new Error("No se pudo abrir esa imagen. Prueba con otra foto.");
  }
  try {
    const escala = Math.min(1, LADO_MAXIMO / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * escala));
    canvas.height = Math.max(1, Math.round(bitmap.height * escala));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("El navegador no pudo preparar la foto.");
    // lo transparente no debe quedar negro si cae a JPEG
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const webp = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", CALIDAD));
    const blob = webp?.type === "image/webp" ? webp : await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", CALIDAD));
    if (!blob) throw new Error("El navegador no pudo preparar la foto.");
    if (blob.size > TOPE) throw new Error("La foto pesa más de 5 MB aun reducida. Elige otra.");
    return blob;
  } finally {
    bitmap.close();
  }
}

/** La vista previa va como data: porque la política de contenido no admite blob: en las imágenes. */
export const vistaPrevia = (foto: Blob) =>
  new Promise<string>((listo, fallo) => {
    const lector = new FileReader();
    lector.onload = () => listo(lector.result as string);
    lector.onerror = () => fallo(new Error("No se pudo abrir esa imagen. Prueba con otra foto."));
    lector.readAsDataURL(foto);
  });

/** Sube la foto ya reducida al movimiento. Lanza con un texto claro si no se pudo. */
export async function subirTicket(registro: string, foto: Blob): Promise<void> {
  let r: Response;
  try {
    r = await fetch(`/api/ticket/${registro}`, { method: "POST", credentials: "same-origin", headers: { "content-type": foto.type }, body: foto });
  } catch {
    throw new Error("no hay conexión con Nodo");
  }
  if (r.ok) return;
  const d = (await r.json().catch(() => ({}))) as { error?: string };
  throw new Error(d.error ?? "Nodo no la aceptó");
}
