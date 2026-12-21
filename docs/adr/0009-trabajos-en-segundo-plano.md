# 0009 — Trabajos en segundo plano: actúan como la persona

Estado: propuesto · 2026-12-13

Modifica el ADR 0002 (jobs del sistema) y el punto 4 del ADR 0001 (pg-boss).

## Contexto

El ADR 0002 preveía un actor `sistema` por espacio para los trabajos. Los primeros (el resumen de la mañana y los avisos al teléfono, y después los conectores) calculan o escriben para una persona concreta. El servidor tiene 1 GB y el proceso de la API un tope de 450 MB.

## Decisión

- **Un trabajo actúa como la persona.** Obtiene solo ids de una función `SECURITY DEFINER` (`app.due_notifications`, `app.claim_jobs`) y abre `withActor` por persona. Cada una de esas funciones se niega a correr si hay un actor puesto, así que una petición de una persona no puede listar a las demás. La cola solo le da al trabajo `actuar()`: no hay otra puerta a la base. Lo que escriba un trabajo de conector (Fase 5) irá como persona más una llave propia del conector. Ninguna política cambia y un trabajo nunca ve más que la persona.
- **La cola es una tabla propia, `jobs`, con `FOR UPDATE SKIP LOCKED`**, y no pg-boss. Se comprobó el 2026-12-13 con pg-boss 12.42.0 contra un Postgres real: funciona con un rol que no es dueño de la base si un administrador instala antes su esquema y crea las colas. Se descartó porque (a) su esquema son decenas de objetos y tablas particionadas que había que copiar a una migración y volver a migrar con cada versión de la biblioteca; (b) suma cuatro dependencias, unos 16 MB de memoria y tres conexiones más, medido en local; (c) sus tablas quedan fuera de la seguridad por filas y de la baja en cascada de la persona; (d) una hora local por persona se resolvería con una programación por persona que habría que mantener al cambiar sus preferencias, y aquí basta mirar cada minuto a quién le toca. La tabla propia son unas 220 líneas de SQL (con sus funciones) y 150 de TypeScript.
- **Reglas de la cola.** Es «al menos una vez»: un trabajo tomado tiene un arrendamiento de 5 minutos; si el proceso muere a medias, otro lo recoge al vencer. Un trabajo se identifica por `(tipo, persona, ventana)` y no se puede encolar dos veces. Tras un fallo se reintenta a 1, 5 y 25 minutos y, al cuarto, queda `failed` (visible en `/estado`). Quien cierra un intento dice cuál era, para que uno que perdió su arrendamiento no cierre el de otro. Lo que hace un trabajo debe poder repetirse: cada aviso se anota por dispositivo antes de darse por enviado. Un trabajo no guarda contenido, solo tipo, persona y ventana; el motivo de un fallo es solo el nombre del error (y el mensaje, sin direcciones ni textos citados, si es de los que escribe este código) y nunca incluye datos.
- **Reparto.** Cada persona tiene a lo más dos trabajos en curso y cada toma recorre los tipos por turnos y, dentro de cada tipo, a las personas por turnos, con los logotipos (que dependen de terceros) al final de cada turno; un trabajo tiene un tiempo duro de 120 s (y la búsqueda de un logotipo uno total de 20 s) y cada persona puede tener 10 búsquedas de logotipo en cola, con un tope entre todas.
- **Dentro del proceso de la API** (`NODO_TRABAJOS=si`) mientras la máquina tenga 1 GB: un bucle toma un trabajo a la vez, espera con retroceso si la base no contesta y se detiene con orden al recibir `SIGTERM`. Cuando haya una máquina mayor, el mismo paquete (`apps/worker`) corre como servicio propio: cada proceso pide solo los tipos que sabe hacer.
- **Avisos.** Los módulos aportan avisos con `avisos` en `defineModule` (tipos y qué toca o vence en un área cada día); el núcleo arma un solo resumen por persona a la hora que ella eligió (07:00 por omisión, en su zona horaria, dentro de las 6 horas siguientes) y no manda nada si no hay nada que decir. El resumen no puede ocultar sus cifras al bloquearse el teléfono (iOS no deja que una página lo decida), así que el título y el cuerpo van sin montos salvo que la persona active «montos en el aviso», y las cifras viajan aparte, cifradas, para mostrarse al abrir.
- **Web Push sin biblioteca**: cifrado `aes128gcm` (RFC 8291) y firma VAPID (RFC 8292) con Web Crypto, en 120 líneas, comprobadas byte por byte contra el ejemplo del RFC. Solo se manda a servicios de push conocidos.

## Alternativas

- El actor `sistema` por espacio: obliga a tocar cada política y vería todas las áreas de un espacio compartido aunque el miembro solo tenga algunas.
- pg-boss (ver arriba) y la biblioteca `web-push`: funcionan, pero duplican lo que ya está probado aquí.
- Un proceso aparte desde ya, o temporizadores del sistema que lancen guiones sueltos: más memoria o sin reintentos ni exclusión.

## Consecuencias

- Una migración (0013) con cuatro tablas y las funciones de la cola.
- Un trabajo falla de forma visible (`/estado`) en lugar de perderse.
- La dirección de un dispositivo de push es un secreto: quien la conociera podría darla de alta en su cuenta y quedarse con él (es lo que permite que un teléfono compartido cambie de dueño). Por eso nunca sale por `/estado`, el registro ni el motivo de un fallo; la página reconoce el suyo por una huella.
- Un trabajo nuevo es un manejador por tipo en `apps/worker`; no toca el núcleo ni las políticas.
