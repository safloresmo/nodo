# Arquitectura de Nodo

Estado: propuesta · 2026-12-13

El mapa completo: qué piezas hay, quién puede depender de quién y las reglas que se fijan antes de escribir código para no tener que rehacer después. La especificación dice **qué** se construye; los ADR, **por qué** se eligió cada cosa; este documento, **cómo encaja todo**. Si algo de aquí choca con un ADR, manda el ADR y se corrige este documento.

## 1. Capas y dependencias

```
apps/web      apps/api      apps/worker        ← entran peticiones, no hay reglas de negocio
     \            |            /
      \       packages/mcp    /                ← genera herramientas desde el registro de acciones
       \          |          /
        modules/* (finanzas, salud, …)         ← colecciones, acciones, bloques y resumen de cada área
                  |
        packages/plugin-sdk                    ← defineModule, defineAction, tipos
                  |
        packages/db                            ← esquema, RLS, withActor, la única puerta de escritura
                  |
        packages/core                          ← reglas puras: dinero, fechas, validación, permisos
```

`packages/blocks` (catálogo de bloques) y `packages/ui` (sistema de diseño) cuelgan de `core` y solo los usa `apps/web`.

`apps/worker` (trabajos en segundo plano y avisos) no importa módulos: sabe de ellos por el registro de `plugin-sdk` (`avisos` en `defineModule`). Hoy la API lo arranca dentro de su proceso, así que en `tests/capas.test.ts` está al nivel de `packages/mcp`, por debajo de `apps/api`.

Reglas, comprobadas en CI por una regla de lint de importaciones:

1. Las flechas van solo hacia abajo. Un paquete nunca importa de una app; `core` no importa de nadie.
2. `core` no toca red, disco, base ni reloj: recibe la fecha y la zona como argumentos. Por eso se prueba sin levantar nada.
3. Solo `packages/db` habla con Postgres. Nadie más importa el cliente de la base.
4. Un módulo no importa de otro módulo. Si dos áreas necesitan lo mismo, baja a `core`.
5. Las apps no contienen reglas de negocio: traducen una petición a una acción y devuelven el resultado.

## 2. Una sola puerta para escribir

Toda escritura, venga de la web, de la API, de un agente o de un job, sigue el mismo camino:

```
petición → acción (valida la entrada) → withActor(actor) abre transacción y fija el contexto de RLS
        → core decide: permiso, versión, huella, validación contra el esquema → registro nuevo + renglón del libro
        → db escribe ambos en la misma transacción → respuesta
```

- `core` decide y `db` ejecuta. `core.planChange(estado, cambio, actor)` es puro y devuelve qué escribir o un error; `db.applyChange()` lo carga, lo llama y lo guarda.
- No existe otra función que escriba en `records`, `collections`, `dashboards` o `ledger`. Las importaciones masivas y la migración desde la v1 usan la misma puerta.
- Leer también pasa por `withActor`; sin actor no hay filas (ADR 0002).
- Los cálculos de un tablero tienen topes (los mismos para la web, los widgets y MCP, porque todos pasan por la misma acción): a lo más 12 colecciones distintas, 5000 registros por colección (los más nuevos) y 20 000 por tablero; 40 bloques; ventanas de fechas ya acotadas por cada bloque (semanas hasta 26, meses hasta 24); 2 millones de caracteres de tablero calculado y 4 millones de respuesta de cualquier acción; la proyección de Finanzas admite 300 cargos fijos e ingresos recurrentes activos y 30 000 eventos. Cada sentencia de la base se corta a los 60 s. Pasado un tope hay un error que dice qué reducir.

## 3. Una definición, cuatro superficies

La pieza central es el **registro de acciones**. Una acción se define una vez:

```ts
defineAction({
  id: "finanzas.registrar_movimiento",
  permiso: "datos",              // leer | datos | definicion
  entrada: z.object({ … }),      // con descripciones: son la documentación
  salida: z.object({ … }),
  ejecutar: (ctx, entrada) => …,
});
```

