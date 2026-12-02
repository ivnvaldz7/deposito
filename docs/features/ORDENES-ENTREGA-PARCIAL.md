# Entrega parcial elegida por cantidad

## Alcance

En solicitudes pendientes, el encargado puede elegir cuánto entregar ahora aunque haya stock suficiente para el total. La solicitud conserva su cantidad original, acumula lo entregado y permanece pendiente hasta completar el saldo. Cada entrega genera los movimientos existentes con fecha, actor y referencia a la orden; las drogas conservan su selección de lotes.

## Restricciones y riesgo

Riesgo alto por descuento de inventario. Se mantienen permisos y transacción, bloqueo de la orden y rollback. Cantidad positiva, menor o igual al pendiente; empaque en unidades enteras. Si cambió el stock y no alcanza para la cantidad elegida, la entrega se revierte. La confirmación automática anterior conserva su comportamiento. Sin migraciones ni cambios de datos operativos durante publicación.

## Evidencia del 02/12/2026

- Servidor: 34/34 pruebas focalizadas aprobadas, incluyendo entrega 7 de 20 y posterior saldo 13, auditoría separada, límites y rollback ante stock cero/insuficiente.
- Cliente: 33/33 pruebas aprobadas, incluyendo ingreso manual, límite y payload; build candidato aprobado.
- Baseline de los dos módulos cliente idéntica a producción al normalizar nombres versionados. Baseline compilada del servidor coincide con la ruta activa normalizando únicamente la respuesta HTTP400.
- Candidata acotada en `.tmp/partial-release`: dos módulos cliente, importmap y manifiesto; una ruta servidor y su sourcemap. Conserva CSS, recursos públicos, otros módulos y overrides anteriores. Preflight identifica solo Órdenes y use-ordenes.
- Activador con hashes congelados, backup, health, ownership, supervisión y rollback. Requiere token administrador para detener la tarea productiva.
- Revisión independiente final: APPROVED para activar; 2.094 archivos activos preservados, sin observaciones bloqueantes. CheckOnly PASS; enlace ESM de 34 módulos PASS. Typechecks cliente y servidor PASS.
- Intento de activación: detenido por falta de token administrador antes de modificar archivos. Instancia comprobada con tarea Running, health OK y DB conectada.

## Estado

Publicado y funcionando, confirmado por el usuario el 02/12/2026. Activador registró éxito a las 14:56:45 UTC, PID 9384 y respaldo `C:\AleBet\releases\entrega-parcial-84820b58e1f9491eb1aa2426bbd30a19`. Comprobaciones visuales aprobadas por el usuario. No se hicieron commits ni push.
