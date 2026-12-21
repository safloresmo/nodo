/**
 * Política de contenido de la web: todo es propio (la letra y los estilos viajan en /assets).
 * `guiones` son los hashes de los guiones en línea de index.html; sin ellos no corre ninguno.
 */
export function politicaDeContenido(guiones: string[] = []): string {
  return [
    "default-src 'self'",
    `script-src 'self'${guiones.map((h) => ` 'sha256-${h}'`).join("")}`,
    // la web usa style={{…}} en varios componentes
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
