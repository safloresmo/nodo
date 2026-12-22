/** Lo nuevo de Nodo en palabras de quien lo usa. A mano, siempre arriba lo más nuevo, también dentro del día: cada despliegue
 * con cambios visibles agrega su punto. No se borran puntos: lo visto se cuenta por cuántos hay. */
export type Novedad = { fecha: string; puntos: string[] };

export const NOVEDADES: Novedad[] = [
  {
    fecha: "2026-12-22",
    puntos: [
      "En el Recetario, «Lo que cuesta»: cada ingrediente de una receta muestra su precio (con lo que tú pagas, por kilo, litro, docena o pieza, y de dónde salió y de cuándo; si ya anotas precios en el súper de Casa, se usan) y arriba el total y el costo por porción, que cambian con las porciones. Si falta algún precio dice «al menos» y cuántos faltan, nunca inventa uno, y con «No contarlo» dejas fuera lo que ya tienes. Tus precios son solo tuyos, aunque la receta sea pública, y «Ocultar datos sensibles» los tapa. En la lista, el filtro «Hasta $25 por porción» solo cuenta las recetas con todos sus precios. El Recetario ahora tiene su color terracota.",
      "En el Recetario, al cambiar las porciones lo que se cuenta entero sube a enteros (una cebolla, 5 dientes de ajo, 2 huevos) y las piezas se redondean hacia arriba, y se lee «1/2 cebolla» en vez de «1/2 × cebolla». Al editar tu receta, un aviso discreto te dice si los pasos usan sal, aceite, ajo u otro ingrediente que no está en la lista, o si falta el tipo de cocina, los tiempos o la foto; no te impide guardar.",
      "Los widgets que ya tenías se leen mejor: el dinero sale en pesos en listas y fichas, las fechas como «24 dic», las casillas con su nombre, el saldo previsto con la cifra de hoy y los eventos de varios días completos. Los de Salud ya funcionan y, en la pantalla de bloqueo del iPhone, se ocultan como el dinero. Un widget revocado ya no enseña datos guardados. No tienes que hacer nada: se actualizan solos.",
      "En Finanzas, la tarjeta de tu plan ya usa todo el ancho en la computadora, en Barras, Anillos y Plan y real: sin espacios en blanco y con los botones en su lugar.",
      "En Finanzas, «Entre amigos» lleva las cuentas de un viaje, una cena o un depa con gente que no usa Nodo: anotas cada gasto (quién pagó y cómo se divide: por igual, por partes o por consumo con la propina en proporción), ves quién le paga a quién con los menos pagos posibles y compartes un enlace donde cada amigo toca su nombre y ve lo suyo, sin crear cuenta. En tu gasto del mes cuenta solo tu parte; lo que te deben no es gasto ni ingreso, y liquidar no cambia tu patrimonio. Si un amigo avisa «ya le pagué», tú lo confirmas en Nodo y recién entonces baja lo que falta. El enlace deja de abrir 30 días después de quedar a mano y lo puedes apagar cuando quieras.",
      "En Yo, «Documentos» guarda tu licencia, INE, pasaporte, visa, seguro, tarjeta de circulación y lo que quieras añadir: cada uno con su dibujo, cuántos días faltan y una lista de lo que hace falta para renovar que tú escribes y se queda para la próxima vez. Te avisa a los días que elijas (un primer aviso, 7 días antes y el mismo día) con textos como «Tu licencia vence en 30 días», sin números ni nombres en la pantalla bloqueada, y si quieres también sale en el resumen de Inicio. «Ya la renové» pide la fecha nueva y guarda la anterior en el historial. Solo se guardan los últimos 4 dígitos, nunca el número completo ni fotos, y solo tú los ves, tampoco quien comparte tus espacios. Si llevas el seguro de tu auto en Auto, aquí se ve desde Auto sin repetirlo. Con «ocultar datos» se tapan los nombres y los dígitos, y entran en la exportación de tus datos.",
      "En Finanzas, «Tandas» (una pestaña más) lleva la cuenta de tus tandas: si participas, ves cuál es tu turno, lo que has puesto y lo que te falta después de cobrar; si la organizas, tocas a cada quien cuando te da su parte, copias el mensaje para quien se atrasó, entregas el turno y cambias el orden. Lo que pones y cobras se anota entre tus cuentas y la tanda, así que no cuenta como gasto ni como ingreso ni cambia tu patrimonio, y tu turno sale en «Lo que viene» como entrada esperada. Todo se puede marcar sin anotar dinero y deshacer. Nodo solo lleva la cuenta: no guarda el dinero ni le escribe a nadie.",
      "En Yo, arriba de los avisos, está el recuadro para que tus pagos con el teléfono se anoten solos: en iPhone, «Agregar atajo» para Apple Pay (con iOS 27 ya trae la automatización: pegas tu llave y tu área y la enciendes, y un video de 45 segundos te enseña cómo); en Android, «Conectar Google Pay». Sale solo en el teléfono. Integraciones también subió arriba de los avisos.",
      "En Salud, «Medicinas» (desde Hoy y desde la agenda) lleva la cuenta de lo que tomas: marcas cada toma de hoy (o «La omití», sin juicio), baja lo que te queda y calcula para cuántos días alcanza cada caja según tus horarios y días, con «Ya la surtí» y «Añadir al súper». Cada medicina se dibuja o lleva la foto de su caja. Las tomas del día y lo que toca surtir salen en el resumen de la mañana y en Hoy, sin nombres en la pantalla bloqueada; Nodo no avisa a la hora exacta. Con «ocultar datos» se tapan nombres y fotos, y «Resumen para tu cita» puede incluirlas. Nodo lleva la cuenta de lo que anotas: no receta ni cambia dosis.",
      "Auto ya tiene sus pantallas: una tarjeta por auto (con su dibujo o tu foto), lo que sigue y lo que cuesta el mes, y una ficha con lo que cuesta cada kilómetro, cuánto rinde, las últimas cargas, servicios, seguro, verificación y tenencia con las fechas que tú anotas, y gastos. «Anotar una carga» cambia según el motor, muestra al escribir cuánto rindió o cuánto alcanza (lo estimado lo dice) y, si quieres, anota el gasto en Finanzas; la carga en casa no, porque ya viene en tu recibo de luz. En «Aspecto y placa» eliges el dibujo (sedán, SUV, hatchback, pickup, moto o van) y su color, o subes una foto propia y la encuadras, y armas tu placa con vista previa; con «ocultar datos» la placa se tapa y la foto se desenfoca.",
      "«Planea tu día» y «Cierra tu día» (un renglón discreto en el Inicio: por la mañana para planear, desde las 18:00 para cerrar) te dejan elegir hasta 5 cosas de lo que tus áreas dicen hoy o escribir la tuya, ver tu turno y tus citas con hora como parte del día, y marcar lo hecho con la acción de cada área (un pago o algo de dinero se abre en su pantalla, no se registra desde aquí). Al cerrar ves cuánto de tu plan hiciste y qué más anotaste hoy, mandas lo que quedó a mañana, a otro día o lo quitas del plan sin tocar su fecha en su área, y puedes dejar una línea de hoy. Es solo para ti, sin avisos nuevos, se puede ocultar del Inicio y entra en la exportación de tus datos.",
      "En Salud, «Tu meta de comida» (desde Alimentación y desde tus metas) te propone cada semana, con lo que anotas, un cambio a tu meta de calorías: compara cómo cambia tu peso con el ritmo que elegiste (de bajar 0.7 kg por semana a subir 0.5, o mantener) y propone de 50 en 50 kcal al día, sin pasar del cambio máximo por semana ni de tu mínimo. El cambio se reparte en carbohidratos; proteína y grasas se quedan igual. Necesita al menos 10 de los últimos 14 días con la comida completa y pesajes de 10 días o más. Nada cambia hasta que tú aceptas, la dejas igual o pones otra, y se puede deshacer. Si ya bajas más de 1 % de tu peso por semana, no propone bajar más. Es una cuenta con lo que anotas, no una indicación médica, y con los datos ocultos el peso sale tapado. Las áreas anteriores se ponen al día desde la misma página.",
      "En Finanzas, «Qué tarjeta usar hoy» (en las pestañas y desde tus tarjetas) te dice, para una compra de hoy, cuál tarjeta de crédito te da más días para pagar sin pasarse del 80 % de su límite ni pisar un pago vencido, con el porqué y cuándo saldría el dinero. Si debes en tarjetas la mitad de lo que te entra al mes o más, o la compra no cabe en lo que tienes libre, te recomienda débito o esperar al próximo ingreso, y si tampoco alcanza el débito te dice que hoy no alcanza. Una tarjeta sin corte, pago o límite sale como «Faltan datos». Solo pesos; pagar después no sale más barato, solo da tiempo. «Anotar el gasto» abre la hoja con la cuenta y el monto puestos y no guarda nada sola.",
      "En Deseados, bajo el precio de cada deseo sale cuántas horas de tu trabajo cuesta («20 horas de tu trabajo»; menos de una hora, en minutos). Tocarlo abre la hoja con los turnos, lo que te deja cada hora, de qué recibos sale y cuánto te falta apartar. La hora sale de los recibos de nómina de tus últimos 3 meses completos entre las horas de esos periodos (tus turnos, tu horario o tu jornada), con lo que tú puedes ver en Trabajo: en una lista compartida cada quien ve las horas con su trabajo y nadie ve el sueldo de otra persona. «Ver mis deseos en horas» se apaga en la hoja, solo en este dispositivo, y «Ocultar datos sensibles» tapa las horas y el valor de la hora.",
      "Impuestos ahora vive dentro de Finanzas: es una pestaña más de Finanzas, su saldo estimado sale en la tarjeta de Finanzas del Inicio y ya no aparece como área aparte. Tus datos no se movieron. Si solo te compartieron Impuestos, lo sigues viendo como área.",
      "En una Casa compartida, si otra persona agrega algo al súper te llega un aviso a los 5 minutos, con todo junto («Se agregaron 3 cosas al súper»). No avisa de lo que ya se compró ni antes de tu hora de avisos, y se apaga en los ajustes de avisos.",
      "En Casa, cada quehacer puede tener su cuarto (Cocina, Baño, Recámara, Sala, Comedor, Lavandería, Patio, Toda la casa u Otro). Con dos o más cuartos, «Hacer ahora» tiene «Por urgencia» y «Por cuarto»: este agrupa por cuarto, primero el que más urge, y se acuerda de tu elección. «Elegir quehaceres» ya trae el cuarto puesto. Las casas anteriores lo ganan con «Poner al día los tableros»; mientras no, todo sigue igual.",
      "En Casa, el «Menú de la semana» en teléfono muestra solo hoy, mañana y los días con algo planeado; «Ver los 7 días» abre el resto. En pantalla grande no cambia.",
      "En Salud, «Resumen para tu cita» (junto a la agenda) junta en una hoja lo que anotaste en los últimos 30, 90 o 180 días: primer y último peso con su cambio y la gráfica, cuántos entrenamientos y en cuántas semanas, hábitos cumplidos de los posibles desde que existe cada uno, promedio, mínimo y máximo de sueño, pulso y demás medidas, y tus citas pasadas y la próxima. Cada parte dice cuántos registros la respaldan. Solo muestra lo que anotaste, sin valoraciones, y se imprime o se guarda en PDF sin menús; con los datos ocultos, el peso sale tapado.",
      "En Casa, el bloque del súper tiene «Lo de siempre»: lo que la casa compra seguido y ya toca volver a comprar (por ejemplo «Leche · cada 7 días, hace 8»), con «Agregar» para ponerlo en la lista con la última cantidad y lugar, y «Agregar todo». Sale de lo comprado en los últimos 6 meses, también de lo que ya quitaste de la lista; no sugiere lo que ya está pendiente. Se puede deshacer desde el aviso.",
      "En Finanzas, «Cierre de mes» tiene la vista «Año» (junto a «Mes»): lo gastado, lo recibido y lo que quedó del año, con barras por mes, en qué se fue por categoría, el mes de más gasto y el promedio de gasto al mes. El año en curso va del 1 de enero a hoy y se compara con el anterior hasta el mismo día, solo si hubo movimientos. Tocar un mes abre su cierre. Es solo para leer.",
      "En Finanzas, «Cierre de mes» (en las pestañas, y «Ver el mes» junto a lo gastado este mes) cuenta cómo fue un mes: cuánto gastaste y recibiste, cómo va contra el mes anterior (el mes en curso, contra el pasado hasta el mismo día), en qué se fue por categoría, tus 5 gastos más grandes, lo que apartaste o bajaste de deudas, tu patrimonio contra el cierre anterior y lo que quedó sin categoría. Es solo para leer; tocar una categoría abre sus movimientos de ese mes. Cada moneda va aparte.",
      "En Finanzas, tocar una categoría en «Gasto por categoría» abre sus movimientos de este mes. Los tableros compartidos por enlace no llevan esos enlaces.",
      "En Finanzas, «Movimientos» te deja buscar entre todo lo que anotaste: escribe una palabra (sin importar acentos ni mayúsculas), elige el periodo y, en «Filtros», la cuenta, la categoría, la clase o un rango de monto. Arriba dice cuántos son y cuánto gastaste y recibiste, cada moneda aparte; traspasos y pagos de tarjeta no cuentan como gasto. Tocas uno para abrirlo y «Descargar CSV» baja lo filtrado para tu hoja de cálculo.",
      "En Salud, «Repetir» en un entrenamiento (y «Repetir el último de…» al abrir la hoja vacía, para tus 3 más recientes) la llena con la actividad, el tipo y los ejercicios con sus series de la vez anterior, con la fecha de hoy. Las series sugeridas llevan borde punteado: las marcas al hacerlas y solo se guardan las marcadas; no se guarda nada hasta «Guardar». No copia notas, minutos, esfuerzo ni calorías.",
      "En Salud, tocar un ejercicio («Tus ejercicios» en Entrenos, o «Ver cómo vas con…» al registrar) abre su progreso: una gráfica con tu mejor peso por sesión y el 1RM estimado, el récord con su fecha y tus últimas 5 sesiones. Con una sola sesión te dice los datos; sin peso, cuenta repeticiones o segundos.",
      "En Salud, al registrar una comida, «Recientes» te deja llenarla con una de tus últimas 6 comidas distintas de los últimos 30 días (calorías y macros). Revisas y guardas como siempre.",
      "En Casa, el «Menú de la semana» se ve como una rejilla de siete días en pantallas anchas, y las fechas de Proyectos salen como «sáb 26 dic» en vez de 2026-12-26.",
      "En Trabajo, un empleo con sueldo fijo tiene una tarjeta «Aguinaldo y vacaciones»: un estimado bruto, antes de impuestos, de tu aguinaldo (al 31 de diciembre y lo acumulado a hoy), la prima vacacional y los días de vacaciones que te quedan con la fecha en que tu patrón debe dártelos. «Cómo se calcula» muestra la cuenta con los artículos de la ley. Si te dan más de 15 días de aguinaldo o más de 25 % de prima, lo pones en el empleo.",
      "En «Tu semana», cada cantidad se ve en grande a la derecha de su nombre y la comparación con la semana anterior va debajo, en texto aparte. Las tarjetas ya no llevan la raya de color, quedan más compactas y, en pantallas anchas, no se estiran cuando hay pocas áreas.",
      "En Finanzas, desde un gasto o un ingreso suelto, «Anotar otra vez» abre la hoja de anotar ya llena con el monto, en qué fue, la cuenta y la categoría, con la fecha de hoy. Revisas y registras como siempre; no se guarda nada hasta que lo confirmas. No copia la foto, la nota ni nada de traspasos, pagos, compras a meses, nómina o cargos fijos. Junto a «Dividir», los botones quedan en un mismo grupo.",
      "En Casa, cada quehacer con periodo de «Hacer ahora» lleva una barra que se llena con los días desde la última vez entre cada cuánto toca, y una frase que lo dice («Hace 9 días; toca cada 7»); van del que más urge al que menos. Si nunca se ha hecho, dice cuándo toca. Los turnos y lo que toca hoy no cambian.",
      "En Proyectos, una tarea puede repetirse cada semana, cada dos semanas, cada mes o cada año: al marcarla hecha se crea sola la siguiente, con los mismos datos y la fecha que toca, y el aviso te dice cuándo es y te deja deshacer. Si no ves «Se repite» en tu área, abre el menú «···» del área y toca «Poner al día los tableros».",
      "En Proyectos, «Revisión de la semana» te lleva en un repaso corto: lo atrasado (hacerlo, cambiarle la fecha o quitársela), los proyectos activos que se quedaron sin siguiente paso y lo que vence en los próximos 7 días. No guarda nada de la revisión.",
    ],
  },
  {
    fecha: "2026-12-21",
    puntos: [
      "En Casa hay un «Menú de la semana»: siete días desde hoy, cada uno con lo que se cocina, con una receta del Recetario o algo libre como «Sobras». Desde la ficha de una receta, «Poner en el menú» la manda al día que elijas, y «Agregar al súper lo que falta» junta los ingredientes de toda la semana para que marques lo que de verdad te hace falta. Si tu Casa ya existía, quien la administra la activa en «Menú de la semana» con «Activar menú»; no se borra nada.",
      "En Finanzas, desde un movimiento puedes «Dividir» un gasto en varias categorías: un ticket del súper de $500 en $380 de súper y $120 de farmacia. La hoja te dice cuánto falta repartir y solo guarda cuando cuadra al centavo. El saldo y el gasto del mes no cambian, y se puede deshacer.",
      "En Inicio, «Tu semana» junta los últimos 7 días de tus áreas en una página: lo gastado y lo ingresado, entrenos, horas trabajadas, quehaceres, tareas terminadas y más, junto a la semana anterior. Solo sale lo que tiene algo anotado.",
      "En Finanzas, «Lo que vence» ahora dice si te alcanza los próximos 30 días: qué día queda más bajo tu dinero de diario, o cuánto te faltaría, con los ingresos, cargos fijos y pagos que ya anotaste. No cuenta tu ahorro, el súper ni otros gastos sin fecha.",
      "En Recetario, el filtro «Con lo que tengo» ordena las recetas con lo que hay en la despensa de tu Casa: primero las que usan algo que caduca en 7 días o menos, luego las que ya casi tienes completas, y cada tarjeta dice «Tienes 5 de 8». Revisa las primeras 120 recetas y lo dice si había más; compara nombres, así que puede fallar. Lo caducado ya no cuenta como «Tienes en la despensa», tampoco en «Agregar al súper».",
      "En Finanzas, una meta con fecha límite dice cuánto apartar al mes para llegar: lo que falta entre los meses que quedan, contando este. Es solo una cuenta; no aparta dinero ni cambia lo que puedes gastar.",
      "En Finanzas, un cargo fijo puede llevar «Termina el»: una suscripción por seis meses o un préstamo sin tabla. El cobro de ese día cuenta; después ya no sale en «Lo que vence», ni en tus avisos, ni en las proyecciones ni en «Puedes gastar», y el cargo se queda guardado con su historial. Si quitas la fecha, vuelve a contar. Tu cuenta de cargos fijos dice cuántos terminan antes de un año. Si no ves el campo en tu área, abre el menú «···» del área y toca «Poner al día los tableros».",
      "En Casa, la lista del súper tiene «Por pasillo»: agrupa lo pendiente en frutas y verduras, carnes, lácteos, panadería, abarrotes y demás, según el nombre. Lo que no se reconoce va a «Otros». Se queda como lo dejaste.",
      "En Deseados puedes poner «Avísame si baja a…» en cada deseo: cuando el precio que anotes llegue a ese monto o menos, el deseo dice «Llegó a tu precio» y sale en tu resumen de la mañana. Nodo no revisa tiendas: el precio lo anotas tú.",
      "En Salud, al registrar un entrenamiento, después de cada serie sale un descanso con cuenta regresiva de 60, 90, 120 o 180 segundos; puedes sumar 30 segundos, omitirlo o elegir «Sin descanso». No te estorba para anotar la siguiente serie.",
      "En Finanzas puedes guardar la foto del ticket de un movimiento: al anotar un gasto, con «Agregar foto del ticket», o después, desde el movimiento, donde también la ves en grande, la cambias o la quitas.",
      "En Finanzas, bajo tus cargos que se repiten y en «Lo que vence», ahora dice cuánto te cuestan tus cargos fijos al mes y al año, cada moneda aparte. No cuenta los pausados ni los cancelados.",
      "En la computadora, «Buscar o hacer algo» (Ctrl+K) ofrece «Anotar gasto o ingreso» aunque no escribas nada: abre la hoja vacía, igual que el botón «+» del teléfono.",
      "En Recetario, al cocinar, un paso que dice «20 minutos» te ofrece «Iniciar 20 min»: un reloj grande que sigue corriendo al cambiar de paso, se puede pausar y avisa con sonido al terminar. Puedes tener varios a la vez.",
      "En Salud, un hábito puede ser de «1 a 6 veces por semana» en lugar de todos los días: la racha se cuenta en semanas y solo te avisa cuando ya hay que hacerlo hoy.",
      "En Recetario, al crear una receta puedes pegar el enlace de una que viste en internet: se llenan el nombre, los ingredientes y los pasos, y tú revisas y guardas. La foto no se copia.",
      "En Finanzas puedes anotar un gasto o un ingreso escribiendo una frase, como «súper 350 nu»: se llena la hoja y tú confirmas. Si ya usaste una categoría con ese comercio, la propone; y al corregir la categoría de un movimiento, te ofrece cambiar también los otros del mismo comercio.",
      "Quien no tiene invitación puede pedir una cuenta en «Solicitar acceso», desde la pantalla de entrar.",
      "En Trabajo, la tarjeta de hoy junta tu turno, tu próximo día y cuándo te pagan. Ya no dice «no te toca» un día que sí trabajas.",
      "Finanzas abre con tu patrimonio neto; después vienen tu plan, cuánto gastar y lo demás.",
      "La tarjeta de arriba de Finanzas ahora dice cuánto te conviene gastar según tu plan, cuánto te falta ahorrar y qué pagos vienen. Antes apartaba lo de tus tarjetas; ahora, además, no te invita a gastar lo que hace falta para pagarlas.",
      "Nodo abre al instante con lo último que viste y se pone al día solo. Si la red está lenta, te dice de cuándo son los datos.",
      "Nodo tiene logotipo nuevo: la «n» ahora llega hasta su punto. Al entrar a tu cuenta, o si algo tarda en cargar, se arma pasando por barras, línea y dona.",
      "Las tarjetas de una lista, como «Lo que quiero», llenan el ancho, muestran el nombre completo y ya no repiten «Sin registrar».",
      "Las gráficas se trazan cuando llegas a ellas y se mueven cuando cambia un dato.",
      "En Inversiones, tus cuentas se ven como tarjetas, una por banco, con lo que tienes y lo que debes ahí. Toca una para ver en grande qué hay en cada cuenta.",
      "Proyecciones dibuja tu dinero día por día: sube cuando te pagan y baja el día de cada tarjeta, préstamo o suscripción, además de tu gasto de siempre. Toca un punto para ver qué entra o sale, y elige de 1 a 6 meses o las fechas que quieras.",
      "Proyecciones ya no hace parecer tuyo lo que debes: la cifra grande es lo que te queda libre, y cada gráfica explica qué suma y qué resta.",
      "En Inicio, la tarjeta de Finanzas muestra primero lo que te queda libre después de tus deudas, y abajo cuánto tienes y cuánto debes.",
      "Las tarjetas de Inicio dicen más y ya no dejan huecos: tus cuentas y lo que viene en Finanzas, cuándo te pagan en Trabajo, las etapas en Proyectos y el desglose en Impuestos.",
      "Tu plan de dinero en Finanzas se puede ver en barras, en anillos o comparando el plan con lo real. También dice cuánto puedes gastar al día y cómo te fue en los meses anteriores.",
      "El Recetario se ordena en tres pestañas: Recetas para ver, Crear y Mías. Crear va por pasos, guarda tu borrador y también puedes pegar una receta completa.",
      "En cada receta, «Agregar al súper» manda a tu lista lo que te falta, y «Cocinar» muestra un paso a la vez en grande.",
      "En Inicio, la tarjeta de cada área dice cómo va y qué sigue. La de Recetario muestra las fotos de las últimas recetas.",
      "El aviso de privacidad cambió: quien administra Nodo ahora ve qué cuentas hay y cuánto se usan, nunca lo que guardas.",
      "En el Recetario, cada receta puede decir de dónde salió, con su enlace. Las cantidades se leen mejor y la lista muestra las recetas más arriba.",
      "En Ingresos eliges el periodo de «De dónde viene»: 7, 30, 60 o 90 días.",
      "En Deudas puedes elegir en qué orden pagar, la más chica o la de mayor interés primero, y ver cuándo terminas y cuánto te ahorras.",
      "Dos planes más para tu dinero en Finanzas: base cero y sobres, con los topes de tus categorías en una sola ventana.",
      "«Qué hay de nuevo» ya muestra lo de la versión nueva antes de actualizar, con lo más reciente arriba. También puedes abrirlo desde Yo.",
      "Integraciones es más simple: «Crear llave» y «Mis llaves» están arriba, y cada asistente o app tiene su propia página.",
      "Si quieres, elige un plan para tu dinero en Finanzas: 50/30/20, 70/20/10, 80/20, a tu medida o págate primero. Puedes cambiarlo o dejarlo cuando quieras.",
      "Finanzas te dice cuánto puedes gastar hasta tu próximo ingreso, sin contar tu ahorro.",
      "Finanzas detecta los cobros que se repiten cada mes y avisa cuando uno sube de precio.",
      "Casa se arma en un minuto: eliges los quehaceres y lo básico de la despensa de una lista.",
      "Casa lleva los pagos: anotas lo que costó, lo compara con el recibo anterior y programa el siguiente.",
      "Casa recuerda el mantenimiento y cuándo vence la garantía de tus aparatos.",
      "La lista del súper pone sola la foto de muchos productos y suma cuánto vas a gastar. Lo comprado entra a la despensa si ya lo tienes ahí.",
      "Si tu Casa ya existía, toca ⋯ y «Poner al día los tableros» para activar precios, fotos y pagos.",
      "Impuestos también se abre desde Finanzas.",
      "En Yo puedes cambiar tu nombre y tu zona horaria.",
    ],
  },
  {
    fecha: "2026-12-20",
    puntos: [
      "En el teléfono puedes deslizar desde el borde izquierdo para volver, deslizar de lado para pasar de un tablero a otro y bajar una ficha para cerrarla.",
      "Trabajo cuenta solos los días de tu horario; solo avisas si faltaste, llegaste tarde o hiciste extra.",
      "Trabajo calcula el sueldo fijo por periodo con su bono por día trabajado, además de las tarifas por hora.",
      "Nuevo: el Recetario, un área pública que puedes agregar para subir tus recetas, ver las de todos, guardar tus favoritas, ajustar las porciones y mandar ingredientes a tu lista del súper. Actívalo con «Activar Recetario», en Inicio o en la lista de Áreas.",
      "Integraciones, ordenada en Asistentes, Programación y Aplicaciones: donde se puede, un botón abre el formulario del asistente con Nodo ya puesto; en los demás, su pantalla de conectores y los pasos.",
      "Las casas nuevas se ubican solas en el mapa, con su parada más cercana y la distancia a pie.",
      "Las fotos guardadas como enlace ahora se ven como imágenes en listas, fichas y Deseados.",
      "Los enlaces muestran una vista previa con imagen, título y sitio.",
      "Deudas muestra el próximo pago de cada tarjeta y ya coincide con Proyecciones.",
      "Las compras a meses sin intereses ya no se cuentan con interés.",
      "El dinero de familia y regalos se muestra aparte del ingreso del mes.",
      "Los ingresos se agrupan por su origen en vez de «Sin categoría».",
      "Nodo te avisa cuando un movimiento parece repetido.",
      "En Salud, un día con 7,000 pasos o más cuenta como activo y el peso se muestra con un decimal.",
      "Los hábitos sin marcas muestran un botón para marcar hoy.",
      "La marca «Nueva» se quita en cuanto abres el registro.",
      "En el teléfono, el buscador queda solo en la pestaña de abajo.",
    ],
  },
];