De ahí salen, sin escribir nada más: la ruta REST (`POST /api/v1/acciones/finanzas.registrar_movimiento`) con su OpenAPI, la herramienta MCP, el comando de la paleta y el formulario de la web. Las operaciones genéricas del núcleo (`crear_registro`, `leer_registros`, `deshacer`…) son acciones como las demás, con prefijo `nucleo.`.

Consecuencias que se aprovechan:

- Una prueba recorre el registro y comprueba, para **cada** acción, que sin el permiso declarado responde `sin_permiso`. Una acción nueva queda cubierta sin escribir su prueba de permisos.
- Otra prueba falla si una acción de escritura no exige `motivo`.
- `prueba: true` (corre todo, comprueba las reglas de la base y deshace la transacción) y `confirmacion` (desde $5,000 la primera llamada responde `invalido` con un código atado a la acción, la persona o llave, la entrada y los saldos leídos) viven en el ejecutor: una acción solo los declara (`prueba`, `confirmar`).
- El límite de uso, el modo `prueba: true` y el registro de quién llamó viven en un solo sitio, el ejecutor de acciones.
- El ejecutor también exige el nivel de la llave (`leer`, `datos`, `definicion`) a cada acción, por MCP y por la API, no solo al listar herramientas; una llave sin ningún área no escribe ni define nada (lo que lea, la base se lo da vacío). Una prueba recorre el registro completo por las dos vías.
- La confirmación de una llave no la da la propia llave: la primera llamada responde `invalido` con una `solicitud`, una persona la aprueba desde «Integraciones» (`nucleo.aprobar_operacion`, que los agentes no tienen) y la misma llamada vale una vez, en los 3 días que dura la solicitud (tabla `approval_requests`, migración 0081: sobrevive a un reinicio). Vale para esa llave, esa acción y esa entrada exacta; si cambió el monto o lo que se leyó al pedirla (saldos, versiones), nace otra solicitud que dice qué cambió. La persona que actúa con su sesión sigue confirmando con el código.
- El inicio de sesión con contraseña se frena por cuenta y dirección de origen (la cabecera de IP configurada), cuenta solo los fallos y espera 30 s al quinto, el doble en cada fallo siguiente hasta una hora; entrar bien lo olvida. Quien no conoce la contraseña solo se frena a sí mismo: no hay bloqueo por cuenta, y la passkey no pasa por aquí. Sin cabecera de IP no hay freno por cuenta (solo el de la librería por IP).

## 4. Modelo de datos

Tablas del núcleo, ya con los cambios de los ADR. Todas las que llevan `workspace_id` tienen RLS forzada.

