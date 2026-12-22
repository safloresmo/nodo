/** Lo nuevo de Nodo en palabras de quien lo usa. A mano, siempre arriba lo más nuevo, también dentro del día: cada despliegue
 * con cambios visibles agrega su punto. No se borran puntos: lo visto se cuenta por cuántos hay. */
export type Novedad = { fecha: string; puntos: string[] };

export const NOVEDADES: Novedad[] = [
  {
    fecha: "2026-12-21",
    puntos: [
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
