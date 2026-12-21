# 0016 — Ubicar registros con OpenStreetMap

Estado: construido · 2026-12-20 (migración 0048)

Reutiliza la descarga segura (`packages/plugin-sdk/src/descarga.ts`), la cola del ADR 0009 y el patrón de disparador, trabajo y topes del ADR 0014.

## Contexto

Las casas nuevas llegan sin coordenadas ni distancia a las paradas. La capacidad es general: cualquier colección de cualquier área puede pedirla con una convención de campos, sin atarse a un área.

## Decisión

### La convención

- Una colección con campos `lat` y `lng` de tipo `numero`. Cuando un registro vivo tiene `lat` o `lng` vacíos y texto en alguno de `direccion`, `colonia`, `municipio` o `zona`, se encola un trabajo `ubicar`.
- Un disparador sobre `records` (`app.ubicar_del_registro`) lo encola, solo si hay actor y tragando cualquier error: guardar nunca depende de ubicar. Corre con cualquier vía de escritura.
- Al instalar la migración se encolan los registros vivos que ya cumplen la convención, a nombre del dueño del espacio.

### El trabajo (`apps/worker/src/ubicar.ts`)

- Pregunta a Nominatim (`format=jsonv2&limit=1&countrycodes=mx&q=<dirección o colonia>, <municipio>, <zona>`) con `descargar`, agente `Nodo (https://nodo.safloresmo.com)`, 10 s y 200 KB.
- **Política de Nominatim:** como máximo 1 petición por segundo en toda la instalación (`app.ubicar_turno` reparte turnos con una fila única bloqueada; el trabajo espera su turno) y caché por consulta normalizada (minúsculas, sin acentos, espacios colapsados) en `ubicaciones_cache`, por persona. Un «sin resultado» se recuerda 7 días; lo hallado, siempre.
- Escribe **solo campos vacíos**, por `applyChange` (libro incluido) y como la persona que guardó: `lat` y `lng` con 6 decimales y, si existe y está vacío, `ubicacion` (`https://www.google.com/maps?q=<lat>,<lng>`). Motivo: «Ubicada con OpenStreetMap», y «(aproximada por colonia)» cuando no hubo dirección. Sin resultado no escribe nada.
- **Paradas:** si el área tiene una colección con clave `paradas` (campos `lat`, `lng`, `ruta`, `nombre`), por cada `ruta` distinta se calcula su slug (minúsculas, sin «ruta » y sin espacios: «5a», «centro»). Si la colección del registro tiene `parada_<slug>`, `km_<slug>` o `a_pie_<slug>`, se llenan los vacíos con la parada más cercana (haversine): nombre, km con 2 decimales y enlace de ruta a pie. Con exactamente dos rutas, `ver_ruta` va de una parada a la otra pasando por la casa.
- Un fallo transitorio (red, 429, 5xx) se reintenta con la cola; si el registro cambió mientras tanto, se relee y se escribe solo lo que siga vacío.

### Topes y privacidad

- 60 trabajos por hora por persona (`ubicar_pedidas`); pasado el tope, el trabajo se programa a 1 por minuto en lugar de perderse.
- Las tres tablas (`ubicaciones_cache`, `ubicar_pedidas`, `ubicar_reloj`) tienen seguridad por filas forzada y ningún permiso para `nodo_app`: solo funciones `security definer`. La caché es de cada persona (las consultas son direcciones) y se borra con su cuenta. A Nominatim solo viaja el texto de la consulta.

## Consecuencias

- Una dirección mal escrita se ubica donde Nominatim crea; por eso lo aproximado por colonia queda dicho en el libro.
- Pendiente: volver a ubicar cuando cambia la dirección de un registro que ya tiene coordenadas (hoy solo se ubica lo vacío).
