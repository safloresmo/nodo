import { type FormEvent, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { LogoVivo } from "../marco/LogoVivo.tsx";
import { Campo } from "../ui/Campo.tsx";
import { clienteAuth, mensajeDeAuth } from "./cliente.ts";
import { rutaSegura } from "./ruta.ts";
import { aceptarYDestino } from "./Invitacion.tsx";
import { useSesion } from "./SesionProvider.tsx";
import "./sesion.css";

const USUARIO = /^[a-z0-9_]*$/;

function errorDeUsuario(v: string): string | null {
  if (!v) return null;
  if (!USUARIO.test(v)) return "Solo minúsculas, números y guion bajo.";
  if (v.length < 3) return "Mínimo 3 caracteres.";
  if (v.length > 30) return "Máximo 30 caracteres.";
  return null;
}

export function Registro() {
  const { recargar } = useSesion();
  const [, ir] = useLocation();
  const busqueda = new URLSearchParams(useSearch());
  const enlace = busqueda.get("enlace");
  const volver = busqueda.get("volver");
  const [nombre, setNombre] = useState("");
  const [usuario, setUsuario] = useState("");
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");
  const [codigo, setCodigo] = useState(busqueda.get("codigo") ?? "");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const errUsuario = errorDeUsuario(usuario);
  const errClave = clave && clave.length < 10 ? "Mínimo 10 caracteres." : null;
  const completo = nombre.trim() && usuario.length >= 3 && !errUsuario && correo && clave.length >= 10 && (enlace || codigo.trim());

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    const cabecera = enlace ? { "x-nodo-enlace": enlace } : { "x-nodo-invitacion": codigo.trim() };
    const { error } = await clienteAuth.signUp.email({
      name: nombre.trim(),
      username: usuario,
      email: correo.trim(),
      password: clave,
      fetchOptions: { headers: cabecera },
    } as Parameters<typeof clienteAuth.signUp.email>[0]);
    if (error) {
      setError(mensajeDeAuth(error, "No se pudo crear la cuenta. Inténtalo otra vez."));
      setOcupado(false);
      return;
    }
    await recargar();
    let destino = rutaSegura(volver);
    if (enlace) {
      try {
        const area = await aceptarYDestino(enlace);
        if (!volver) destino = area;
      } catch {
        // la cuenta ya existe: la página de la invitación explica qué pasó con el enlace
        ir(`/invitacion/${encodeURIComponent(enlace)}`, { replace: true });
        return;
      }
    }
    ir(destino, { replace: true });
  }

  const aEntrar = volver ? `/entrar?volver=${encodeURIComponent(volver)}` : enlace ? `/entrar?volver=${encodeURIComponent(`/invitacion/${enlace}`)}` : "/entrar";
  return (
    <div className="pagina-acceso">
      <LogoVivo />
      <h1 className="titulo-pagina">Crear cuenta</h1>
      <p className="intro">{enlace ? "Te invitaron a un espacio. Crea tu cuenta y entras directo." : <>El registro es solo por invitación. ¿No tienes código? <Link href="/solicitar-acceso">Solicita acceso</Link>.</>}</p>
      <div className="hoja">
        <form className="formulario" onSubmit={enviar} noValidate>
          <Campo etiqueta="Nombre" autoComplete="name" value={nombre} onChange={(e) => setNombre(e.target.value)} required />
          <Campo
            etiqueta="Nombre de usuario"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            ayuda="De 3 a 30: minúsculas, números y guion bajo."
            error={errUsuario}
            value={usuario}
            onChange={(e) => setUsuario(e.target.value)}
            required
          />
          <Campo etiqueta="Correo" type="email" autoComplete="email" value={correo} onChange={(e) => setCorreo(e.target.value)} required />
          <Campo etiqueta="Contraseña" type="password" autoComplete="new-password" ayuda="Mínimo 10 caracteres." error={errClave} value={clave} onChange={(e) => setClave(e.target.value)} required />
          {!enlace && <Campo etiqueta="Código de invitación" autoComplete="off" spellCheck={false} value={codigo} onChange={(e) => setCodigo(e.target.value)} required />}
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <button className="boton pri" type="submit" disabled={ocupado || !completo}>
            Crear cuenta
          </button>
        </form>
      </div>
      <p className="pie">
        Antes de crear tu cuenta, lee el <Link href="/privacidad">aviso de privacidad</Link>: dice qué se guarda y quién puede verlo.
      </p>
      <p className="pie">
        ¿Ya tienes cuenta? <Link href={aEntrar}>Entrar</Link>
      </p>
    </div>
  );
}
