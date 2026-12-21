import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { passkeyClient } from "@better-auth/passkey/client";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export const clienteAuth = createAuthClient({ basePath: "/api/auth", plugins: [passkeyClient(), oauthProviderClient(), twoFactorClient()] });

/** Mensaje legible para un error de better-auth. */
export function mensajeDeAuth(error: { status?: number; code?: string; message?: string } | null | undefined, porDefecto: string): string {
  if (!error) return porDefecto;
  if (error.status === 429) return "Demasiados intentos. Espera un minuto y vuelve a probar.";
  if (error.code === "INVALID_CODE") return "Ese código no es correcto o ya venció. Revisa que la hora de tu teléfono sea automática.";
  if (error.code === "INVALID_BACKUP_CODE") return "Ese código de respaldo no sirve. Cada uno se usa una sola vez.";
  if (error.code === "INVALID_TWO_FACTOR_COOKIE") return "Pasó demasiado tiempo. Vuelve a escribir tu correo y contraseña.";
  if (error.code === "ACCOUNT_TEMPORARILY_LOCKED" || error.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE") return "Demasiados códigos fallidos. Espera unos minutos y vuelve a probar.";
  if (error.code === "INVALID_PASSWORD") return "La contraseña no es correcta.";
  if (error.code === "INVALID_EMAIL_OR_PASSWORD" || error.status === 401) return "El correo o la contraseña no coinciden.";
  if (error.code === "sin_permiso" || error.status === 403) return "El código de invitación no es válido o el enlace ya no sirve.";
  if (error.code === "repetido" || error.status === 409) return "Ese nombre de usuario ya está ocupado.";
  if (error.code === "USER_ALREADY_EXISTS" || error.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") return "Ya existe una cuenta con ese correo.";
  if (error.code === "PASSWORD_TOO_SHORT") return "La contraseña necesita al menos 10 caracteres.";
  return error.message || porDefecto;
}
