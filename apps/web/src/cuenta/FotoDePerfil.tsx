import { vistaPrevia } from "../lib/fotoDeTicket.ts";
import { useState } from "react";
import { useYo } from "../sesion/SesionProvider.tsx";
import { NombreEditable } from "./PerfilEditable.tsx";
import { Avatar } from "../ui/Avatar.tsx";

async function recodificar(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const lado = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas"); canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("No se pudo preparar la foto.");
    ctx.drawImage(bitmap, (bitmap.width - lado) / 2, (bitmap.height - lado) / 2, lado, lado, 0, 0, 256, 256);
    const webp = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.86));
    const blob = webp?.type === "image/webp" ? webp : await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.86));
    if (!blob) throw new Error("El navegador no pudo preparar la foto.");
    if (blob.size > 200 * 1024) throw new Error("La foto reducida pesa más de 200 KB. Elige otra imagen.");
    return blob;
  } finally { bitmap.close(); }
}

export function FotoDePerfil() {
  const yo = useYo(); const [preview, setPreview] = useState<string | null>(null); const [blob, setBlob] = useState<Blob | null>(null); const [mensaje, setMensaje] = useState(""); const [ocupado, setOcupado] = useState(false); const [version, setVersion] = useState(0);
  const elegir = async (file?: File) => { if (!file) return; setMensaje(""); try { const b = await recodificar(file); setBlob(b); setPreview(await vistaPrevia(b)); } catch (e) { setMensaje(e instanceof Error ? e.message : "No se pudo abrir la imagen."); } };
  const guardar = async () => { if (!blob) return; setOcupado(true); try { const r = await fetch("/api/perfil/foto", { method: "PUT", credentials: "same-origin", headers: { "content-type": blob.type }, body: blob }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.mensaje ?? d.error ?? "No se pudo guardar la foto."); setBlob(null); setPreview(null); setVersion(v => v + 1); window.dispatchEvent(new CustomEvent("foto-perfil-cambio", { detail: yo.usuario })); setMensaje("Foto guardada."); } catch (e) { setMensaje(e instanceof Error ? e.message : "No se pudo guardar la foto."); } finally { setOcupado(false); } };
  const quitar = async () => { setOcupado(true); try { const r = await fetch("/api/perfil/foto", { method: "DELETE", credentials: "same-origin" }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error ?? "No se pudo quitar la foto."); setPreview(null); setBlob(null); setVersion(v => v + 1); window.dispatchEvent(new CustomEvent("foto-perfil-cambio", { detail: yo.usuario })); setMensaje("Foto quitada."); } catch (e) { setMensaje(e instanceof Error ? e.message : "No se pudo quitar la foto."); } finally { setOcupado(false); } };
  return <><div className="fila"><Avatar usuario={yo.usuario} nombre={yo.nombre} tamano="grande" decorativo={false}/><div className="crece"><NombreEditable/><div className="pie-hoja"><label className="boton">Cambiar foto<input type="file" accept="image/*" hidden onChange={e => void elegir(e.currentTarget.files?.[0])}/></label><button className="boton" disabled={ocupado} onClick={() => void quitar()}>Quitar</button></div></div></div>{preview && <div className="fila"><img src={preview} alt="Vista previa de la foto de perfil" width="64" height="64" style={{ borderRadius: "50%", objectFit: "cover" }}/><button className="boton pri" disabled={ocupado} onClick={() => void guardar()}>Guardar foto</button></div>}{version > 0 && <Avatar key={version} usuario={yo.usuario} nombre={yo.nombre}/>}{mensaje && <p role="status">{mensaje}</p>}</>;
}
