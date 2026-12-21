# Fórmulas de los campos calculados

Un campo `{ tipo: "calculado", formula: "…" }` se calcula al leer: nunca se guarda ni se escribe. El lenguaje es total (sin bucles, sin recursión, sin funciones propias) y solo ve el registro y sus relaciones. El código vive en `packages/core/src/expresiones*.ts`; el diseño, en el ADR 0011 y el plan de extensiones (§2.1).

## Gramática

```
expresion   = disyuncion ;
disyuncion  = conjuncion { "o" conjuncion } ;
conjuncion  = negacion { "y" negacion } ;
negacion    = "no" negacion | comparacion ;
comparacion = suma [ ( "=" | "<>" | "<" | "<=" | ">" | ">=" ) suma ] ;
suma        = producto { ( "+" | "-" ) producto } ;
producto    = signo { ( "*" | "/" ) signo } ;
signo       = "-" signo | atomo ;
atomo       = numero | texto | "verdadero" | "falso" | "vacio" | "nulo" | "(" expresion ")"
            | funcion "(" [ expresion { "," expresion } ] ")" | referencia ;
referencia  = clave [ "[" clave "]" ] [ "." clave ] ;
```

- Precedencia, de menor a mayor: `o`, `y`, `no`, comparación, `+ -`, `* /`, signo menos. Todo asocia por la izquierda; las comparaciones no se encadenan (`a < b < c` es error: escribe `a < b y b < c`).
- Números con punto decimal (`2.5`), hasta 15 cifras. Textos entre `"` o `'`; dentro, `\\`, `\"` y `\'`.
- Las claves y funciones son `[A-Za-z0-9_]`, sin acentos ni ñ (`anio`, no `año`). Se escriben tal cual están en el esquema.
- `campo` lee un campo del registro. `relacion.campo` lee un campo del registro al que apunta una relación: **un solo salto**.
- `coleccion.campo` y `coleccion[relacion].campo` solo existen dentro de un resumen (`suma`, `cuenta`…): recorren los registros de esa colección que apuntan a este. Si la colección tiene una sola relación hacia esta, basta `servicios.costo`; si tiene varias, se dice cuál: `viajes[origen].km`.
- `y`, `o` y `no` también valen como funciones: `y(a, b, c)`, `o(a, b)`, `no(a)`.

## Tipos

`numero`, `dinero`, `texto`, `fecha`, `booleano` (verdadero/falso) y `vacio`. Las fechas son `AAAA-MM-DD` (años 1 a 9999). Los campos `lista` y `enlace` no se pueden leer como valor (el enlace sí, como texto); una relación solo sirve con `vacio(relacion)` o para saltar (`relacion.campo`).

| Operación | Resultado |
|---|---|
| número `+ - * /` número | número |
| dinero `+ -` dinero (misma moneda) | dinero |
| dinero `*` número, número `*` dinero, dinero `/` número | dinero |
| dinero `/` dinero (misma moneda) | número |
| dinero con otra moneda, dinero `+` número, dinero `*` dinero, número `/` dinero | **error al definir** |
| fecha `+ -` lo que sea | error: usa `sumar_dias`, `sumar_meses`, `dias_entre` |
| texto `+` texto | error: usa `concatenar` |
| `= <> < <= > >=` entre dos valores del mismo tipo | booleano (los textos se comparan por código de letra, con mayúsculas distintas de minúsculas; con booleanos solo `=` y `<>`) |

**Dinero.** Siempre son centavos enteros con su moneda; nunca hay coma flotante en un monto guardado. Al multiplicar o dividir un monto entre un número, el resultado se redondea **al centavo, con las mitades alejándose del cero** (5 centavos × 0.5 = 3; −5 × 0.5 = −3; 10.01 ÷ 2 = 5.01 pesos). Antes de redondear, el producto se limpia a 12 cifras significativas para que `1.005` se comporte como se escribe. Si el resultado no cabe en un entero seguro (más de 9 × 10¹⁵ centavos), da vacío. La moneda de un campo puede ser fija (`moneda`) o venir de otro campo del registro (`moneda_en`): en el segundo caso la comprobación ocurre al calcular y, si no coinciden, el resultado es vacío con motivo.

**Vacío.** Un campo sin valor, una relación vacía o rota, una división entre cero, una fecha fuera de rango o un resumen sin datos dan **vacío con un motivo**; nunca un error. El vacío se propaga (`vacio + 1` es vacío), con estas excepciones: `y` y `o` siguen la lógica de tres valores (`falso y vacio` es falso; `verdadero o vacio` es verdadero); `si` y `o_si_vacio` solo evalúan la rama que eligen; `concatenar` trata el vacío como texto vacío; los resúmenes se saltan los registros sin valor. Comparar con el literal `vacio` usando `=` es error al definir: usa `vacio(campo)`.

