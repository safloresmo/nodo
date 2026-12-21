# 0012 — Sin conexión: lectura de lo último visto y altas con huella

Estado: propuesto · 2026-12-14

## Contexto

Nodo se usa sobre todo instalado en la pantalla de inicio de un iPhone, donde la señal falla en el metro, en un tianguis o en modo avión. La Fase 4 pide que la aplicación abra sin señal con lo último que se vio y que un gasto capturado sin red llegue solo, una vez, al volver. El servidor ya garantiza lo segundo: las acciones que crean aceptan `huella` y responden `repetido` si llega dos veces.

Lo que el iPhone permite, comprobado en fuentes de WebKit y MDN (2026-12-14):

- Los avisos push existen solo en aplicaciones web añadidas a la pantalla de inicio (iOS 16.4 o más) y el permiso se pide como respuesta directa a un toque (webkit.org/blog/13878).
- Safari no tiene sincronización en segundo plano (`SyncManager`, bug 182565 de WebKit): nada se envía con la aplicación cerrada.
- Safari del iPhone no admite `share_target` (bug 194593) ni los `shortcuts` del manifiesto.
- El borrado de datos tras siete días sin usar el sitio no se aplica igual a las aplicaciones de la pantalla de inicio: llevan su propio contador de días de uso y WebKit no espera que se borre su información (webkit.org/blog/10218). Aun así el almacenamiento es «mejor esfuerzo» y puede expulsarse con poco espacio (webkit.org/blog/14403).

## Decisión

- **Un trabajador de servicio propio** (`apps/web/public/sw.js`, sin bibliotecas) guarda el cascarón (HTML, guion, estilos, letra, iconos) en una caché por versión. El HTML se sirve siempre de la misma versión que los guiones que pide; una versión nueva se instala, espera y se aplica cuando la persona toca «Actualizar» o, sin nada escrito a medias, al salir de la aplicación. Nunca guarda respuestas de la API, de la autenticación, de MCP ni de los widgets.
- **Lo que se lee sin señal vive en IndexedDB, por persona**: una lista cerrada de lecturas (estructura, tableros, lo que piden los formularios de captura), con tope de 5 MB por persona y caducidad de 30 días. Cada valor lleva a la persona en la clave y en el contenido; «Salir» lo borra todo; quien entra con otra cuenta suelta lo ajeno. La franja dice «Sin conexión · datos de hace X». Nada importante vive solo ahí: son copias.
- **La cola** guarda solo altas de `finanzas.registrar_movimiento` y `nucleo.crear_registro`, cada una con su `huella` (la misma del formulario). Se manda sola, una por una y en orden, bajo un candado del navegador, al abrir la aplicación, al volver la red y al volver a la pestaña (no hay sincronización en segundo plano). Un rechazo o una confirmación pendiente se muestran para que la persona decida; no se descartan solos. Lo que pide confirmación o aprobación (desde $5,000) no se encola: exige conexión. Cambiar y archivar exigen conexión.
- **Cerrar sesión** con envíos pendientes abre la hoja «Por enviar» y no sale hasta que se envíen o se descarten.
- **Compartir y atajos** se declaran en el manifiesto y se atienden en la web (`/compartir`, `?capturar`, `?buscar`) donde el sistema los admite; en el iPhone no funcionan y el README documenta la alternativa de un Atajo de Apple que llama a la API.

## Alternativas

- Workbox o un complemento de Vite para aplicaciones instalables: dependencia y código ajeno para tres reglas.
- Guardar respuestas de la API en el trabajador: mezclaría a dos personas en un teléfono compartido.
- Servir el HTML primero de la red: una página nueva pediría guiones que la versión instalada no tiene guardados y la aplicación quedaría a medias al perder la señal.
- Cola en el trabajador con sincronización en segundo plano: no existe en Safari.
- Edición sin conexión con resolución de conflictos: lo que se crea no tiene conflictos; lo que se cambia sí.

## Consecuencias

- Sin conflictos de versión: el servidor no distingue una escritura encolada de una normal.
- Lo pendiente se ve aparte («Por enviar: −120.50 de Efectivo»); los saldos guardados no se recalculan en el teléfono.
- Si el teléfono expulsa el almacenamiento con envíos pendientes, se pierden: por eso la barra lo muestra y se intenta enviar en cada apertura.
- Las lecturas sin señal solo existen si se vieron antes con señal; los formularios de captura se precargan al abrir la aplicación.
- La cola de otra persona que dejó envíos pendientes en el teléfono se conserva, invisible, hasta que ella vuelva a entrar.
