# 0011 — Extensiones declarativas

Estado: propuesto · 2026-12-13

## Contexto

El dueño pidió que Nodo sea fácil de modificar: poner y quitar piezas, «agregar mods, plugins, elementos en general», sobre todo en un área en blanco, donde un agente debe poder armar lo suyo («créame una lista» y que la cree). Hoy ya existen tres puntos de extensión, pero todos viven en el código: los módulos (`defineModule`), las plantillas de área (`definePlantilla`, un archivo por plantilla en `modules/nucleo/src/plantillas/catalogo/`) y los conectores (`defineConnector`). Una persona o un agente pueden crear colecciones y tableros con acciones, pero no guardar lo que armaron para usarlo otra vez, ni pasárselo a otra cuenta, ni dejar que algo corra solo.

La especificación (§8) dejaba para después «módulos de terceros cargados en sandbox». Nodo es multiusuario y su aislamiento entre cuentas vive en la base (ADR 0002): cualquier código ajeno que corra dentro del proceso de la API tiene a mano el pool, las variables de entorno (la clave de conectores, la de la sesión) y la memoria de las peticiones de otras personas. Por eso este ADR decide que las extensiones son **datos**, no código.

## Decisión

### Qué es una extensión

Un **paquete de datos** en JSON con manifiesto y versión: `formato` (1), `id` (slug estable), `nombre`, `descripcion`, `version` (semver), `alcance` (`area` o `espacio`) y las piezas que aporta, todas armadas con lo que Nodo ya sabe validar:

| Pieza | Es | Se valida con |
|---|---|---|
| Colecciones y campos | esquema con los tipos de `core`, relaciones por clave | `validateCollectionSchema` |
| Campos calculados | una fórmula del lenguaje de expresiones (plan, §2.1) | el analizador de `core` |
| Tableros y vistas guardadas | bloques del catálogo cerrado; filtro, orden y agrupación | `validateDashboard`, `checkBlockAgainstSchemas` |
| Bloques compuestos | una tarjeta que junta de 2 a 4 bloques del catálogo | el mismo validador, bloque por bloque |
| Acciones compuestas | una secuencia de acciones existentes con parámetros | el esquema de entrada de cada acción |
| Recordatorios y automatizaciones | disparador, condición y acciones existentes | lista cerrada de disparadores y acciones |
| Definiciones de conector | un preajuste de «API con llave»: dominio, cabecera y operaciones con ruta fija | `rutaSegura`, `esNombreExterno` |

Una plantilla de área es una extensión de alcance `espacio`; las plantillas actuales siguen valiendo tal cual (sin `version` cuentan como 1.0.0) y se muestran como «de Nodo». Dentro de una extensión todo se nombra por **clave**, nunca por id: un bloque lee `"coleccion": "servicios"`, no un uuid. Así el paquete no puede apuntar a datos de nadie.

### Qué NO puede hacer, y por qué

- **Ejecutar código.** Ni JavaScript, ni SQL, ni expresiones regulares, ni HTML o markdown con guiones. Lo único parecido a un programa es el lenguaje de expresiones: total (sin bucles, sin recursión, sin funciones propias), con coste acotado y sin acceso a nada fuera del registro y sus relaciones.
- **Leer o escribir fuera de donde se instala.** Lo que crea queda en el área o el espacio elegidos; corre con los permisos de quien la instala y nunca con más.
- **Traer datos de nadie.** Un paquete no lleva registros, salvo ejemplos marcados «(ejemplo)» en un lote propio, como las plantillas de hoy. Exportar un área nunca incluye sus registros.
- **Traer secretos.** Una definición de conector dice dónde va la llave; la llave la pega la persona en «Integraciones», como hoy.
- **Escribir reglas.** No crea notas de clase `regla` ni cambia la guía del servidor ni las descripciones de las herramientas.
- **Llamar servicios externos desde una automatización.** En esta versión una automatización solo usa acciones internas de nivel `datos`; así ningún dato sale de Nodo sin que una persona lo pida.
- **Crear identidades.** No crea llaves, conexiones, widgets, enlaces ni webhooks.