/** Cuántos puntos hay en total: es lo que se guarda como «visto», así lo añadido más tarde el mismo día también se anuncia. */
export const totalDePuntos = (lista: Novedad[]): number => lista.reduce((a, n) => a + n.puntos.length, 0);

/** Lo guardado como visto. Antes se guardaba la fecha de la última entrada: ese día pudo crecer después, así que se cuenta como visto solo lo anterior. */
export function leerVistas(lista: Novedad[], guardado: string | null): number | null {
  if (guardado === null) return null;
  if (/^\d+$/.test(guardado)) return Number(guardado);
  return totalDePuntos(lista.filter((n) => n.fecha < guardado));
}

/** ¿Hay algún punto que la persona aún no vio? Sin registro previo, se avisa lo más reciente. */
export const hayNovedadSinVer = (lista: Novedad[], vistas: number | null): boolean => lista.length > 0 && (vistas === null || totalDePuntos(lista) > vistas);

/** Los puntos sin ver, los más nuevos primero y agrupados por día; si no hay (o es la primera vez), los `max` días más recientes. */
export function novedadesParaMostrar(lista: Novedad[], vistas: number | null, max = 3): Novedad[] {
  if (vistas === null || !hayNovedadSinVer(lista, vistas)) return lista.slice(0, max);
  let faltan = totalDePuntos(lista) - vistas;
  return lista.flatMap((n) => {
    const puntos = n.puntos.slice(0, Math.max(0, faltan));
    faltan -= puntos.length;
    return puntos.length ? [{ ...n, puntos }] : [];
  });
}
