import { type FormEvent, useState } from "react";
import { Link } from "wouter";
import { Campo } from "../ui/Campo.tsx";
import "./sesion.css";

/** Para quien no tiene código: deja su nombre y su correo, y quien administra la instancia decide. */
export function SolicitarAcceso() {
  const [nombre, setNombre] = useState("");
  const [correo, setCorreo] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [lista, setLista] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const res = await fetch("/api/solicitudes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nombre: nombre.trim(), correo: correo.trim(), ...(mensaje.trim() ? { mensaje: mensaje.trim() } : {}) }),
      });
      if (res.ok) setLista(true);
      else setError((await res.json().catch(() => null))?.mensaje ?? "No se pudo enviar. Inténtalo otra vez.");
    } catch {
      setError("No hay conexión con Nodo. Revisa tu red e inténtalo otra vez.");
    }
    setOcupado(false);
  }

  return (
    <div className="pagina-acceso">
      <h1 className="titulo-pagina">Solicitar acceso</h1>
      {lista ? (
        <div className="hoja" role="status">
          <h2>Solicitud enviada</h2>
          <p>Si te dan acceso, te escribirán a {correo.trim()} con un enlace para crear tu cuenta.</p>
        </div>
      ) : (
        <>
          <p className="intro">Nodo es por invitación. Deja tu correo y, si te dan acceso, te llegará un enlace para crear tu cuenta.</p>
          <div className="hoja">
            <form className="formulario" onSubmit={enviar} noValidate>
              <Campo etiqueta="Nombre" autoComplete="name" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} required />
              <Campo etiqueta="Correo" type="email" autoComplete="email" value={correo} onChange={(e) => setCorreo(e.target.value)} maxLength={254} required />
              <Campo etiqueta="Para qué la quieres (opcional)" value={mensaje} onChange={(e) => setMensaje(e.target.value)} maxLength={500} />
              {error && (
                <p className="error-formulario" role="alert">
                  {error}
                </p>
              )}
              <button className="boton pri" type="submit" disabled={ocupado || !nombre.trim() || !correo.includes("@")}>
                Enviar solicitud
              </button>
            </form>
          </div>
          <p className="pie">
            Qué se hace con estos datos: <Link href="/privacidad">aviso de privacidad</Link>.
          </p>
        </>
      )}
      <p className="pie">
        ¿Ya tienes cuenta? <Link href="/entrar">Entrar</Link>
      </p>
    </div>
  );
}
