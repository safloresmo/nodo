# 0003 — Modelo de privacidad

Estado: propuesto · 2026-12-13 (segunda versión); exportar, borrar la cuenta y acceso de soporte construidos el 2026-12-14 (ver al final); enlaces públicos, webhooks y aviso de privacidad construidos el 2026-12-14 (última sección)

## Contexto

La especificación pedía a la vez cifrar `records.datos` (§6) y filtrarlo en SQL con índices GIN y columnas generadas (§5). No caben juntas: lo cifrado no se puede indexar ni sumar en la base. La primera versión de este ADR resolvía el choque cifrando todo y calculando en memoria, lo que traía tres problemas: se perdía SQL para todo, perder una llave maestra era perder todos los datos, y aun así quien opera el servidor podía leer.

El dueño decidió el 2026-12-13 que **el operador conserva el control del servidor**: no hace falta impedirle técnicamente el acceso. Con eso el choque desaparece.

## Decisión

**Nivel 1 — todas las áreas**

- `records.datos` se guarda como JSONB en claro. Se conservan los índices GIN, las columnas generadas y los cálculos en SQL de §5.
- El aislamiento entre cuentas lo da RLS (ADR 0002), probado en CI.
- La aplicación no tiene ninguna pantalla ni ruta de administración que muestre contenido de otra cuenta. El panel de administración solo ve agregados.
- **Acceso de soporte**: si el operador necesita entrar a un espacio ajeno (recuperar datos, investigar un fallo), solo puede si la dueña lo concedió antes (ver «Exportar, borrar y soporte»); entonces lo hace por una acción explícita que deja un renglón en el libro de ese espacio, visible para su dueña, con motivo. No hay otra vía dentro de la aplicación. Construido el 2026-12-14 (migración 0019): ver «Exportar, borrar y soporte».
- Cifrado donde no cuesta nada: disco de la VM, respaldos (age) y conexión (TLS por el túnel).
- **El operador de la instancia** es una cuenta marcada con `profiles.is_operator`. Desde la aplicación solo genera, lista y revoca códigos de registro; no abre ninguna vía a contenido ajeno. Se nombra por SQL de administrador o con `NODO_OPERADOR`.
- Registros del sistema sin contenido, solo ids.
- Exportar todo (JSON + CSV) y borrar la cuenta: purga física a los 30 días. Construidos el 2026-12-14: ver «Exportar, borrar y soporte».

**Nivel 2 — «Bóveda», opcional por área (Fase 6)**

Áreas cifradas de extremo a extremo con una llave que solo tiene el cliente. Es la respuesta para quien no quiera depender de la conducta del operador: diario, salud sensible, documentos. A cambio, en esas áreas no hay resúmenes del servidor, ni jobs, ni agentes. Se detalla en su propio ADR.

## Qué protege y qué no

| Amenaza | Nivel 1 | Bóveda |
|---|---|---|
| Otra cuenta, por un fallo de la aplicación | Sí (RLS) | Sí |
| Fuga de un respaldo | Sí (cifrado con age) | Sí |
| Robo del disco o de la VM apagada | Sí | Sí |
| El operador, desde la aplicación | Sí: no hay pantalla, y el acceso de soporte queda escrito | Sí |
| El operador, con una consulta directa a la base | **No** | Sí |

La página de privacidad lo dirá así, sin prometer más: el operador puede acceder técnicamente, se compromete a no hacerlo salvo soporte y cada acceso queda registrado; lo que deba quedar fuera de su alcance va en la Bóveda.

## Borrado y respaldos

Una cuenta purgada sigue dentro de los respaldos anteriores hasta que caducan. Para que «borrar de verdad» tenga un plazo defendible, la retención baja de 30 diarios + 12 mensuales a **30 diarios + 3 mensuales**: nada sobrevive más de unos 120 días tras la purga. La página de privacidad declara ese plazo. Además, al restaurar un respaldo se vuelve a aplicar la lista de cuentas purgadas (se guarda aparte, solo ids y fecha) antes de abrir el servicio.

