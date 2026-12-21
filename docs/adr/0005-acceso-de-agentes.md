# 0005 — Acceso de agentes

Estado: propuesto · 2026-12-13

## Contexto

Los agentes entran por MCP y por la API con llaves o, si su cliente no las acepta, con OAuth. Tienen que ver solo lo que la persona les dé, sin poder administrar nada, y todo lo que hagan debe quedar a su nombre y poder deshacerse.

## Decisión

El actor es persona más llave. Las llaves son filas de `agent_keys` con topes por área en `key_grants`: el permiso efectivo es el menor entre el de la persona y el de la llave, y lo calcula `app.can`, así que la seguridad por filas lo impone sin políticas nuevas. Con llave nadie es administrador ni operador, y `agent_keys` es invisible. El libro guarda `key_id` por omisión desde el contexto de la transacción y la política de inserción no deja falsearlo. La llave se guarda solo como hash y se muestra una vez. Las herramientas MCP se generan del registro de acciones; una acción con `agentes: false` no se lista ni se ejecuta con llave, y el nivel de la llave se exige al ejecutar cualquier acción (en el ejecutor, por MCP y por la API). El transporte es Streamable HTTP sin sesiones en `/mcp`, solo con `Authorization: Bearer`. El límite de uso queda en memoria mientras haya un proceso.

OAuth 2.1 lo da `@better-auth/mcp` 1.7.30 sobre la misma librería de autenticación: registro dinámico de clientes, PKCE y tokens JWT atados al recurso `/mcp`. Las áreas no viajan como alcances: la persona las elige en una pantalla propia (`/integraciones/autorizar`), y su elección queda en `agent_keys` (`kind = 'oauth'`) y `key_grants`, igual que una llave. `/mcp` verifica el token y busca la conexión vigente de esa persona con ese cliente; si no hay, 401 con el desafío de OAuth: revocar corta el acceso aunque el token siga firmado. Las notas por área son una colección más, y solo las personas escriben las de clase «regla».

## Alternativas

La llave como usuario propio; concesiones de llave dentro de `area_grants`; áreas como alcances de OAuth; lista blanca de acciones para agentes; sesiones MCP con SSE.

## Consecuencias

- Una llave no escribe por la vía genérica en las colecciones que un módulo declara «solo módulo» (por ejemplo, los movimientos de Finanzas): lo hace por las acciones del módulo, con sus confirmaciones (ADR 0006).
- Revocar una llave, o quitarle un área a la persona, corta al agente en la siguiente petición.
- Agregar una acción a un módulo la publica para agentes sin más trabajo; por eso la de administración debe marcarse, y la base la niega si se olvida.
- Un reinicio vacía el límite de uso.
- Crear áreas es un permiso expreso de la llave, por espacio y apagado por omisión (`key_space_grants`, migración 0017). Con llave nadie administra, así que la llave no inserta en `areas`: pasa por `app.create_area_as_key`, que exige que su persona administre el espacio y que la llave tenga el permiso, solo crea áreas «libres» y da a la llave `define` en la nueva. La persona lo da al crear la llave o la conexión y lo quita cuando quiera; el libro lo anota; quitarlo no quita las áreas ya creadas.
- Definir colecciones y tableros (también armar un área entera con `armar_area` o `ampliar_area`, o deshacerlo) pide nivel `definicion`; las acciones de administración siguen con `agentes: false`.
- Una llave o conexión se edita después de creada (`nucleo.editar_llave`, migración 0028): nombre, áreas y nivel (subir, bajar, añadir o quitar, siempre con el tope de la persona), permiso de crear áreas, conexiones con servicios y caducidad. El secreto no cambia; `nucleo.rotar_llave` lo sustituye y el anterior deja de valer en la misma transacción. Cada cambio deja un renglón por espacio al que la llave llega (`target_type = 'key'`) y vale desde la siguiente petición, porque las políticas leen `key_grants` en cada consulta. Ambas piden sesión reciente.
- Eliminar (`nucleo.eliminar_llave`, `eliminar_widget`, `eliminar_conexion`) borra secretos, topes y permisos, y no exige revocar antes. El libro nombra a la llave por `key_id`, así que si algún renglón (o un uso de conexión) la nombra, la fila de `agent_keys` queda como ficha mínima: `deleted_at`, sin hash, prefijo, cliente ni caducidad, revocada y fuera de toda lista; si nada la nombra, se borra entera. Así lo que hizo sigue diciendo «llave · persona» y se puede deshacer, sin claves foráneas colgando ni renglones «desconocidos». Una prueba recorre las llaves foráneas hacia `agent_keys` y `connections` y falla si aparece una que no cae en cascada ni está en la lista de excepciones justificadas. De una conexión OAuth, la API borra además sus tokens y, cuando ya no le queda ninguna conexión, el cliente registrado.
- Cada conexión OAuth se ve y se revoca en «Integraciones», igual que una llave. Si la librería cambia su manera de recordar consentimientos, la pantalla de áreas sigue saliendo mientras no haya conexión vigente (`postLogin`).
- Un registro abierto de clientes llena la tabla de clientes sin que nadie consienta; lo limita la librería por IP y, más adelante, un job que borre los que nunca se usaron.
