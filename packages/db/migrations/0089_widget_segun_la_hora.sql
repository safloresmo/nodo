-- Widget «Según la hora»: una clase más de los widgets de Nodo, sin área propia como «dia» (lee todas las de la persona).
alter table widgets drop constraint widgets_clase_check;
alter table widgets add constraint widgets_clase_check check (clase in ('puedes', 'dia', 'toma', 'pagos', 'super', 'comida', 'auto', 'segun_hora'));
