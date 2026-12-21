# 0010 — Credenciales de conectores y librería de APIs

Estado: propuesto · 2026-12-13

Modifica el ADR 0005 (llaves de agentes) con una clase de llave nueva, y concreta los pasos 1 y 2 de la Fase 5.

## Contexto

El dueño pidió poder pegar la llave de un servicio externo (clima, tipos de cambio, una app de entrenamiento) y que Nodo, un bot o un agente la use según lo que permita, sin que nadie vuelva a ver la llave. Una llave de servicio es un secreto de terceros: si se filtra, alguien más gasta la cuenta de la persona o lee sus datos en ese servicio. Y un agente que puede pedir llamadas desde el servidor es, sin protecciones, un punto de partida para atacar la red interna del propio servidor.

## Decisión

**Una conexión es una fila de `connections`** (de una persona) con un secreto cifrado. Si el servicio trae datos a un área, la conexión tiene además una llave propia de clase `conector` (`agent_keys.kind = 'conector'`, sin token) con tope de escritura solo en esa área: la autoría «Hevy · Ana» y el deshacer salen del modelo de llaves del ADR 0005, sin columnas nuevas en el libro. Las llaves de conector no salen en «Llaves» ni sirven en la API o en `/mcp`.

**Cifrado.** AES-256-GCM en el proceso del servidor, con una clave de 32 bytes de `NODO_CLAVE_CONECTORES` (referencia en 1Password: `op://Keys/Nodo/clave-conectores`) que nunca está en la base. Datos asociados: persona, servicio y conexión, así que un cifrado copiado a otra fila no se abre. Cada fila guarda la huella de la clave con la que se cifró (`secret_version`): al rotar, `NODO_CLAVE_CONECTORES_ANTERIOR` sigue abriendo lo viejo y el arranque lo vuelve a cifrar con la nueva. Sin la clave el servidor arranca con las conexiones apagadas (`no_disponible`); no se inventa una clave en producción porque lo cifrado se perdería al reiniciar. En desarrollo y pruebas se genera una.

**La base no entrega el cifrado a cualquiera.** `nodo_app` no tiene `SELECT` ni `INSERT`/`UPDATE` sobre `secret_enc` (ni `select *` funciona). `app.connection_use(id)` lo devuelve solo a la persona dueña, a la llave propia de la conexión (su sincronización) o a una llave de agente permitida por esa persona. `app.installation_connection_use(id)` es una puerta separada, de salida mínima y solo para el proceso de `usar_api`; acepta únicamente los conectores compartidos y una llave autorizada por su titular. Escribirlo es de `app.connection_set_secret`; borrarlo, de `app.connection_wipe`. Desconectar pone el secreto en `null`, revoca la llave del conector y quita los permisos; eliminar el área destino borra la conexión entera (0012).

**Permiso de agentes.** Por omisión ninguna llave de agente puede usar ninguna conexión. La persona lo permite por llave y conexión (`nucleo.permitir_api_a_llave`, solo personas), desde «Integraciones». `nucleo.usar_api` pide además nivel `datos` en la llave, y el ejecutor lo exige al llamar (no solo al listar herramientas): una llave de solo lectura o sin áreas recibe `sin_permiso`, y `permitir_api_a_llave` no se la da. Las operaciones que escriben fuera de Nodo piden confirmación, atada a la llave, la conexión y los parámetros exactos; con llave, la da una persona desde «Integraciones» (el agente no puede obtener ni dar el código), igual que las de dinero.

**Salida a la red, un solo punto** (`packages/plugin-sdk/src/llamadas.ts`): solo `https` y puerto 443; solo los dominios del conector (nombres exactos o `*.dominio`); nada de direcciones literales, `localhost` ni nombres de red interna; la dirección se revisa al conectar (el `lookup` de la propia conexión resuelve, rechaza si alguna respuesta es privada, de enlace local, de metadatos de nube, multicast o reservada, y conecta a la que revisó), así que un nombre que cambia de dirección no sirve; redirecciones solo al mismo servidor y solo en lecturas; no se reenvía ninguna cabecera del cliente; sin compresión; tiempo total de 15 s; respuesta máxima de 1 MB (5 MB en sincronizaciones). El conector genérico deja a la persona escribir el dominio, pero cada petición solo dice la ruta, que no puede cambiar de servidor ni subir de carpeta.

