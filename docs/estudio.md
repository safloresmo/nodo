# Estudio: lecturas y cursos

Estudio es un módulo propio (`modules/estudio`). Reúne lo que la plantilla genérica «Estudio» ya guardaba (materias, entregas y exámenes,
apuntes y sesiones) y añade el librero: libros, lecturas, frases y lecciones.

## Lo que guarda

| Colección | Qué es | Origen |
|---|---|---|
| `materias` | Materias y cursos (`tipo`: Materia o Curso), con su avance | plantilla |
| `entregas` | Tareas, proyectos, lecturas y exámenes con su fecha | plantilla |
| `apuntes`, `sesiones` | Apuntes y minutos estudiados | plantilla |
| `libros` | Título, autor, ISBN, páginas, páginas leídas, estado, color del lomo | nueva |
| `lecturas` | Las páginas leídas cada día (de ahí sale el ritmo) | nueva |
| `frases` | Frases guardadas, con su página | nueva |
| `lecciones` | Las lecciones de una materia o curso; su avance sale de ellas | nueva |

No hay tablas nuevas con usuario: todo vive en `records`, así que la seguridad por filas, el historial, la exportación de datos y el
borrado de cuenta ya lo cubren. La migración `0084_estudio.sql` solo añade las reglas de la base y las dos funciones para adoptar o soltar
un área.

## Convertir el área de la plantilla

`estudio.convertir_estudio` (solo personas con la administración del espacio) marca como del módulo las cuatro colecciones de la
plantilla, añade el campo `tipo` a las materias, crea las cuatro nuevas y añade el tablero «Lecturas». No cambia un solo registro: mismos
ids, versiones, autoría e historial. Un tablero que la persona editó se queda y el nuevo va aparte («Semestre (Estudio)»). Repetirla no
cambia nada; con `prueba` solo ensaya; con el `lote` que responde, `estudio.deshacer_conversion_estudio` la devuelve.

## Páginas, ritmo y lomos

- «Leí 20 páginas» es `estudio.leer_paginas`: suma a lo leído sin pasarse del final, marca el libro como «Leyendo» o «Leído» y deja una
  lectura con su fecha.
- «A este ritmo lo acabas el…» usa las páginas leídas en las últimas cuatro semanas entre 28 días. Con menos de tres días de lectura no
  estima y dice por qué: no se adivina.
- El lomo se dibuja con el ancho de las páginas (si no se saben, uno de ancho fijo) y se colorea con lo leído. El color es el que la
  persona elige o, sin elegir, uno que sale del título.

## Open Library y las portadas

Los datos de un libro (por ISBN o por título) los pide el servidor a Open Library: `estudio.buscar_libro`. El conector de la librería
(`modules/nucleo/src/catalogo/servicios`) no encaja: sus autorizaciones son llave u OAuth y Open Library no pide llave. Por eso se usa
la descarga con defensas de red del SDK (solo https a servidores públicos, tiempo y bytes acotados), una petición a la vez y una por
segundo en todo el servidor. Se manda solo el nombre de la aplicación como agente, sin correo ni datos de la persona. Si Open Library no
responde, el libro se añade a mano; las páginas pueden venir vacías y la persona las escribe.

**Portadas: no se usan.** Fuentes consultadas el 2026-12-23:

- <https://openlibrary.org/developers/api>: la API es «para apoyar el ecosistema abierto de libros» y «no pretende ser un respaldo de
  datos en bloque ni infraestructura comercial de mucho tráfico»; 1 petición por segundo sin identificarse, 3 identificándose con un agente
  y un correo. No habla de portadas.
- <https://openlibrary.org/dev/docs/api/covers>: las portadas son para «mostrarse en sitios públicos y no para descarga en bloque»,
  con enlace a `covers.openlibrary.org`, «no hagas rastreo» y 100 peticiones por IP cada 5 minutos para búsquedas por ISBN. No dice bajo
  qué licencia ni derechos se pueden reutilizar las imágenes.

Conclusión: no queda claro qué derechos tienen esas imágenes ni si una app que las guarda o las sirve a cada persona cumple lo que piden;
copiarlas o enlazarlas desde una cuenta privada no es lo que describe «sitio público». Por la regla de la duda, Estudio **dibuja el
lomo** y no usa portadas. Si Open Library publica una licencia explícita para sus portadas, se puede revisar.

## Ligas con el resto

- **Tu día**: las entregas y exámenes que tocan hoy, mañana o se atrasaron (hasta siete días), con un botón «Hecho» para las que no son
  exámenes. Leer no es una tarea con atraso: no hay avisos de lectura.
- **Tu semana** y **Tu año**: páginas leídas y minutos estudiados; los libros terminados mes a mes.
- **Por comprar**: lo comprado se ofrece en `estudio.comprados_de_por_comprar` y `estudio.traer_de_por_comprar` lo pasa al librero. Los
  módulos no se importan entre sí: `apps/api` pasa las acciones de «Por comprar» a `accionesEstudio(...)`, como hace con el Recetario y
  Casa. La persona decide cuáles son libros; Estudio no lo adivina. Nada cambia en «Por comprar».
