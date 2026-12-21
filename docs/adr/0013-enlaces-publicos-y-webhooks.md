# 0013 — Enlaces públicos y webhooks de salida

Estado: construido · 2026-12-14 (migración 0024)

Concreta los pasos 5, 9 y 10 de la Fase 6. Reutiliza el mecanismo de los widgets , las llaves de clase propia del ADR 0005, las defensas de red del ADR 0010 y la cola del ADR 0009; actualiza el modelo de privacidad del ADR 0003.

## Contexto

Dos peticiones sacan datos de Nodo sin que una persona con sesión esté mirando: enseñar un tablero a alguien que no tiene cuenta, y avisar a otro programa de lo que pasa en un área. En las dos, lo que sale no debe poder crecer más allá de lo que la persona eligió, y lo que alguien adivine o robe no debe servir para ver ni deducir nada del resto.

## Decisión

### Enlaces públicos

**Mecanismo.** Un enlace es una fila de `agent_keys` de clase `enlace` (token con hash, caducidad, revocación) con tope de **lectura** en el área del tablero, más una fila de `public_links` que dice qué tablero, qué bloques, si muestra montos y autoría, y si pide contraseña. Lo crea quien **define** el área (`nucleo.crear_enlace_publico`, `agentes: false`); lo ven y lo revocan solo quien lo creó. El token es `nodo_e_` y 40 caracteres, se muestra una vez y no sirve en la API, en `/mcp` ni como widget (cada clase de llave tiene su prefijo y su consulta).

**Qué ve quien lo abre.** La página `/e/<token>` (la web, fuera de la sesión y sin cookies) pide `POST /e/<token>/datos`. El servidor calcula el tablero con el mismo código que la web, **como la llave del enlace** (lee lo que ella alcanza: solo esa área), y `vistaPublica` (`packages/blocks/src/publico.ts`) recorta el resultado:

- solo los bloques elegidos, en el orden del tablero; de la definición solo salen las opciones que cambian el dibujo (título, forma, estilo), nunca ids de colección ni claves de campo de origen;
- ningún id de registro ni versión (cada registro lleva una referencia de la propia respuesta: `r0`, `r1`…);
- sin autoría salvo que se elija; sin **montos** salvo que se elija: un bloque que muestra dinero sale «oculto», y las columnas y campos de dinero desaparecen de listas y fichas;
- un bloque que falla o que no se puede leer sale igual de «no disponible», sin decir por qué; no sale el nombre del área, solo el título que eligió la persona.

**Áreas con dinero.** Un área con algún campo de dinero (Finanzas o cualquiera que lo tenga) pide un segundo paso al crear el enlace: el mismo código de confirmación que las operaciones de dinero (`confirmar` del ejecutor). Por omisión ningún enlace muestra montos.

**Defensas.** Un token falso, uno revocado, uno caducado y uno cuya persona ya no define el área (o borró su cuenta) responden **exactamente igual** (404 con el mismo cuerpo): la base no devuelve filas en ninguno de los casos. Límite de 60 lecturas por minuto por enlace y 120 por dirección, 20 intentos fallidos por minuto y dirección (pasados, ni el 404 de siempre) y 8 intentos de contraseña por minuto por enlace y dirección. Caché en memoria de 30 s por enlace, que no sobrevive a revocar (el enlace se valida en cada petición). `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow, noarchive`, `Cache-Control: no-store` en los datos, política de contenido de la web, ninguna cookie. La contraseña opcional (de 4 a 64 caracteres) se guarda con scrypt y sal propia, se comprueba en el servidor y vive en la memoria de la pestaña. La persona ve cuántas veces se abrió (una cuenta por día, 90 días, y el total); **no se guarda ninguna dirección** ni nada de quien abre. Crear y revocar dejan un renglón en el libro del área, sin el enlace.

**En qué se diferencia de un widget.** Se reutilizó la forma (llave con tope de lectura, hash, caducidad, revocación, respuesta igual para «no existe», caché corta, `no-referrer`) y el cálculo del tablero; lo que cambia es el alcance y el recorte:

| | Widget (`/w/<token>`) | Enlace público (`/e/<token>`) |
|---|---|---|
| Qué muestra | un bloque, como datos (`.json`, `.txt`, `.ics`) para otro programa | varios bloques de un tablero, como página con las gráficas pintadas |
| Quién lo crea | quien puede leer el área | quien **define** el área, y sigue valiendo solo mientras la define |
| Caducidad por omisión | no caduca | 90 días |
| Montos y autoría | los datos del bloque tal cual (sin ids ni autoría) | sin montos y sin autoría salvo que se elijan; confirmación extra si el área maneja dinero |
| Contraseña | no | opcional |
| Aperturas | contadas a lo más una por minuto en la propia fila | contadas por día, sin dirección |
| Límite | 30 lecturas por minuto por widget | por enlace, por dirección y por intento de contraseña |

La fila propia (`public_links` y no `widgets`) existe porque las columnas son otras (varios bloques, banderas de montos y autoría, contraseña) y porque la validación pide una condición más (que su persona todavía defina el área). Lo que se compartió es el mecanismo de llave, no una tabla con columnas opcionales.

### Webhooks de salida

**Mecanismo.** `webhook_endpoints` (de una persona, un área, una dirección y un conjunto de eventos: registro creado, cambiado, archivado y vencimientos) con su propia llave de clase `webhook` y tope de **lectura** en el área. Solo personas los crean (`agentes: false`); hasta 10 por persona. Mandar el **contenido** de los registros es una opción de cada webhook, se elige al crearlo, pide poder definir el área y no se puede cambiar después. Sin ella, el cuerpo lleva solo `id` de la entrega, `evento`, `ocurrido`, `area` (id), `coleccion` (id y clave), `registro` (id y versión) y `libro` (id); un vencimiento lleva tipo, fecha y clave del pendiente.

