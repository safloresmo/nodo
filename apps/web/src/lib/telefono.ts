/** El teléfono en que se está usando Nodo, por lo que dice el navegador; null en una computadora o una tableta. Los pagos con el teléfono solo se conectan desde él. */
export function telefonoActual(ua: string = navigator.userAgent): "iphone" | "android" | null {
  if (/iPhone|iPod/.test(ua)) return "iphone";
  // una tableta Android no dice «Mobile»
  return /Android/i.test(ua) && /Mobile/i.test(ua) ? "android" : null;
}