| Tabla | Guarda | Notas |
|---|---|---|
| `auth.*` | usuarios, sesiones, passkeys, y para OAuth: clientes, consentimientos, tokens de refresco y llaves de firma | las maneja la librería de autenticación; sin RLS; ahí no vive ningún permiso: lo que una conexión OAuth puede ver está en `agent_keys` y `key_grants` |
| `profiles` | `username`, nombre, zona horaria, idioma, `is_operator` | lo público de un usuario; `is_operator` solo se cambia con SQL de administrador (`nodo_app` no tiene permiso sobre esa columna) |
| `workspaces` | espacio personal o compartido | |
| `memberships` | usuario ↔ espacio, con rol (`owner`, `admin`, `member`) y `guest` (invitado a áreas sueltas: solo ve las suyas) | |
| `invitations` | invitación por enlace, con rol, áreas y caducidad | el token se guarda como hash |
| `access_invites` | invitación a una cuenta que ya existe (espacio o una sola área), con aceptación y caducidad | solo se lee; crear, responder y cancelar son funciones; ver ADR 0007 |
| `instance_invites` | código para registrarse en la instancia, con caducidad y usos | el código se guarda como hash; lo lee y crea solo el operador; se consume al crearse la cuenta |
| `areas` | área de un espacio; `module`, `module_version` | |
| `area_grants` | nivel por área (`read` < `write` < `define`), a un usuario | |
| `collections` | esquema de una colección; `version`; `owner_module` | con `owner_module`, no se archiva, no cambia de clave y sus campos propios no cambian; se le pueden añadir campos (ADR 0006) |
| `records` | `data` JSONB, `version`, `archived`, `fingerprint`, `batch` | lleva `workspace_id` y `area_id` |
| `dashboards` | definición del tablero (JSON de bloques); `version` | |
| `ledger` | actor, llave (si la hubo), acción, objetivo, antes, después, motivo, lote | solo se inserta; `key_id` llega solo del contexto de la transacción |
| `agent_keys` | llave de acceso (o conexión OAuth: `kind = 'oauth'`, con el `client_id`) de una persona para agentes y scripts; con nombre, caducidad opcional y revocación; de una llave se guarda solo el hash | `app.key_id()` la fija `withActor`; una llave nunca ve esta tabla; un token OAuth vale mientras su fila esté vigente |
| `key_grants` | el tope de nivel de una llave por área | el permiso efectivo es el menor entre la persona y la llave (`app.can`) |
| `imported_ledger` | el libro de «yo» importado: autor, acción, antes, después y el registro de Nodo al que corresponde | solo lectura (`select` con `app.can`); `insert` solo para quien administra el espacio y sin llave |
| `shares` | enlace público de solo lectura, con caducidad | |
| `purges` | lo eliminado a propósito: tipo (`area`; la Fase 6 añade `account`), id y fecha | solo la escribe `app.delete_area`; se reaplica al restaurar un respaldo (`infra/purgas.sql`); `nodo_app` no la lee |
| `push_subscriptions`, `push_sent`, `notification_settings` | los dispositivos con avisos de cada persona (dirección y llaves del navegador), qué avisos ya salieron a cada uno y sus preferencias (hora, tipos apagados, montos en el aviso) | de una sola persona (`user_id = app.user_id()`) y sin llave; un navegador compartido cambia de dueño con `app.push_subscribe` |
| `documents` | los documentos de una persona (licencia, INE, pasaporte…): vencimiento, aviso, lista para renovar e historial; solo los últimos 4 dígitos, nunca el número completo | de una sola persona (`user_id = app.user_id()`): no los ven el espacio, quien comparte un área ni el operador; ninguna llave entra, aunque sea de la misma persona; sin borrado (se archiva); ver migración 0061 |
| `mood_days`, `symptoms`, `symptom_days`, `mood_settings` | «Cómo te sientes» (Salud): el ánimo de cada día con su nota, los síntomas que la persona elige, la fuerza de cada uno por día y su recordatorio opcional | de quien los escribió (`user_id = app.user_id()`) y con permiso en el área: en una Salud compartida nadie más los ve, ni quien administra el espacio ni el operador; con llave, solo una llave o conexión de esa persona (`app.key_is_person`), nunca un widget, un enlace público ni un webhook; no viven en `records`, así que ningún tablero, búsqueda ni libro de cambios los alcanza, y quitar borra de verdad; ver migración 0067 |
| `friend_links`, `friend_notices` | el enlace público de una cuenta entre amigos (solo se guarda el hash de su token, apagable, abre hasta 30 días después de quedar a mano) y los avisos de «ya le pagué» que deja quien lo abre (uno pendiente por pareja, sin texto ni monto elegido) | de quien comparte (`owner_id = app.user_id()`), sin llave; quien abre el enlace solo pasa por `app.friend_public_view` y `app.friend_notice_add`; ver migración 0063 |
| `gift_people`, `gift_dates`, `gift_ideas`, `gift_budgets`, `gift_photos` | «Para regalar» en «Por comprar»: a quién se le regala, sus fechas (cumpleaños, aniversario, Navidad el 25 de diciembre, Día de las madres el 10 de mayo u otra que la persona escribe), las ideas con precio, historial de precios y «avísame si baja a», lo comprado y regalado con su ocasión y año, el presupuesto por persona y año (un año sin fila hereda el anterior) y las fotos | de una sola persona (`user_id = app.user_id()` y sin llave): ni quien comparte «Por comprar», ni el espacio, ni el operador, ni widgets, enlaces públicos o conectores lo ven; van en tablas propias y no en colecciones porque una colección siempre se comparte con el área; sin borrado (se archiva); las fotos solo por funciones (`app.regalo_foto_*`) y la ruta `/api/regalo-foto/:id`; ver migración 0064 |
| `area_order` | el orden en que una persona ve sus áreas (ids), igual en barra, «Más», hoja «Áreas», paleta e inicio | de una sola persona (`user_id = app.user_id()`) y sin llave |
| `jobs` | la cola de trabajos en segundo plano: tipo, persona, ventana (`resumen:2026-12-14`), estado e intentos; nunca contenido | la persona ve los suyos y solo puede pedir una prueba; la cola la manejan funciones que se niegan con un actor puesto; ver ADR 0009 |