**Eliminar un área (2026-12-13).** Eliminar definitivamente un área archivada también es un borrado que los respaldos anteriores no conocen. Entra en la misma lista de purgas (`purges`: tipo, id y fecha; la migración 0019 añade los tipos `persona` y `espacio`) y en el mismo mecanismo: `infra/respaldo.sh` la copia fuera de la base, a `purgas.txt` junto a los respaldos, y `infra/restaurar.sh` la vuelve a aplicar antes de abrir el servicio. El plazo defendible es el de arriba (unos 120 días con la retención de 30 diarios y 3 mensuales). En el libro del espacio queda una constancia sin contenido (quién, cuándo, nombre, identificador y conteos); el contenido y el libro del área se borran con ella. No cambia lo que el operador puede ver ni la promesa de privacidad del nivel 1.

## Alternativas

- Cifrar todo el contenido con una llave por espacio: descartada por lo dicho en el contexto. Si algún día hace falta, puede añadirse por campo sin rehacer el modelo.
- Cifrar solo campos marcados como sensibles: protección a medias que depende de que cada esquema los marque bien; la Bóveda cubre ese caso con una garantía clara.
- Extremo a extremo para todo: deja sin resúmenes ni agentes a la plataforma entera.

## Consecuencias

- El núcleo es más simple: sin llaves de espacio, sin llave maestra, sin cifrado en la ruta de cada lectura.
- La promesa de privacidad del nivel 1 es de conducta y de registro, no de imposibilidad. Antes de abrir el registro a desconocidos hace falta un aviso de privacidad escrito (ley mexicana de datos personales).
- La Bóveda pasa de «extra» a ser la única garantía técnica frente al operador; conviene no recortarla de la Fase 6.

## Exportar, borrar y soporte (2026-12-14)

Lo que el nivel 1 prometía y aún no existía quedó construido.

- **Exportar.** Cada persona pide un `.zip` con todo lo suyo en formatos abiertos (JSON por colección, CSV de los registros, JSON Lines para el libro, un índice legible); solo ve lo que ya veía, y de otras personas solo lo que ya veía de ellas. Llaves y conexiones van como datos de referencia, nunca sus secretos. El archivo espera en un disco local, cifrado con una clave por archivo, caduca a las 24 horas y se baja una sola vez con una sesión de menos de 10 minutos; queda constancia (sin contenido) en el libro.
- **Borrar la cuenta.** Se pide con sesión reciente y escribiendo una frase; hay que decidir qué pasa con cada espacio compartido que posee con más gente (pasar la propiedad o eliminarlo). La cuenta queda desactivada en el acto (sesiones, llaves, conexiones, widgets, avisos y sincronizaciones dejan de servir) y a los 30 días un trabajo la borra de verdad en una transacción que se puede repetir. **Lo que escribió en áreas ajenas se queda, sin su identidad:** pasa a una cuenta única, «Persona eliminada», también dentro del JSON del libro; los demás conservan su contenido y su historia. La constancia es una fila de `purges` (`persona`, y `espacio` por cada espacio que se fue con ella) con solo id y fecha, que viaja con `purgas.txt` y se vuelve a aplicar al restaurar un respaldo anterior, incluso uno anterior a la migración. El operador de la instancia no puede borrarse si es el único.
- **Que nada se quede.** Una prueba recorre el catálogo de la base (esquemas de Nodo y de autenticación) y falla si una columna que apunta a una persona no está en la lista de lo que el borrado atiende o en una de excepciones justificadas; siembra una fila en cada una y comprueba que tras borrar la cuenta ninguna la nombra.
- **Soporte, solo con consentimiento previo (decidido el 2026-12-14).** El operador no entra a un espacio ajeno por su cuenta: la dueña lo concede antes desde su cuenta (todo lo suyo, un espacio o un área; 24 horas por omisión, 7 días como mucho) y solo entonces la operadora abre una sesión de solo lectura dentro de esa concesión, con motivo y hasta 24 horas, nunca más allá de la concesión. Sin concesión vigente, la base le responde `sin_permiso` como a cualquier cuenta. Cada acción de la operadora mientras dura queda contada y a la vista de esa persona, junto con los renglones del libro del espacio (`support_grant`, `support_open`, `support_close`, `support_revoke`); nunca escribe ni ve secretos (llaves y conexiones son de cada persona por la seguridad por filas); la persona revoca al instante, también a media sesión. Esto sustituye el «acción explícita del operador» de arriba: la tabla de amenazas no cambia (la consulta directa a la base sigue siendo posible), pero la aplicación ya no ofrece ninguna vía sin permiso de quien es dueña.