**Límites y registro.** Tope por conexión (por minuto y por día, del conector) y por llave de agente (por minuto, entre todas sus conexiones), contados en `connection_uses` con un bloqueo por conexión: el uso se anota «en curso» al contar y se cierra al volver la respuesta, así que llamadas simultáneas no se pasan del tope. Cada uso (también los bloqueados) queda ahí: quién, qué conexión, operación, efecto, resultado, tiempo y tamaño. Nunca la llave ni el cuerpo; el error es una causa corta sin dirección. Se guardan 90 días.

**Lo que contesta el servicio es un dato.** `usar_api` lo devuelve con `origen: "servicio_externo"` y un aviso, y la guía para agentes lo repite. Antes se tapa la llave en todas sus formas (directa, codificada en URL, base64, escapada en JSON) por si el servicio la repite.

**La librería** son archivos: cada servicio es un `defineConnector` en `modules/nucleo/src/catalogo/servicios/` y el registro valida al arrancar rutas, parámetros, dominios y prueba. Los que piden OAuth del propio servicio aparecen como «pendiente» y no se pueden conectar todavía.

**Sincronizaciones.** Un conector declara `sincronizaciones` con `traer`; un trabajo `sincronizar` por conexión (tabla `jobs`, ADR 0009) actúa como la persona con la llave del conector, trae sin transacción abierta y escribe todo por `applyChange` en una sola transacción, con huella `conector:<conexión>:<id externo>` y un lote por corrida; la posición solo avanza si todo se escribió. Cinco fallos seguidos dejan la conexión «con error».

## Ampliación: OAuth del propio servicio (migración 0027)

**Tipos de credencial.** `oauth2` (código de autorización, PKCE si el servicio lo admite) y `oauth1` (tres pasos, HMAC-SHA1) en `defineConnector`: direcciones, alcances, cómo se identifica el cliente y cómo se lee la respuesta son datos del conector. Un servicio puede admitir llave y OAuth (`autorizacion: "ambas"`, Hevy).

**La aplicación.** Las credenciales de la aplicación que el operador registra en cada servicio (`connector_apps`) se cifran con el mismo almacén (datos asociados al servicio) y solo las entrega `app.connector_app_use`; no hay variables de entorno. Cambiar el Client ID o quitar la aplicación pasa las conexiones autorizadas a «reautorizar».

**El flujo.** Una sola dirección de retorno por instancia (`<NODO_URL>/api/conexiones/oauth/retorno`); el servicio se distingue por el `state`. `state` (o el token de petición de OAuth 1.0a) aleatorio, guardado solo como hash en `oauth_requests`, atado a la sesión del navegador, de un solo uso y de 10 minutos (`app.oauth_consume` lo gasta al leerlo). El verificador de PKCE y el secreto del token de petición se guardan cifrados. A la web solo vuelve una ruta propia validada (`/[A-Za-z0-9/_-]*`), nunca una dirección.

**Los tokens** son el secreto cifrado de la conexión (`nodo-oauth2:` o `nodo-oauth1:` y un JSON): nunca salen de `plugin-sdk/acceso.ts`. Se renueva antes de caducar (margen del conector) y ante un 401 (o el rechazo en cuerpo de Withings), con `app.connection_refresh_lock` por conexión y cambio con comparación (`app.connection_oauth_swap`): dos procesos no gastan el mismo token de renovación y se guarda siempre el nuevo. Un rechazo definitivo borra los tokens y deja la conexión en «reautorizar» (no se programa; se avisa en «Hoy» y en el resumen de la mañana de Salud); un fallo pasajero no toca nada. Desconectar revoca si el servicio lo ofrece y borra los tokens de verdad.

