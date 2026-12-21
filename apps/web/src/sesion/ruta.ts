/** Solo rutas internas: evita que `?volver=` mande a otro sitio. */
export const rutaSegura = (v: string | null): string => (v && v.startsWith("/") && !v.startsWith("//") ? v : "/");
