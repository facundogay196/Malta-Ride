# Malta Ride

Aplicación web para compartir viajes en Malta. La interfaz se sirve desde GitHub Pages. Supabase administra cuentas, viajes, solicitudes, GPS y mensajes.

## Desarrollo aislado

Con Node.js 20 o posterior y Docker Compose v2 en la máquina local, ejecutá `node scripts/dev.mjs` desde la raíz y abrí [la aplicación local](http://127.0.0.1:5173). Para probar dos roles, usá ventanas con sesiones distintas. Registrá correos ficticios y contraseñas de prueba. El alta se confirma automáticamente. El inicio con Google y la entrega real de notificaciones quedan fuera del simulador.

El servidor crea PostgreSQL, Supabase Auth y PostgREST con claves aleatorias. Carga el esquema en orden y las localidades. No publica el puerto de PostgreSQL. **Los datos son temporales y se pierden al detener el proceso con Ctrl+C.** Los mapas, fuentes y bibliotecas de la interfaz usan servicios externos. La conexión con la base de producción solo se selecciona en la ruta publicada de GitHub Pages.

## Pruebas

- `node --test tests/*.test.mjs` comprueba la hora de Malta, los avisos y la separación de entornos.
- Con el servidor local activo, `node tests/local-api.mjs` usa cuatro cuentas sintéticas para probar perfiles, permisos, reservas, reseñas, chat en modo lectura y proximidad en un viaje entre La Valeta y Sliema.
- [La prueba de navegador](tests/malta-browser.cjs) usa Chrome con Playwright, GPS de La Valeta, zona Europe/Malta y respuestas de API simuladas.
- [La prueba de base de datos](tests/integration.py) crea dos contenedores temporales sin red. Valida los estados del viaje, las reglas de acceso, la última plaza, los tiempos internos de consulta, Cron y la restauración de una copia sintética cifrada. La clave vive solo durante la prueba. El resultado no certifica la recuperación del proyecto alojado.
- [El flujo de integración](.github/workflows/integration.yml) contiene los comandos y dependencias. Se ejecuta en cada push, pull request o lanzamiento manual. No usa credenciales de producción ni publica la aplicación.

## Publicación y control

Revisá la [lista de publicación](supabase/CHAT.md) antes de actualizar la web. La nueva interfaz requiere la migración de perfiles, reseñas y chat de solo lectura. El [filtro del chat](supabase/CHAT.md#filtro-del-chat) detalla los caracteres y palabras admitidos o rechazados.

[El control de salud](scripts/health.sql) es de solo lectura y devuelve contadores agregados. Se ejecuta como parte de las pruebas locales. En producción es una consulta puntual para el administrador. No guardes claves administrativas en la web. Si hay tareas fallidas, revisá el historial de Cron. Una posición de más de dos minutos o un viaje vencido pueden indicar un retraso del programador. Los contadores desde el último reinicio de estadísticas se interpretan comparando dos mediciones.

## Pendientes para la próxima sesión

- Retomar autenticación, aspectos legales y compromiso con el RGPD. Revisar el aviso de Supabase sobre protección frente a contraseñas filtradas, las sesiones y el procedimiento de suspensión.
- Recordar las notificaciones sin fecha fija. Están pendientes los avisos telefónicos de mensajes y los cambios de reserva, incluidas las ausencias. El botón de avisos y el envío al teléfono quedan desactivados en esta entrega.
- Verificar la recuperación de una copia de producción antes de trabajar con usuarios reales y definir los plazos de conservación. La restauración automática actual usa datos sintéticos.