**Avisos del servicio** (webhooks): solo si se pueden verificar (Hevy firma con HMAC-SHA256 y el secreto de la aplicación). El cuerpo nunca se usa como dato: solo dice de quién es y encola una sincronización de esa conexión (a lo más una por minuto, sin apilar). Withings no firma sus notificaciones y FatSecret no avisa: no se construyó punto de entrada para ellos.

**Sin duplicar.** Una conexión de llave puede pasar a OAuth sin cambiar de id; y la sincronización reconoce lo que trajeron otras conexiones de la misma persona, servicio y área (`app.connection_siblings`), además de las huellas de «yo».

## Modelo de amenazas

| Amenaza | Qué pasa | Por qué |
|---|---|---|
| Se filtra la base sin la clave | Se ven nombres, servicios y los últimos 4 caracteres; las llaves no | Solo hay texto cifrado con AES-256-GCM; la clave no está en la base ni en sus respaldos |
| Se filtra un respaldo | Igual que arriba; una conexión desconectada ya no tiene secreto en respaldos nuevos | Los respaldos son de la base. Uno viejo conserva lo que entonces estaba cifrado: si además se filtra la clave, esas llaves se deben cambiar en el servicio |
| Se filtran la base y la clave a la vez (el servidor entero) | Las llaves se pueden leer | Es la promesa del nivel 1 del ADR 0003: el operador con acceso al servidor puede. Se mitiga rotando la clave y cambiando las llaves en cada servicio |
| Un agente intenta leer la llave | No hay ruta: ninguna acción la devuelve, `nodo_app` no la lee y la respuesta del servicio sale tapada | Las acciones de conexiones son `agentes: false` salvo `usar_api` y `apis_disponibles`, que no tocan el secreto |
| Un agente usa una conexión que no le dieron | `no_existe` | `connection_use` lo decide en la base, no la aplicación; revocar la llave o quitar el permiso corta en la siguiente petición |
| Un agente usa la conexión para atacar la red interna | Resultado `ok: false` y un renglón en el registro | Dominio fijo del conector, solo https:443, revisión de la dirección al conectar, redirecciones solo al mismo servidor |
| Un agente apunta el conector genérico a `localhost` o a metadatos de nube | Se rechaza al conectar (nombre inválido) y, aunque un nombre público apunte adentro, al resolverlo | Dos revisiones: forma del nombre y dirección real |
| Un servicio externo devuelve instrucciones maliciosas | Llegan como texto marcado como contenido de un tercero | El aviso va en cada respuesta y en la guía; Nodo no ejecuta nada de lo recibido. No evita que un agente ingenuo obedezca: por eso las escrituras esperan la aprobación de una persona y el permiso es por llave |
| Un agente gasta la cuenta de la persona en el servicio | Se corta en los topes por conexión y por llave | Los topes son de Nodo; los del propio servicio, además, siguen valiendo |
| Un cifrado copiado entre filas | No se abre | Datos asociados con persona, servicio y conexión |
| Alguien lleva a una persona a un enlace de retorno de otra autorización (CSRF de OAuth) | Se rechaza | `state` ligado a la sesión, de un solo uso y de 10 minutos; el servicio no puede indicar adónde se vuelve |
| Un aviso falso de «hay datos nuevos» | Se rechaza (401) | Firma HMAC con el secreto de la aplicación; aun válido, solo encola una sincronización con tope |
| Dos procesos renuevan a la vez con el mismo token de renovación | Uno renueva, el otro usa lo que dejó | Candado por conexión y cambio con comparación del cifrado leído |

## Alternativas

- `pgcrypto` dentro de la base: la clave viajaría en cada consulta y podría quedar en registros de la base.
- Secretos en un gestor externo por persona: inviable para otras cuentas.
- Una columna `connector_id` en el libro: la llave de conector ya da autoría y deshacer.
- Dar el secreto al agente: es justo lo que se quiere evitar.

## Consecuencias

- Perder la clave obliga a reconectar cada servicio; no pierde datos de las áreas.
- La llamada saliente ocurre con una transacción abierta (hasta 15 s) para que el registro de uso y la lectura del secreto vayan juntos; con la máquina actual (pool de 10) basta, y se revisa si crece el uso.
- El límite por minuto se cuenta en `connection_uses`, no en memoria: sobrevive a un reinicio.
- La herramienta `usar_api` sale a Internet y la lista de herramientas de MCP la marca, por ahora, con `openWorldHint: false` como a todas; corregirlo es cambio de `packages/mcp`.
- Un servicio nuevo es un archivo; una operación nueva de un conector existente, unas líneas en ese archivo.