### Cómo se valida

Todo pasa por `nucleo.ensayar_extension` antes de escribir nada: la forma del manifiesto, cada pieza con su validador de siempre (los mismos que usan `validarPlantilla` y cada escritura), las referencias por clave, los nombres y los topes (256 KB por paquete; 20 colecciones, 20 tableros, 20 acciones y 10 automatizaciones). Devuelve **todos** los errores a la vez, cada uno con dónde está y cómo se arregla, y una vista previa de lo que crearía. Instalar repite la validación dentro de la transacción y escribe por la puerta de siempre (`createCollection`, `createDashboard`, `applyChange`): todo o nada, con un renglón del libro por pieza y un `lote` común. Lo que una extensión pide (crear un área, automatizaciones, un conector) se **calcula** del contenido; el manifiesto no lo declara, así que no puede mentir.

### Quién la instala

- **Por persona: la biblioteca.** Cada persona tiene una biblioteca privada de extensiones (las que guardó, importó o le compartieron). Estar en la biblioteca no activa nada.
- **Por área:** añade piezas a un área existente. Pide `definicion` en esa área.
- **Por espacio:** crea un área nueva. Pide administrar el espacio.
- Un agente necesita además el permiso nuevo «instalar o publicar extensiones» de su llave, y para crear un área, el de «crear áreas en este espacio». Los dos están apagados por omisión y se ven en la pantalla de consentimiento y en la lista de llaves.

### Versiones y actualización sin pisar lo que la persona cambió

Cada pieza instalada recuerda la huella (SHA-256 del JSON canónico) con que llegó. Al actualizar se compara pieza por pieza: lo que nadie tocó se reemplaza; lo que la persona cambió se queda como está y la versión nueva de un tablero llega aparte, como «(nueva versión)», que es lo que ya hace `finanzas.actualizar_area` (ADR 0008); una colección solo gana campos, con las reglas de `planSchemaChange` (ninguno desaparece ni cambia de tipo). Lo que la versión nueva ya no trae se queda y deja de ser de la extensión. La vista previa dice todo esto antes de aplicar; actualizar es una acción explícita, nunca automática.

### Desinstalar limpio

Quitar una extensión apaga al momento sus automatizaciones (revoca su llave), quita sus recordatorios y sus acciones compuestas y **archiva** sus tableros y colecciones; ningún registro se borra ni se archiva uno por uno. Todo queda en un lote y se deshace junto. La persona puede elegir «conservar como mío»: nada se archiva y las piezas dejan de estar ligadas a la extensión. Si la extensión creó el área, borrar todo es el camino de siempre: archivar el área y eliminarla (solo la dueña o el dueño del espacio).

### Cómo se comparte

«Guardar como plantilla» convierte un área o un tablero en una extensión de la biblioteca (ids a claves, sin registros, sin piezas de módulos que no viajan). «Exportar» baja ese JSON como archivo `.nodo.json`; «Importar» lo sube, lo valida y lo deja en la biblioteca, con su origen («de un archivo», «de @usuario», «de Nodo») y su huella a la vista. No hay un catálogo público abierto: compartir es por archivo o por la biblioteca de un espacio, que ven sus miembros.

### Lo que corre solo actúa como quien lo instaló

Un recordatorio solo lee: entra al resumen de la mañana de cada persona que lee el área, calculado como ella (ADR 0009), y no necesita identidad. Una automatización sí escribe, y tiene su propia fila en `agent_keys` (clase `automatizacion`) con tope en su área y una referencia a la llave que la creó (o a ninguna, si la creó la persona). Su permiso efectivo es el menor entre el suyo, el de esa llave y el de la persona; si la llave se revoca o la persona pierde el área, deja de poder en la siguiente corrida y se apaga. Corre en la cola de trabajos actuando como la persona más esa llave (ADR 0009), con límites de frecuencia, sin cascadas (lo que escribe una automatización no dispara otras) y se apaga sola tras cinco fallos seguidos.