**Lo que la página de privacidad debe decir de más:** el plazo de 30 días, que los respaldos conservan los datos hasta ~120 días (y que al restaurar se vuelve a borrar), que lo escrito en áreas de otras personas se conserva sin su nombre, y que el acceso de soporte solo existe si ella lo concede, qué ve y cómo queda registrado.

## Enlaces públicos, webhooks y aviso de privacidad (2026-12-14)

Lo que la persona decide sacar de Nodo se suma al modelo, con su propio tope (ADR 0013, migración 0024).

- **Enlaces públicos.** Cualquiera que tenga el enlace ve los bloques de un tablero que quien define el área eligió, sin cuenta. Es una decisión expresa de esa persona, no una brecha: se calcula con una llave de lectura de esa sola área y el servidor recorta el resultado a lo elegido (sin ids de registro, sin otras áreas, sin campos que ningún bloque elegido nombre). **Por omisión no muestran montos ni autoría**; un área con dinero pide una confirmación extra al crearlos. Caducan (90 días por omisión), se revocan al instante, pueden pedir una contraseña, no se indexan y no llevan cookies; de quien los abre no se guarda nada (ni la dirección): solo se cuenta cuántas veces se abrió cada día.
- **Webhooks de salida.** Mandan a una dirección `https` pública que la persona elige. Por omisión el cuerpo lleva solo qué pasó, dónde y los identificadores; el contenido solo viaja si lo activa para ese webhook (y eso pide poder definir el área). Un webhook nunca manda de un área que su persona ya no lee. El secreto de la firma se guarda cifrado con la clave de las conexiones.
- **La tabla de amenazas no cambia**: el operador con una consulta directa a la base sigue pudiendo leer lo que no está cifrado, y ahora hay dos vías más por las que la propia persona decide sacar datos de Nodo.
- **Aviso de privacidad.** `/privacidad` existe (pública, sin sesión), con enlace desde el registro y desde «Mis datos». Dice lo anterior sin prometer más: qué se guarda y dónde, quién puede verlo (incluido que el operador tiene acceso técnico), los respaldos y su retención, los terceros (el proveedor del servidor, Cloudflare, los servicios de avisos, los servicios que se conecten, los logotipos y los destinos de webhooks), qué no se hace (publicidad, venta, analítica de terceros, correos), cómo exportar y borrar. El nombre y el correo de quien responde salen de `NODO_RESPONSABLE_NOMBRE` y `NODO_RESPONSABLE_CORREO`; si faltan, la página dice que la instancia no lo ha configurado. Es un texto informativo, no una revisión legal.

## Panel de uso (2026-12-21)

Quien administra la instalación ve qué cuentas hay y cuánto se usan (`nucleo.uso_de_la_instalacion`, migración 0051): totales, actividad por día y una línea por cuenta con nombre, usuario, alta, último uso, días activos, número de cambios y número de áreas. Es más que un agregado, así que el aviso de privacidad lo enumera. No muestra nombres ni tipos de área, contenido, correos ni direcciones IP, y no registra nada nuevo: sale del libro y de la última renovación de la sesión. Solo con sesión, nunca con una llave. Desde la migración 0052 el periodo se elige (7, 30 o 90 días) y se añaden totales de la instalación (contenido, conexiones, invitaciones, servidor) y las cuentas por tipo de área; con menos de 3 cuentas esa cifra no se da, porque señalaría a una persona.