Reglas:

- **Compartir** (ADR 0007): se invita a una cuenta por nombre de usuario, a un espacio o a un área, y la persona acepta desde su bandeja; quien invita no puede saber si el nombre existe. Retirar acceso borra los topes de las llaves de esa persona; mover un área lleva todo con ella en una transacción (toda llave foránea hacia `areas` o `collections` con `workspace_id` lleva `ON UPDATE CASCADE`).
- **Quitar un área, en dos pasos** (migración 0012): «archivar» (`nucleo.archivar_area`) no borra nada y la deja visible solo para quien administra el espacio (`app.can` la niega a miembros, invitados, llaves, conexiones y widgets); «restaurar» (`nucleo.restaurar_area`) la devuelve igual. Solo un área archivada se **elimina definitivamente** (`nucleo.eliminar_area` → `app.delete_area`), de inmediato y sin papelera con plazo: el archivado es la red de seguridad. Solo la **dueña o el dueño del espacio** (un administrador archiva y restaura, no elimina), nunca con llave ni conexión (`agentes: false` y la base lo rechaza), y hay que escribir el nombre exacto del área. En una sola transacción se borran las concesiones, colecciones, registros, tableros, notas, el libro del área, el historial importado, los topes de llaves y conexiones, las invitaciones a esa área y los widgets con su llave; el área se quita también del JSON de las invitaciones que la nombran (una que se queda sin áreas se cancela). Las llaves y conexiones siguen existiendo, sin tope sobre el área. **Constancia:** un renglón `delete_area` en el libro del espacio (sin área, visible para quien administra) con el nombre, el módulo, el identificador y los conteos, sin contenido; los renglones del libro que ya nombraban el área por su id (invitaciones, mudanzas) se quedan, son historia del espacio. **Que no quede nada suelto:** casi todo cae por `on delete cascade` desde `areas`; lo único sin cascada son los widgets y sus llaves, que borra `app.drop_area_widgets`. Una prueba recorre el catálogo (toda llave foránea hacia áreas, colecciones, tableros o registros debe ser en cascada, y toda tabla con `area_id` debe traer filas de ejemplo que la eliminación borra) y otra busca el id del área en todas las columnas; una tabla nueva que lo olvide hace fallar el CI. **Respaldos:** los anteriores aún contienen el área; la eliminación se anota en `purges`, `infra/respaldo.sh` la copia a `purgas.txt` junto a los respaldos y `infra/restaurar.sh` la reaplica con `infra/purgas.sql` antes de abrir el servicio (ADR 0003).
- **Identificadores**: UUID versión 7, generados por la base (`uuidv7()`). Ordenan por fecha de creación y el cliente puede proponer el suyo al crear sin conexión.
- **Las notas de un área** son una colección más (`notas`), no una tabla aparte: un disparador la crea con cada área, con `clase` (regla, observacion, pendiente, propuesta), `texto` y `vence`. Con llave, la base solo deja escribir las tres últimas clases y no deja cambiar la colección; `nucleo.leer_notas` las junta y es lo primero que la guía del servidor MCP manda leer.
- **Dinero**: entero en centavos más moneda. Nunca decimales. Una conversión guarda el tipo de cambio usado. El saldo de una cuenta es la suma de sus movimientos y nunca se guarda; las operaciones de dos lados (traspaso, pago de tarjeta, compra a meses) las cuida la base (ADR 0006).
- **Salud** (migración 0018): como Finanzas, las reglas de sus colecciones viven en la base y valen por cualquier vía, también la de los conectores: unidades y rangos, un pesaje por instante y origen, huella en lo que viene de un servicio, calorías contra macros y un entrenamiento que no se archiva con ejercicios vivos. Sus colecciones no son «solo módulo»: la sincronización escribe con la llave de la conexión.
- **Casa** (migración 0020): una persona es el id de una cuenta con acceso al área (`app.area_people`); las partes vivas de un gasto suman su monto, los turnos y las rotaciones apuntan a personas con acceso, quien pierde el acceso deja libres sus turnos (`app.casa_reconcile`), y decidir la rotación es de quien define el área. **Cada quien anota lo suyo** (migración 0026): un módulo declara en cada colección qué escribe solo la propia persona (`propios` en `ModuleCollection`, columna `collections.own_rules`: `soloCreador`, `filaDe`, `soloPropio`, `alMenosUno`, `cedible`, `relacionPropia`) y la base lo impone por cualquier vía, con sesión o con llave (con llave, «la persona» es la dueña de la llave); quien define el área corrige lo de cualquiera y queda en el libro con su nombre y su motivo; las acciones del propio módulo se rigen por su código en lo de los campos; quien deshace un renglón suyo vuelve el registro a como estaba. Los saldos entre personas se calculan, no se guardan. **Personas reales** (migración 0042): una persona de Casa es una cuenta con acceso al área (`app.area_people`) o con una invitación vigente a su usuario (`app.house_pending`, `app.house_known`); las anotaciones importadas de `miembros` ya no son personas, solo las cambian las acciones de Casa (`app.check_house_member`) y se emparejan con una cuenta o se archivan. El saldo de quien sale se conserva y quien define puede liquidarlo mientras siga pendiente.
- **Inventario de Casa** (migración 0065): tres colecciones más de Casa que solo escriben sus acciones (`cosas`, `papeles`, `arreglos`; las Casas anteriores las ganan con `actualizar_casa`). Reutiliza lo que Casa ya tiene: la garantía de una cosa es un vencimiento ligado (un vencimiento solo puede ser de una cosa y la liga la hace la persona, nunca por su cuenta), el mantenimiento son quehaceres ligados y el cuarto es el de los quehaceres. El total es lo que costó cada cosa (centavos; lo sin precio no suma y se cuenta aparte). La foto de una cosa o de un papel usa el camino de la foto del ticket (`app.ticket_poner` admite también `casa/cosas` y `casa/papeles`): solo una persona con sesión que pueda leer la Casa la ve, nunca una llave, un widget ni un tablero (`ver_tablero_casa` no lee estas colecciones). **Cuartos por casa** (migración 0082): cada casa guarda los suyos en la colección `cuartos` de Casa (un registro por cuarto: nombre, dibujo y lugar; se crea al definirlos y solo la escriben las acciones `definir_cuartos` y `ver_cuartos` los lee). Sin ella vale la lista de siempre. La base revisa el cuarto de una cosa o de un quehacer contra la lista de ESA casa (`app.cuartos_de`), solo cuando cambia y no al deshacer; renombrar o quitar mueve lo guardado en un solo lote que `deshacer_carga` revierte entero. **Plantas de Casa** (migración 0083): tres colecciones más que solo escriben las acciones (`plantas`, `cuidados_plantas` y `salidas_plantas`; las Casas anteriores las ganan con `actualizar_casa`), sin tablas nuevas, así que la descarga de datos las lleva con el resto de la Casa. Cada planta vive en un cuarto de la casa (el cuarto se mueve con ella al renombrar o quitar). Los días de riego con que empieza son una sugerencia por tipo, editable; al regar se pregunta cómo estaba la tierra y eso ajusta el intervalo de ESA planta (`plantas-calculos.ts`, compartido con la web). Cada riego, abono, trasplante o foto es un renglón de `cuidados_plantas`; la foto de un renglón usa el camino de la foto del ticket (`app.ticket_poner` admite también `casa/cuidados_plantas`) y la de antes y la de ahora son la primera y la última. «Voy a salir» guarda quién se va y quién riega (una cuenta con acceso al área). No identifica plantas ni dice cómo cuidarlas, y no avisa de toxicidad para mascotas: no hay una fuente citable que lo respalde y Casa no lee Mascotas.
- **Trabajo** (migración 0021): turnos y tarifas se conservan como en la rama trabajo.
- **Relaciones**: el tipo de campo `relacion` (`{ tipo: "relacion", coleccion: "<clave>" }`) guarda el id de un registro vivo de esa colección en la misma área; `core` valida la forma y un disparador (`app.check_relations`) que exista, sea del área y esté vivo. Los bloques muestran el primer campo del registro apuntado.
- **Módulos**: `defineModule` (en `plugin-sdk`) declara colecciones, tableros por defecto y acciones; `seedModule` siembra un área con ellas. Hoy lo usa `finanzas.crear_finanzas`; que `nucleo.crear_area` con un módulo lo llame es el punto de unión pendiente.
- **Plantillas de área**: una plantilla (`Plantilla` en `plugin-sdk`) es solo datos: nombre, descripción, acento (`modulo`), colecciones con sus campos, tableros con bloques que nombran las colecciones por clave y, si se quiere, registros de ejemplo marcados «(ejemplo)». Añadir una es añadir un archivo en `modules/nucleo/src/plantillas/catalogo/` con `export default definePlantilla({…})` (copia uno parecido); otro módulo aporta las suyas con `registrarPlantilla`. `nucleo.crear_area_desde_plantilla` la valida con los validadores de siempre (`validarPlantilla`, que la prueba corre sobre todas) y la aplica en una sola transacción: área, colecciones y tableros con su renglón en el libro y, con «ejemplos», los registros en un lote que `nucleo.deshacer_carga` archiva juntos; el área se deshace con `nucleo.archivar_area`. Es una acción de personas (`agentes: false`), como `crear_area`. Una plantilla con `via` delega en la acción propia del módulo (Finanzas: `finanzas.crear_finanzas`). Un área nueva necesita su acento en `packages/ui/src/tokens.css`.
- **Bloques con «resumen»**: `cifra`, `tira` y `lista` pueden leer, en vez de una colección, una cifra o una tabla ya calculada por el módulo del área (`resumen: { clave, area? }`). Es la misma cuenta que lee el agente con el resumen del módulo. Un área de Finanzas se pinta con `finanzas.ver_tablero_finanzas`, que añade esa fuente a lo que hace `nucleo.ver_tablero`.
- **Tiempo**: los instantes, en UTC (`timestamptz`). Las fechas de calendario (un pago, un pesaje) son fechas sin hora, `AAAA-MM-DD`, en la zona de quien las escribe. «Hoy» se calcula siempre con la zona del usuario, nunca con la del servidor.
- **Lo desconocido es `null`**, nunca cero ni cadena vacía.
- **No se guardan totales**: los calcula `resumen()`.