**Cómo se manda.** Dos trabajos de la tabla `jobs` (ADR 0009): `webhook_leer` (cada minuto para los webhooks con algo nuevo) lee, **como la persona con la llave del webhook**, los renglones nuevos del libro del área desde el último mandado (con 15 s de retraso por las transacciones lentas, 50 por vuelta) y, cada hora, los vencimientos que los módulos aportan; deja una entrega por origen (`libro:<id>`, `vence:<clave>:<fecha>`), una sola vez. `webhook` manda una entrega: firma con HMAC-SHA256, `Nodo-Firma: t=<segundos>,v1=<hex del HMAC de "t.cuerpo">`, más `Nodo-Evento` y `Nodo-Entrega` (el mismo id en cada reintento, para que el receptor no duplique). Si la persona dejó de leer el área, la entrega se cancela y no sale nada. Solo `https` al puerto 443, a un nombre público: **las defensas de `packages/plugin-sdk/src/llamadas.ts` se aplican al crear** (`validarDestino`: forma de la dirección y resolución del nombre) **y en cada envío** (`llamarServicio`: se revisa la dirección con la que de verdad se conecta, así que un nombre que cambia de dirección no sirve); sin redirecciones (una respuesta 3xx es un fallo), 5 s de espera, y la respuesta se ignora.

**Secreto.** `nodo_wh_…`, se muestra una vez; se guarda cifrado con la clave de las conexiones (`NODO_CLAVE_CONECTORES`, ADR 0010) con datos asociados a persona y webhook; `nodo_app` no puede leer la columna (solo `app.webhook_use`, que la da a la persona o a la llave del propio webhook) y la rotación de la clave lo vuelve a cifrar junto con las conexiones. Sin la clave del servidor no se pueden crear webhooks.

**Reintentos y apagado.** Cinco intentos por entrega: ahora y, con el retroceso de la cola, a 1, 5, 25 y 125 minutos. Con **diez intentos fallidos seguidos** (entre todas las entregas del webhook) se apaga, las entregas pendientes se cancelan y se avisa a la persona por Web Push si tiene dispositivos; la pantalla lo muestra con su motivo y la persona lo vuelve a encender. Cada entrega queda con estado, intentos, código, duración y una causa corta, **nunca el cuerpo**; se conservan 30 días y las últimas 200. Hay un botón de prueba (5 por minuto) que manda un aviso firmado `prueba`.

## Modelo de amenazas

| Amenaza | Qué pasa | Por qué |
|---|---|---|
| Alguien adivina enlaces | 404 igual para todos y tope de fallos por dirección | 238 bits de token, y la base no distingue entre falso, revocado y caducado |
| Se filtra un enlace | Se ve lo que se eligió, hasta que se revoca (al instante) o caduca (90 días) | Contraseña opcional; sin montos ni autoría por omisión; el enlace no sirve para nada más |
| El enlace revela algo que no se eligió | No puede: lo calcula con una llave de lectura de esa sola área y `vistaPublica` solo deja pasar los bloques elegidos | Pruebas de `packages/blocks/test/publico.test.ts` y `apps/api/test/enlaces.test.ts` |
| Quien lo creó pierde el área o la cuenta | El enlace deja de existir para todos | `app.public_link_for_token` lo comprueba en cada lectura |
| Un webhook hacia la red interna | Se rechaza al crear y al enviar | Las defensas de red del ADR 0010 |
| Un webhook manda de un área ya no legible | No sale nada | La entrega se hace con la llave del webhook, que `app.can` recorta por la persona |
| Se filtra la base | El secreto de la firma sigue cifrado | Como las conexiones: solo hay texto cifrado con AES-256-GCM |
| Un receptor lento o malicioso | Una entrega espera 5 s como mucho y no bloquea escrituras | Se manda desde un trabajo, nunca desde `applyChange` |

## Alternativas

- Reutilizar `widgets` con columnas opcionales: mezcla dos modelos de alcance en una tabla y deja una validación débil.
- Un enlace por área entera: el plan lo preveía, pero un tablero con bloques elegidos es más fácil de entender y de recortar.
- «Me gusta» por persona (en el plan): descartado, porque exigiría identificar a quien abre el enlace y este diseño no guarda nada de él.
- Disparadores en la base que encolen los webhooks o mandarlos desde `applyChange`: meten red en la transacción de una escritura.
- Guardar el cuerpo ya armado en cada entrega: el cuerpo se arma al enviar, para que el contenido de un registro nunca quede en `webhook_deliveries`.

## Consecuencias

- Una migración (0024), sin cambios en `app.purge_person_data` ni en `infra/purgas.sql`: todo cae por cascada con la llave, el área o la persona (la prueba de catálogo de cuentas lo vigila).
- El libro del área dice que existe un enlace público o un webhook (quién lo creó y cuándo), visible para quienes leen el área.
- La caché y los límites son de un solo proceso (como los de los widgets); pasar a la base si hay más de uno.
- Un renglón del libro que se confirma mucho después de empezar su transacción podría saltarse (la lectura va por identificador y con 15 s de retraso); con las transacciones cortas de Nodo no ocurre, y el campo `webhook_deliveries.clave` impide mandar dos veces el mismo.
- Para los vencimientos hace falta que un módulo los aporte (`avisos`); sin él, ese evento no manda nada.