## Funciones

| Función | Qué hace | Ejemplo |
|---|---|---|
| `si(c, a, b)` | `a` si `c` es verdadero, si no `b`; `c` vacía da vacío | `si(km > 100000, "alto", "normal")` |
| `vacio(x)` | verdadero si `x` está vacío | `vacio(dueno)` |
| `o_si_vacio(x, y)` | `x`, o `y` si `x` está vacío | `o_si_vacio(nombre, "sin nombre")` |
| `y(a, b, …)`, `o(a, b, …)`, `no(a)` | lógica | `y(activo, km > 10)` |
| `redondear(x, n)` | redondea a `n` decimales, mitades hacia afuera (`n` de 0 a 9; en dinero, de 0 a 2: 0 = pesos enteros) | `redondear(precio * 1.16, 0)` |
| `abs(x)` | valor absoluto (número o dinero) | `abs(km - 5000)` |
| `min(a, b, …)`, `max(a, b, …)` | menor o mayor de varios valores del mismo tipo (número, dinero o fecha); `minimo(a, b)` y `maximo(a, b)` valen igual | `max(precio, precio * 2)` |
| `hoy()` | el día de quien mira | `compra < hoy()` |
| `dias_entre(a, b)` | días de `a` a `b` (negativo si `b` es anterior) | `dias_entre(compra, hoy())` |
| `sumar_dias(f, n)` | fecha más `n` días | `sumar_dias(compra, 30)` |
| `sumar_meses(f, n)` | fecha más `n` meses; si el día no existe se usa el último del mes (31 ene + 1 mes = 28 feb) | `sumar_meses(compra, 6)` |
| `mes(f)`, `anio(f)` | número del mes (1 a 12) o del año | `mes(compra)` |
| `concatenar(a, b, …)` | junta textos; acepta números, fechas, dinero (`$1,500.50 MXN`) y verdadero/falso; `unir` es lo mismo | `concatenar(nombre, " (", km, " km)")` |
| `longitud(t)` | letras del texto; `largo` es lo mismo | `longitud(nombre)` |
| `minusculas(t)`, `mayusculas(t)` | cambia las letras | `mayusculas(nombre)` |
| `suma(c.campo, cond)` | suma el campo (número o dinero) de los registros que apuntan aquí; sin registros da 0 | `suma(servicios.costo)` |
| `cuenta(c, cond)` | cuántos registros apuntan aquí | `cuenta(viajes[origen])` |
| `promedio(c.campo, cond)` | promedio; sin valores, vacío | `promedio(servicios.km)` |
| `minimo(c.campo, cond)`, `maximo(c.campo, cond)` | menor o mayor (número, dinero o fecha); sin valores, vacío | `maximo(servicios.fecha)` |

La condición opcional de un resumen es una expresión booleana: `servicios.campo` es el registro que se recorre y un campo sin prefijo es del registro actual. Ejemplo: `suma(servicios.costo, servicios.tipo = "Aceite" y servicios.fecha > compra)`. No se anidan resúmenes dentro de la condición.

Un campo calculado puede leer otros calculados, de la misma colección o de otra. Los ciclos (`a` lee `b` y `b` lee `a`, también entre colecciones) se rechazan al definir, con la cadena completa, y `compilarDefiniciones` devuelve el orden en que se pueden calcular.

## Límites

Se revisan **al definir** (el error trae la posición y cómo dividir la fórmula); los de evaluación dan vacío con motivo.

| Límite | Por omisión | Techo duro | Dónde se revisa |
|---|---|---|---|
| caracteres de la fórmula | 500 | 5000 | al definir |
| niveles del árbol | 12 | 64 | al definir |
| nodos (números, nombres, operadores, funciones) | 64 | 1000 | al definir |
| resúmenes por fórmula | 3 | 20 | al definir |
| registros relacionados por resumen | 5000 | 50 000 | al calcular |
| pasos de cálculo por petición | 1 000 000 | 10 000 000 | al calcular |
| caracteres de un texto resultado | 2000 | 20 000 | al calcular |

Los valores se pasan como `limites` a `analizar`, `compilarDefiniciones` o `crearEvaluador`; un valor inválido vuelve al de omisión y uno mayor al techo se recorta al techo. Los límites los fija quien programa el servidor, nunca un dato de una persona.

Otros límites que conviene saber:

