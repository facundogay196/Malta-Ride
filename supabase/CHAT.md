# Publicación de chat, calificaciones y privacidad

## Actualización desde la versión GPS 04

Esta entrega unifica los borradores 05 y 07. El prototipo 06 de notificaciones queda pendiente. La aplicación necesita el nuevo esquema para consultar la cuenta y los viajes.

1. Prepará el commit de la web sin pulsar **Push origin**. Incluí los módulos nuevos, la migración y el flujo de pruebas. Revisá si querés publicar archivos personales de planificación. Confirmá que disponés de un respaldo recuperable.
2. En [SQL Editor de Malta Ride](https://supabase.com/dashboard/project/lzmmoyunjvetdjrwijtv/sql/new), verificá que estás en el proyecto correcto.
3. Abrí el [archivo de actualización](migrations/20261229141723_chat_and_account_privacy.sql). Copiá el archivo completo en una consulta nueva. Ejecutalo una sola vez. No vuelvas a ejecutar los archivos anteriores ni ejecutes 06.
4. Debe aparecer una fila con seis valores verdaderos. Si el editor no muestra esa fila, ejecutá únicamente el último SELECT del archivo, debajo de «Verificación de la instalación». Si aparece un error o algún valor es falso, detené la publicación y conservá el mensaje sin incluir claves. No repitas todo el archivo.
5. Con los seis controles correctos, publicá el commit. GitHub Pages actualiza la web y GitHub Actions ejecuta las pruebas. El push no modifica Supabase. Si ya publicaste la web, realizá los pasos de la base y recargá la página.
6. Probá dos cuentas en sesiones separadas. Solicitá una plaza, enviá texto y probá un número. Confirmá que la otra cuenta ve su conversación y que el chat se cierra al cancelar o terminar el viaje. Una tercera cuenta sin reserva puede ver la distribución de estrellas del conductor, sin información sobre los autores.

## Alcance

- La migración usa una transacción. Si una sentencia falla antes del COMMIT, los cambios de esa transacción se revierten. El control final consulta permisos y funciones sin devolver información de usuarios.
- Las calificaciones de cada reserva completada son visibles para ese pasajero y su conductor. Los detalles de un viaje publican el promedio, el total y los recuentos de una a cinco estrellas de todos los viajes completados de ese conductor. Se excluyen identificadores, comentarios y nombres de quienes calificaron.
- La suspensión en la aplicación corresponde a `public.profiles.status = 'suspended'`. La base bloquea las operaciones de la aplicación aun con un token anterior. Al entrar, volver a la pestaña, reconectar o pasar el próximo control de 15 segundos con la página visible, la web comprueba la cuenta y solicita cerrar las sesiones si está bloqueada. Un fallo de conexión al verificar se informa por separado. Revisar la administración de identidades en la siguiente etapa de autenticación.
- La bandeja se actualiza cada 12 segundos y la conversación abierta cada 3,5 segundos mientras la página está visible y conectada. Al cerrarse la reserva se corta el acceso en la base. La interfaz retira los mensajes en la siguiente actualización. Queda por definir su plazo de borrado.

## Pendiente, sin fecha fija

Recordar al retomar el proyecto que faltan los avisos al teléfono, las notificaciones de cambios de reserva y la verificación en teléfonos reales. La única función activa de avisos de chat en esta etapa es el contador interno de mensajes sin leer.

<details>
<summary>Referencia para una futura entrega de notificaciones. Omitir estos pasos ahora.</summary>

Revisar el prototipo 06 y sus permisos antes de instalarlo en un entorno de prueba. El prototipo depende de la migración de chat y privacidad.

1. Generá una sola pareja VAPID para este entorno. Ejecutá en Terminal `npx --yes web-push@3.6.7 generate-vapid-keys`. Para generar un secreto distinto para el webhook ejecutá `openssl rand -hex 32`. Guardá los resultados en tu gestor de secretos. No los pegues en el código, el chat ni GitHub.
2. En **Supabase → Edge Functions → Secrets**, guardá estas cuatro variables por separado.

| Nombre | Valor |
|---|---|
| VAPID_PUBLIC_KEY | Public Key del primer comando |
| VAPID_PRIVATE_KEY | Private Key del primer comando |
| VAPID_SUBJECT | Un correo de contacto real con el formato `mailto:tu-correo@tu-dominio` |
| CHAT_HOOK_SECRET | Los 64 caracteres del segundo comando |

3. En **Edge Functions**, creá una función llamada `chat-push` y pegá [el archivo index.ts](functions/chat-push/index.ts). Desactivá la verificación JWT del gateway **solo en esta función**. El GET entrega exclusivamente la clave pública. El POST requiere el encabezado secreto y un trabajo de envío válido. El entorno de Supabase aporta `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`. Esta última jamás va en el navegador.
4. También podés desplegar la misma función desde la raíz del proyecto con la CLI ya autenticada. Reemplazá `TU_REFERENCIA` por la referencia del proyecto de destino.

```sh
supabase functions deploy chat-push --project-ref TU_REFERENCIA --no-verify-jwt
```

5. Abrí la URL HTTPS de la función en el navegador. Debe devolver únicamente un objeto con `publicKey`. Un 503 indica configuración incompleta. Un 401 puede indicar que el gateway todavía exige JWT.
6. En **Database → Webhooks**, habilitá la integración si hace falta y creá un webhook HTTP. Elegí **public.chat_push_jobs** y solo **INSERT**. Usá el método POST y la URL `https://TU_REFERENCIA.supabase.co/functions/v1/chat-push`. Usá el cuerpo de evento predeterminado, encabezado `Content-Type` con valor `application/json` y encabezado `x-chat-secret` con el mismo valor de `CHAT_HOOK_SECRET`. Elegí 10 000 ms como timeout si se ofrece esa opción. Nunca conectes el webhook a la tabla de mensajes. Los eventos de trabajos solo incluyen identificadores y fecha.
7. Habilitá la opción `phoneAlerts` en la inicialización de `createChat` solamente después de comprobar el entorno de prueba.

## 3. Prueba en dos dispositivos

- Usá cuentas de prueba diferentes. El conductor publica, el pasajero abre **Ride details** y solicita una plaza. Desde ese momento pueden hablar por **Messages** o **Chat** en Mis viajes, incluso con la solicitud pendiente.
- En el teléfono receptor, iniciá sesión y elegí **Messages → Enable phone alerts**. Aceptá el permiso del sistema. En iPhone o iPad con iOS/iPadOS 16.4 o posterior, primero agregá el sitio a la pantalla de inicio y abrilo desde ese ícono.
- Con la conversación del receptor cerrada, mandá texto desde el otro dispositivo. Revisá el aviso genérico, abrilo y comprobá que la insignia se borra al ver el mensaje. Probá **Mark last received message as unread**.
- Probá un segundo pasajero del mismo viaje. Cada uno debe ver solamente su conversación con el conductor. Probá caracteres numéricos y un enlace, ambos deben rechazarse. Verificá que el chat se cierre al rechazar, cancelar o finalizar.
- Para dejar de recibir avisos en ese navegador elegí **Turn off phone alerts**. Al cerrar sesión desde la interfaz también se intenta darlo de baja.
- Si no llega el aviso, revisá el permiso del teléfono, el registro de la función y el historial de entregas del webhook. Los envíos son de mejor esfuerzo. Se omiten mensajes ya leídos o chats cerrados, se descartan suscripciones que devuelven 404 o 410 y cada trabajo se reclama una sola vez. Los mensajes permanecen en la bandeja mientras el chat esté activo aunque falle la entrega.

## Límites del diseño

- El servidor determina ambos participantes a partir de la reserva. Bloquea cuentas suspendidas, lecturas ajenas, escrituras directas a la tabla y más de 30 envíos por remitente por minuto. Solo el destinatario cambia la marca de lectura. El chat se cierra al vencer una solicitud sin aceptar, al rechazarse, cancelarse o terminar el viaje. Cerrar el acceso no borra el historial almacenado. Falta fijar y aplicar el plazo de conservación con el asesor de privacidad.
- Texto libre de hasta 2000 caracteres, con letras latinas y puntuación limitada. Se rechazan todos los dígitos, incluso sueltos, los enlaces comunes y palabras numéricas habituales en varios idiomas. También se restringen horas y direcciones numéricas. No hay garantía absoluta frente a códigos deliberados en lenguaje libre. No hay adjuntos ni grupos.
- La alerta no incluye el nombre, ubicación ni cuerpo del mensaje. La comunicación con el servidor usa HTTPS. El chat se almacena como texto en PostgreSQL y no tiene cifrado de extremo a extremo. Revisá la conservación de mensajes y suscripciones antes de usar datos reales.

## Pruebas y documentación

`node --test tests/*.test.mjs` prueba las fechas. `tests/postgis.sh` alimenta una instancia desechable de PostgreSQL con PostGIS mediante psql con ON_ERROR_STOP. Nunca ejecutar ese archivo en producción. Para probar la función con claves ficticias y sin contactar al proveedor ejecutá `deno run --no-lock --allow-read=supabase/functions/chat-push --allow-env tests/deno/push.mjs`.

Referencias de [Webhooks en Supabase](https://supabase.com/docs/guides/database/webhooks), [autenticación de Edge Functions](https://supabase.com/docs/guides/functions/auth), [Web Push en iOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) y [web-push](https://github.com/web-push-libs/web-push).

</details>
