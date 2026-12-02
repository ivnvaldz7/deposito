# Plataforma — instalación móvil en ventana independiente

## Objetivo

Permitir que la aplicación se instale desde un origen HTTPS compatible y se abra sin la barra de direcciones del navegador en las rutas de la plataforma.

## Alcance y restricciones

- Agregar un manifiesto de instalación con `display: standalone`, alcance `/`, inicio `/` e íconos locales.
- Mantener la retirada de los service workers anteriores; no agregar caché de datos ni funcionamiento sin conexión.
- Conservar el acceso actual por navegador y no cambiar configuración de red ni autenticación.
- La instalación y el modo de presentación dependen del navegador, del sistema operativo y de acceder a una dirección HTTPS válida en el dispositivo.

## Evidencia inicial

- El HTML de producción no incluye manifiesto y el service worker anterior está retirado.
- Tailscale Serve publica HTTPS con proxy a la aplicación; `/api/health` respondió 200 con base conectada desde el servidor.
- El usuario confirmó Android y acceso mediante HTTPS.
- Se agregó el manifiesto con modo `standalone`, alcance raíz e íconos de 192 y 512 px; el service worker de retirada no fue modificado.
- La prueba de manifiesto y el typecheck pasaron. Antes de publicar se comparó la candidata: ningún módulo cambió y los únicos recursos públicos nuevos fueron el manifiesto y los tres íconos.
- Publicado el 12/11/2026. La verificación por HTTPS devolvió 200 para la página, el manifiesto, un ícono y las rutas de Depósito y Ale-Bet; el manifiesto publicado informa `standalone` y alcance `/`.
- Pendiente verificar la instalación y la ausencia de la barra de direcciones en el teléfono del usuario; un icono anterior puede seguir siendo un acceso directo del navegador.