- Una cadena de campos calculados que se leen entre sí admite 16 eslabones (`MAX_ENCADENADOS`); un eslabón 17 se acepta al definir y da vacío al calcular.
- Un texto que no pasa por `concatenar`, `minusculas` o `mayusculas` (un campo leído tal cual) no se recorta al texto resultado: lo acota el máximo de 2000 caracteres de la escritura.
- El dinero por un número se redondea al centavo en cada operación (mitades hacia afuera del cero, con la misma función que usa Finanzas): `x * 0.5 + x * 0.5` con `x` impar da un centavo de más. Una fórmula sirve para ver, no para repartir dinero que luego se escriba.

La fuente de datos (`Fuente`) que se conecte al motor debe cumplir esto para no filtrar entre áreas ni cuentas:

1. `obtener(coleccion, id)` y `hijos(coleccion, relacion, idPadre)` resuelven `coleccion` por clave dentro del área del registro que se evalúa y filtran por `area_id`, `collection_id` y `not archived`; nunca por el id solo.
2. Corren en la misma transacción `withActor` de quien mira (la seguridad por filas decide qué se ve) y devuelven `undefined` si no se puede leer.
3. `hijos` pide a la base a lo más `registrosRelacionados + 1` filas y está indexada en memoria por relación: el presupuesto de pasos no cuenta las consultas.
4. `hoy` llega ya calculado en la zona de quien mira (en los trabajos, la de la persona destinataria), nunca la del servidor.

## Cómo usarlo

1. `compilarDefiniciones(esquemas)` con todas las colecciones del área (cada campo calculado como `{ tipo: "calculado", formula }`): devuelve `errores`, `compilados` (con el `tipo` del resultado y las `dependencias`) y `orden`. Para probar una fórmula suelta, `compilarFormula(formula, coleccion, esquemas)`.
2. `dependenciasDe(formula, coleccion, esquemas)`: campos y colecciones de los que depende, y si usa `hoy()`. Sirve para invalidar cachés y para la vista previa.
3. `crearEvaluador(compilacion, fuente, { hoy })` (o `{ ahora, zona }`) y `evaluar(coleccion, registro, campo)`: devuelve `{ valor, motivo? }`. `fuente` es lo único que lee fuera del registro: `obtener(coleccion, id)` y `hijos(coleccion, relacion, idPadre)`. El dinero sale como `{ centavos, moneda }`.

Un evaluador es por petición: comparte su presupuesto de pasos y lo ya leído entre todos sus cálculos.

## Mensajes de error típicos

Cada error trae `desde` y `hasta` (posición en la fórmula, desde 0), `mensaje`, `esperado` (si aplica) y `arreglo`. `formatearError(error, formula)` los junta en una línea. Con un error de sintaxis se informa el primero; los errores de campos, funciones y tipos salen todos a la vez.

| Fórmula | Mensaje | Arreglo |
|---|---|---|
| `kmm * 2` | La colección «coches» no tiene un campo «kmm». | ¿Quisiste decir «km»? Los campos son: … |
| `sumr(1, 2)` | No existe la función «sumr». | ¿Quisiste decir «suma»? Las funciones son: … |
| `si(km > 3, "a")` | si() recibe 3 argumentos y se le dieron 2. | Escríbela como si(condicion, si_cierta, si_falsa). |
| `compra + 30` | No se puede usar «+» con una fecha y un número. | Usa sumar_dias(fecha, n) o sumar_meses(fecha, n). |
| `precio + dolares` | Mezcla MXN con USD: no hay tipo de cambio dentro de las fórmulas. | Usa montos de la misma moneda. |
| `a < b < c` | No se pueden encadenar comparaciones. | Júntalas con y: a < b y b < c. |
| `cuenta(viajes)` | «viajes» tiene varias relaciones hacia «coches» (origen, destino). | Escribe viajes[origen]. |
| `dueno.jefe.nombre` | Solo se puede saltar una relación. | Crea un campo calculado en la colección intermedia. |
| `año` | El carácter «ñ» no se puede usar. | Los nombres no llevan acentos ni ñ (usa anio). |
| fórmula de 600 caracteres | La fórmula tiene 600 caracteres y el límite es 500. | Divídela en dos campos calculados. |
| `a = b` donde `a` lee `b` y `b` lee `a` | Las fórmulas se leen unas a otras sin fin: coches.a → coches.b → coches.a. | Haz que uno se calcule solo con campos que no sean calculados. |

Motivos de vacío al calcular: «el campo «km» está vacío», «división entre cero», «la relación «dueno» apunta a un registro que no existe o que no se puede leer», «no hay valores que promediar en «servicios.km»», «no se pueden mezclar MXN y USD», «la fórmula es demasiado costosa».