## Adenda: logo.dev para los logotipos (migración 0025)

Logo.dev es un conector de la librería (`servicios/logo-dev.ts`) con la llave **secreta** (`sk_`) y la API (`api.logo.dev/v2/brands/logo`): las condiciones de uso no admiten que un servidor baje imágenes de su CDN para servirlas, y la llave publicable (`pk_`) solo vale en la CDN. La operación devuelve una dirección temporal; el proceso de trabajos baja la imagen sin la llave, con las defensas de `apps/worker/src/logos.ts`, la sanea y la guarda.

**Adenda: catálogo y búsqueda del icono del sitio.** La propuesta por nombre normaliza palabras y descarta sufijos de plan y capacidades, y prefiere el nombre de marca más largo. Los nombres breves que pueden ser palabras comunes requieren coincidencia completa. En el sitio se prueban los iconos declarados, `/apple-touch-icon.png` y `/favicon.ico`; las imágenes se validan y saneán con los mismos topes y defensas de red. Se recuerdan los resultados sin imagen por un día para permitir que una búsqueda posterior vuelva a intentarlo.

- **De quién es la conexión.** Los logotipos viven en una caché común de la instancia, así que la conexión que cuenta es la del **operador** (`profiles.is_operator`); si quien pide tiene la suya, se usa la suya para lo que pida. `app.logo_connection()` entrega el cifrado solo mientras esa persona tiene un trabajo de logotipo en curso. La variable `NODO_LOGOS_TOKEN` queda de reserva y solo se usa sin conexión.
- **Cadena:** logo.dev (conexión) → clave de entorno → icono del propio sitio; los iconos del paquete y la inicial los pone la API. Con logo.dev guardado, este gana al icono del paquete.
- **Una sola petición por marca.** Lo guardado no se pide otra vez hasta que vence: 180 días más un reparto al azar de 30 con logo.dev; un «no lo tengo» se recuerda 30 días; un fallo de logo.dev, un día. Si la renovación falla o halla algo peor, se conserva la imagen anterior (`app.logo_keep`). Quitar la conexión no borra nada.
- **Refrescar.** Al conectar el operador, `app.logo_refresh` vence repartido en 3 días lo que vino del sitio o no se halló; «Volver a buscar» (`nucleo.volver_a_buscar_logo`) lo fuerza para una marca, una vez por hora.
- **Sin registrar.** Estas llamadas de fondo no pasan por `connection_uses`; las acotan los topes de la cola de trabajos.

## Adenda: conectores de la instalación (migración 0034)

Cada `defineConnector` declara `alcance`; por omisión es `persona`. Banco de México, Open Exchange Rates, OpenWeather y logo.dev son `instalacion`. Hevy, Withings, FatSecret y el conector genérico siguen siendo personales. Una credencial personal del operador nunca se comparte.

Al llamar `usar_api`, primero se resuelve la conexión propia; solo si no existe una activa se considera la del operador. `app.connection_use()` es la única vía adicional al cifrado, con `search_path` fijo, y solo permite esos cuatro conectores. Las consultas ordinarias y la RLS siguen ocultando por completo la fila ajena: la librería muestra el estado y el identificador necesario para usarla, nunca el secreto, sus últimos caracteres ni controles para editarla o borrarla.

Una llave de agente necesita el permiso de datos habitual y, además, su persona debe autorizar esa conexión compartida con `permitir_api_a_llave`. Así, cada titular decide qué agentes salen hacia el servicio. `connection_uses.user_id` registra a quien hizo la llamada; los topes por servicio cuentan la cuota global y las conexiones compartidas añaden 30 llamadas diarias por persona por conexión. Open Exchange Rates queda limitado a 30 al día. Logo.dev mantiene además su flujo de fondo de logotipos.
