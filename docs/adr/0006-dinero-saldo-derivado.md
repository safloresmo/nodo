# 0006 — Dinero: saldo derivado y operaciones de varios lados

Estado: propuesto · 2026-12-13

## Contexto

En «yo» el saldo es un campo que cada operación sube y baja; por eso deshacer o archivar un movimiento no lo toca, hay que registrar el contrario, y con el tiempo varias cuentas dejaron de cuadrar con la suma de sus movimientos.

## Decisión

El saldo de una cuenta es la suma de los importes con signo de sus movimientos vivos y no se guarda. Un traspaso o un pago son dos movimientos con un mismo `operacion` y un mismo lote; la base exige al confirmar que sumen cero y vivan o se archiven juntos. Deshacer una operación deshace su lote entero. Las invariantes de dinero viven en disparadores de la base (migración 0007) para que ninguna escritura genérica las salte; sus errores llevan el SQLSTATE `NI001` y la capa de dominio los traduce a `invalido`. Lo que de verdad pasó en el banco y se revirtió se registra con su contrario; deshacer es para lo mal capturado.

La base conoce las colecciones del módulo Finanzas (`collections.owner_module = 'finanzas'`): es el precio de que las invariantes no dependan del código.

**Las reglas de un módulo valen por cualquier vía de escritura (migración 0016).** Una colección de un módulo puede declarar `soloModulo` (`collections.module_writes_only`): con una llave, solo las acciones de ese módulo la escriben, y las genéricas del núcleo (`crear_registro`, `crear_registros`, `cambiar_registro`, `archivar_registro`, `restaurar_registro`, `deshacer`, `deshacer_carga`) se rechazan con `sin_permiso`. El ejecutor de acciones anota en la transacción el módulo de la acción en curso (`nodo.module`, a partir del prefijo de su id) y un disparador de `records` compara ese nombre con el dueño de la colección; `applyChange` y `undo` lo dicen antes con palabras claras. Movimientos y cuotas de Finanzas lo declaran, así que las confirmaciones de dinero (`confirmar`) y la exclusión de `ajustar_saldo` no se saltan escribiendo directo. Aparte, con una llave nunca se crea ni se toca un movimiento de clase `ajuste` (lo afirma una persona), y `saldo_inicial` con llave pide aprobación desde $5,000. Una persona con sesión edita sus registros como siempre. La declaración no se quita (`collections_owner`) y la aplicación ni siquiera puede escribir esa columna.

**Metas, cuotas y tipo de cambio.** Un aporte no cambia de meta (la de origen podría quedar negativa; se archiva y se registra otro), la moneda de una meta con aportes no cambia, una cuota no sale de su compra a meses, y entre dos monedas la operación tiene exactamente dos lados y su `tipo_cambio` sale de los montos (a lo más un centavo de diferencia): el importador lo calcula de los montos y avisa si el del concepto no coincide. Los importes pasan de 100 mil millones de pesos no entran.

**Huellas.** Una huella solo cuenta mientras su registro está vivo (índice único parcial `not archived`): al deshacer un gasto o un traspaso, el reintento con la misma huella escribe de nuevo y queda en el libro, en vez de responder «repetido» sin escribir nada. Los importadores y la sincronización de conectores cuentan también los archivados (`archivedCounts`): lo que una persona archivó no se resucita y repetir una importación no duplica. Restaurar un registro cuya huella ya tomó otro vivo es un `repetido`. Corregir el texto o la fecha de un movimiento (`corregir_movimiento`) no cambia su huella guardada: repetir el alta o la importación sigue siendo un repetido y no pisa la corrección.

## Alternativas

Saldo guardado con una tabla mantenida por disparadores; partida doble completa; un solo registro con origen y destino.

## Consecuencias

- Los saldos cuadran por construcción y se pueden calcular a cualquier fecha.
- Dos personas escriben a la vez en la misma cuenta sin `conflicto`: nadie actualiza una fila compartida. Las altas leen la cuenta con `FOR SHARE` y archivar una cuenta con saldo se turna con ellas; los retiros de una meta se turnan con un candado de sesión y no con uno de fila, para no cruzar candados.
- Una operación o una meta se escribe lado por lado y solo el conjunto final se revisa: la restricción es diferida y falla en el `commit`, no en la sentencia. `withActor` traduce ese fallo.
- El historial de «yo» se conserva aparte (`imported_ledger`), de solo lectura.
- Un lote no debe tocar dos veces el mismo registro: el deshacer del segundo renglón ya no vería su versión.
- Lo que mira hacia adelante se calcula igual que el saldo, en cada lectura y sin guardar totales: la fecha de liquidación de una deuda, el diferencial de un ingreso (cada depósito guarda lo que se esperaba de él), el rendimiento de una inversión (el valor se captura a mano; lo aportado es el saldo) y las proyecciones. Un área hecha con una versión anterior del módulo se pone al día con `actualizar_area`, que solo añade colecciones y campos.
- El patrimonio neto también se deriva en cada lectura: lo que tienes (efectivo, cuentas corrientes y de ahorro, inversiones y retiro a su último valor capturado y, sin valor, a lo aportado, y los saldos a favor de una tarjeta) menos lo que debes (el saldo de tarjetas y préstamos; una compra a meses ya está completa en su tarjeta y sus cuotas no se suman otra vez). Una meta es dinero apartado dentro de una cuenta y no se suma aparte; el traspaso a una inversión mueve dinero de un lado al otro y cuenta una vez en cada uno. Los dólares se pasan a pesos con el tipo de cambio guardado de hace tres días o menos, y la hoja dice su fecha; sin uno reciente no se inventa: el total en pesos no los incluye y la hoja lo avisa, y el resumen sigue dando el neto de cada moneda por separado. La serie semanal usa el tipo de cambio de hoy para todas las fechas.
- El interés de una cuenta con rendimiento también se calcula en cada lectura y no se guarda: las condiciones (tramos, tope, retención) tienen vigencia y nunca se editan, solo se añaden; el interés real que reporta el banco es un movimiento de ingreso con su bruto y su retención, y lo estimado se muestra aparte, marcado como tal.
- El ahorro para el retiro sigue la misma regla: una aportación propia es un traspaso real (dos lados) y lo que aportan el patrón, el gobierno o la nómina no sale de ninguna cuenta del dueño, así que no es un movimiento ni un ingreso: solo suma a lo aportado (colección `aportaciones_retiro`) y el valor lo dice el estado de cuenta capturado. Los topes deducibles y la UMA son datos con vigencia por ejercicio, sin cifras en el código y siempre estimados.
- El fondo de ahorro de nómina sigue el mismo criterio que lo de terceros del retiro, pero se deriva en cada lectura de los recibos de Trabajo (no hay colección de aportaciones que copiar): una cuenta de clase `inversion` ligada a un empleo suma en lo que tienes y no en lo disponible, y al cobrarlo el depósito es un ingreso normal de otra cuenta mientras el fondo vuelve a cero.