## Modelo de amenazas

| Amenaza | Qué se hace |
|---|---|
| Extensión maliciosa (un archivo de internet) que crea basura o borra en masa | No hay borrar; todo va en un lote que se deshace junto; vista previa honesta de cada pieza; sus automatizaciones llegan apagadas y cada una se enciende a mano |
| Un agente publica o instala una extensión | Solo con el permiso «extensiones» de su llave; lo que instala lleva su nombre en el libro; sus automatizaciones nacen apagadas y mueren con su llave |
| Inyección de instrucciones en nombres, descripciones o textos de ayuda | El texto de una extensión es un dato: nunca entra en las instrucciones del servidor, en `guia` ni en descripciones de herramientas; llega a los agentes como valor JSON con `origen: "extension"`; no puede escribir reglas |
| Expresiones costosas | Gramática sin bucles; tope de 500 caracteres, 64 nodos, profundidad 12 y 3 agregaciones por fórmula; presupuesto de evaluación por petición; al pasarlo, el bloque sale en «error» y nada se cae |
| Nombres que suplantan («Finanzas oficial», una acción llamada `crear_registro`) | Palabras reservadas y ids de módulos rechazados; comparación sin acentos ni mayúsculas dentro de la biblioteca; el origen y la huella siempre a la vista; las acciones compuestas se llaman por una sola herramienta (`usar_accion`), nunca como herramientas nuevas |
| Fuga hacia fuera | Las automatizaciones no llaman servicios externos; un conector declarado muestra su dominio en la vista previa y sigue con las defensas de `llamadas.ts` |
| Saltarse el aislamiento entre cuentas | Toda escritura pasa por `withActor` y la seguridad por filas; un paquete no lleva ids |

## Alternativas

- **Código de terceros en el servidor**: es lo más flexible y lo más peligroso; el código comparte proceso con el pool, los secretos y las peticiones de otras cuentas. RLS protege consultas, no la memoria del proceso. Descartado.
- **Código aislado en un entorno limitado** (un intérprete embebido, WebAssembly, un proceso aparte): en una máquina de 1 GB cada entorno pesa decenas de MB, los motores embebidos tienen historial de escapes, y aun así habría que darle una API para leer y escribir: la misma superficie que aquí se ofrece como datos, más un motor que mantener. Descartado por ahora.
- **Guiones en el navegador**: correrían con la sesión de la persona (lo mismo que un XSS), romperían la CSP estricta y no funcionarían para agentes ni en segundo plano. Descartado.

**Cuándo se reconsidera un entorno aislado**, y solo si se cumplen todas: aparece una necesidad real que se repite y no cabe en el lenguaje declarativo (por ejemplo, leer el formato propio de un banco); corre fuera del proceso de la API, en una máquina con memoria para ello; habla con Nodo solo por la API pública con una llave como cualquier agente, sin acceso a la base ni a variables; y el motor elegido tiene límites de memoria y tiempo probados y nada a su alcance que no se le pase explícitamente.

## Consecuencias

- Lo que se puede extender crece con el catálogo de piezas, no con código ajeno: un bloque, una función de expresiones o un disparador nuevo es trabajo nuestro, con su prueba.
- Una extensión no puede hacer nada que la persona no pudiera hacer a mano con acciones; el daño posible es el de esa persona y siempre se deshace.
- Dos tablas nuevas (biblioteca e instalaciones, y definiciones de área) y una clase nueva de llave.
- Las plantillas de código pasan a ser extensiones «de Nodo»; añadir una sigue siendo añadir un archivo.
- Lo que no cabe en el lenguaje se queda fuera hasta que se justifique añadirlo al catálogo, o un entorno aislado con las condiciones de arriba.
