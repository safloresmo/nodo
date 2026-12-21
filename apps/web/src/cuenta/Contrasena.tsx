import { type FormEvent, useState } from "react";
import { clienteAuth, mensajeDeAuth } from "../sesion/cliente.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";

export function Contrasena() {
  const avisar = useAviso();
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [repetida, setRepetida] = useState("");
  const [cerrarOtras, setCerrarOtras] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const corta = nueva.length > 0 && nueva.length < 10;
  const distinta = repetida.length > 0 && repetida !== nueva;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    const { error } = await clienteAuth.changePassword({ currentPassword: actual, newPassword: nueva, revokeOtherSessions: cerrarOtras });
    if (error) setError(mensajeDeAuth(error, "No se pudo cambiar la contraseña."));
    else {
      setActual("");
      setNueva("");
      setRepetida("");
      avisar(cerrarOtras ? "Contraseña cambiada; las demás sesiones se cerraron" : "Contraseña cambiada");
    }
    setOcupado(false);
  }

  return (
    <section className="hoja" aria-labelledby="t-contrasena">
      <h2 id="t-contrasena">Contraseña</h2>
      <form className="formulario" onSubmit={enviar} noValidate>
        <Campo etiqueta="Contraseña actual" type="password" autoComplete="current-password" value={actual} onChange={(e) => setActual(e.target.value)} required />
        <Campo etiqueta="Contraseña nueva" type="password" autoComplete="new-password" value={nueva} onChange={(e) => setNueva(e.target.value)} error={corta ? "Necesita al menos 10 caracteres." : null} ayuda="Al menos 10 caracteres." required />
        <Campo etiqueta="Repite la contraseña nueva" type="password" autoComplete="new-password" value={repetida} onChange={(e) => setRepetida(e.target.value)} error={distinta ? "No coincide con la nueva." : null} required />
        <label className="casilla-linea">
          <input type="checkbox" checked={cerrarOtras} onChange={(e) => setCerrarOtras(e.target.checked)} />
          <span>Cerrar mis demás sesiones</span>
        </label>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="pie-hoja">
          <button type="submit" className="boton pri" disabled={ocupado || !actual || nueva.length < 10 || repetida !== nueva}>
            Cambiar contraseña
          </button>
        </div>
      </form>
    </section>
  );
}