## 5. Esquemas que cambian sin romper datos

Lo que más duele con el tiempo es cambiar la forma de los datos. Reglas desde el día uno:

- La **clave** de un campo (`recamaras`) es para siempre. La **etiqueta** («Recámaras») cambia cuando se quiera.
- Quitar un campo lo oculta; el dato sigue en los registros y en el libro.
- Cambiar el tipo de un campo es una acción explícita, con motivo y reversible, que convierte los registros en un lote.
- Un módulo en código lleva `version` y una lista de migraciones numeradas; cada área recuerda en qué versión está y las aplica en orden al actualizarse. Una migración se puede correr dos veces sin daño.
- Un tablero guarda la versión del catálogo con que se hizo. Un bloque desconocido o con opciones inválidas se muestra como «bloque no disponible»; nunca tumba el tablero.
- **Migraciones de la base**: solo hacia adelante y en dos pasos (primero se añade, después se quita en otra versión), para que la versión anterior de la aplicación siga funcionando si hay que volver atrás.

## 6. Nombres: inglés adentro, español en el borde

- **Código y base de datos en inglés**: tablas, columnas, funciones internas, paquetes.
- **Lo que leen las personas y los agentes, en español de México sin acentos en los identificadores**: ids de acciones, parámetros, códigos de error, claves de campos de usuario, ids de bloques. Es el vocabulario que ya conocen los agentes de la v1.
- La traducción ocurre en un solo sitio: la definición de cada acción.

