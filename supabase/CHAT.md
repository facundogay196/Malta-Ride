# Publicación de chat, calificaciones y privacidad

## Actualización de perfiles, reseñas y chat

1. Confirmá que la base ya tiene [chat y privacidad](migrations/20261229141723_chat_and_account_privacy.sql) y disponés de una copia recuperable. La nueva migración requiere esa versión. No vuelvas a ejecutar los archivos anteriores. El prototipo 06 de avisos queda pendiente.
2. Antes de publicar la web, ejecutá una vez [la nueva migración completa](migrations/20261229163131_profiles_reviews_readonly_chat.sql) en el [SQL Editor de Malta Ride](https://supabase.com/dashboard/project/lzmmoyunjvetdjrwijtv/sql/new). Verificá el proyecto de destino.
3. Los cuatro controles finales deben dar `true`. Si no ves el resultado, ejecutá solo el último SELECT de verificación. Ante un error, guardá el mensaje sin claves y frená la publicación.
4. Publicá la web con los módulos nuevos. GitHub Pages actualiza la web y el push dispara las pruebas. La base se actualiza por separado.
5. Con dos cuentas activas, intercambiá mensajes y cancelá o completá la reserva. Ambos deben poder leer el hilo y ninguno debe poder enviar mensajes. Una tercera cuenta activa puede ver las reseñas del viaje completado y debe quedar fuera del chat.

## Alcance

- La aplicación pide una foto antes de ofrecer, reservar o calificar. [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector/web_js) descarga el detector al elegir la imagen. El navegador comprueba que detecta una cara, revisa luz y detalle y recorta la foto. Al guardar se envía una miniatura JPEG de 192 × 192. La base controla presencia, tamaño y cabeceras de formato. La comprobación de cara depende del cliente. No acredita la identidad.
- El nombre que se comparte es el primer nombre. Cada reseña de un viaje completado muestra autor, foto o inicial, valoración, comentario opcional y mes de Malta a las cuentas activas autenticadas. El escudo señala un viaje completado. Las calificaciones anteriores conservan la valoración y usan el mes del viaje. Los comentarios anteriores quedan privados. Los textos nuevos son públicos dentro de la app y deben evitar apellidos y datos de contacto.
- Las tablas de fotos, mensajes y calificaciones no permiten la lectura directa desde la aplicación. La web consulta las funciones que limitan la información visible. El conductor puede volver a abrir su punto de encuentro desde Mis viajes. El pasajero necesita la reserva confirmada y vigente.
- La suspensión en la aplicación corresponde a `public.profiles.status = 'suspended'`. La base bloquea las operaciones de la aplicación aun con un token anterior. Al entrar, volver a la pestaña, reconectar o pasar el próximo control de 15 segundos con la página visible, la web comprueba la cuenta y solicita cerrar las sesiones si está bloqueada. Un fallo de conexión al verificar se informa por separado. Revisar la administración de identidades en la siguiente etapa de autenticación.
- La bandeja se actualiza cada 12 segundos y la conversación abierta cada 3,5 segundos mientras la página está visible y conectada. Al cerrarse la reserva se bloquean los envíos en la base. Los hilos con mensajes quedan en modo lectura para los dos participantes activos. Queda por definir su plazo de borrado.

## Filtro del chat

El [servidor](migrations/20261229141723_chat_and_account_privacy.sql) aplica `private.chat_text_allowed` a cada mensaje. El [cliente](../js/chat.mjs) anticipa el control de caracteres. Se mantiene el filtro de la versión anterior.

- Se admiten de 1 a 2000 caracteres, con al menos una letra. Las letras admitidas, después de normalizar en NFC, son `a-z A-Z À-Ö Ø-ö ø-ÿ ĊċĠġĦħŻż`. Los espacios dentro de esta lista solo separan rangos.
- Se permite el espacio común y estos nueve signos `. , ! ? ' ’ – — -`.
- Cualquier otro carácter queda fuera, incluidos dígitos, emojis, saltos de línea, tabulaciones, caracteres invisibles, `¿ ¡ : ; @ + / # & % _ ( )` y comillas dobles.
- También se rechazan una letra seguida de punto y otra letra sin espacio, y las palabras completas `http https www whatsapp telegram tel`.
- Se bloquean las palabras de la tabla. El filtro también compara letras juntas para detectar ciertos números separados con signos o espacios. Puede rechazar frases legítimas como `Oh, thanks!`. No garantiza detectar todos los códigos posibles en texto libre.

| Grupo | Palabras del filtro |
|---|---|
| Inglés | zero one two three four five six seven eight nine oh |
| Español | cero uno dos tres cuatro cinco seis siete ocho nueve |
| Italiano | zero uno due tre quattro cinque sei sette otto nove |
| Maltés | żero wieħed tnejn tlieta erbgħa ħamsa sitta sebgħa tmienja disgħa |
| Otras palabras en inglés | ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand |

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
- Probá un segundo pasajero del mismo viaje. Cada uno debe ver solamente su conversación con el conductor. Probá caracteres numéricos y un enlace, ambos deben rechazarse. Verificá que el chat pase a solo lectura al rechazar, cancelar o finalizar.
- Para dejar de recibir avisos en ese navegador elegí **Turn off phone alerts**. Al cerrar sesión desde la interfaz también se intenta darlo de baja.
- Si no llega el aviso, revisá el permiso del teléfono, el registro de la función y el historial de entregas del webhook. Los envíos son de mejor esfuerzo. Se omiten mensajes ya leídos o chats cerrados, se descartan suscripciones que devuelven 404 o 410 y cada trabajo se reclama una sola vez. El historial sigue visible aunque falle la entrega.

## Límites del diseño

- El servidor determina ambos participantes a partir de la reserva. Bloquea cuentas suspendidas, lecturas ajenas, escrituras directas a la tabla y más de 30 envíos por remitente por minuto. Solo el destinatario cambia la marca de lectura. Se bloquean los envíos al vencer una solicitud pendiente, al rechazarse, al cancelarse o al terminar el viaje. Los dos participantes activos conservan la lectura del historial. Falta fijar y aplicar el plazo de conservación con el asesor de privacidad.
- Texto libre de hasta 2000 caracteres, con letras latinas y puntuación limitada. Se rechazan todos los dígitos, incluso sueltos, los enlaces comunes y palabras numéricas habituales en varios idiomas. También se restringen horas y direcciones numéricas. No hay garantía absoluta frente a códigos deliberados en lenguaje libre. No hay adjuntos ni grupos.
- La alerta no incluye el nombre, ubicación ni cuerpo del mensaje. La comunicación con el servidor usa HTTPS. El chat se almacena como texto en PostgreSQL y no tiene cifrado de extremo a extremo. Revisá la conservación de mensajes y suscripciones antes de usar datos reales.

## Pruebas y documentación

`node --test tests/*.test.mjs` prueba las fechas. `tests/postgis.sh` alimenta una instancia desechable de PostgreSQL con PostGIS mediante psql con ON_ERROR_STOP. Nunca ejecutar ese archivo en producción. Para probar la función con claves ficticias y sin contactar al proveedor ejecutá `deno run --no-lock --allow-read=supabase/functions/chat-push --allow-env tests/deno/push.mjs`.

Referencias de [Webhooks en Supabase](https://supabase.com/docs/guides/database/webhooks), [autenticación de Edge Functions](https://supabase.com/docs/guides/functions/auth), [Web Push en iOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) y [web-push](https://github.com/web-push-libs/web-push).

</details>