| En el borde | Adentro |
|---|---|
| espacio | workspace |
| área | area |
| colección | collection |
| registro | record |
| tablero | dashboard |
| bloque | block |
| libro | ledger |
| llave | api key |
| motivo | reason |
| huella | fingerprint |
| lote | batch |
| archivar | archive |

## 7. Errores y versiones del contrato

Un error tiene siempre la misma forma, `{ error, mensaje, detalle? }`, con un código de lista cerrada:

`invalido` · `sin_sesion` · `sin_permiso` · `no_existe` · `conflicto` · `repetido` · `limite` · `no_disponible`

- La API vive en `/api/v1`. Añadir campos o acciones no cambia la versión; quitar o cambiar el significado de algo, sí.
- El id de una acción no se renombra: se crea otra y la vieja se marca obsoleta durante una versión.

## 8. Entornos y configuración

| Entorno | Base | Secretos |
|---|---|---|
| local | Postgres en contenedor | Varlock con la app de 1Password |
| CI | Postgres en contenedor | ninguno real |
| producción | Postgres en la VM | Varlock con cuenta de servicio |

Toda la configuración llega por variables declaradas en `.env.schema`. El código no lee archivos de configuración ni distingue entornos por nombre: se comporta según sus variables.

## 9. Pruebas

| Nivel | Dónde | Qué cubre |
|---|---|---|
| Unitarias (`node --test`) | `core`, módulos | dinero, fechas, validación, permisos, resúmenes |
| Con base real | `db` | RLS, la puerta de escritura, deshacer, migraciones |
| De contrato | registro de acciones | permiso y motivo de cada acción, generadas |
| De punta a punta | `apps/web` (Fase 1 en adelante) | recorridos en escritorio y en móvil |

El CI bloquea si falla cualquiera, si una tabla con `workspace_id` no tiene RLS o si un paquete importa hacia arriba.

## 10. Cuándo está terminada una fase

1. Su plan fue aprobado antes de empezar.
2. Sus criterios de aceptación de la especificación pasan como pruebas automáticas, no a mano.
3. Las decisiones tomadas en el camino tienen su ADR.
4. `README.md` y este documento describen lo que hay, no lo que había.
5. Desde la Fase 0b: el simulacro de restauración sigue pasando.

## 11. Decisiones que faltan y cuándo vencen

Tomadas en la Fase 2 (ADR 0005): el formato de las llaves, OAuth para agentes y el consentimiento por área.

| Decisión | Se toma antes de |
|---|---|
| Sistema de diseño (tras elegir entre las propuestas) | Fase 1 |
| Cambios en vivo: qué eventos y por qué canal | Fase 1 |
| Sincronización sin conexión | Fase 4 |
| Archivos: subida, límites y miniaturas | el primer módulo que los use |
| Bóveda | Fase 6 |
| Proveedor de correo y aviso de privacidad | abrir el registro |
