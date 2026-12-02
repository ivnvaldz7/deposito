# Reposición de insumos desde ZEROX

## Estado

`verificado` — implementación, pruebas, revisión independiente, build y publicación local comprobados el 01/12/2026.

## Objetivo

Seguir solicitudes de reposición de frascos y tapas desde ZEROX hasta la recepción física, con historial e idempotencia. El saldo externo y el inventario local permanecen separados mientras los artículos están solicitados o en tránsito.

## Alcance acordado

- Una solicitud contiene una o más líneas de productos habilitados para ZEROX, con cantidad solicitada y fecha.
- Crear la solicitud no modifica el saldo ZEROX ni el inventario local.
- Registrar un despacho parcial o total descuenta ese importe del libro externo ZEROX y lo marca como tránsito; no aumenta stock local.
- Registrar una recepción parcial o total aumenta el inventario local y crea Acta, ActaItem y movimiento trazable dentro de una sola transacción. Solo la recepción ingresa al stock local.
- Cada despacho y recepción es idempotente, serializado por producto/solicitud y queda en el historial con actor, fecha y observación.
- Solo se permite recibir cantidades previamente despachadas; no se puede despachar por encima del pedido ni del saldo ZEROX.
- Una solicitud puede cancelarse antes de cualquier despacho. No se cancelan unidades que ya salieron de ZEROX.
- Las unidades de frascos recibidas se convierten a cajas completas y sueltas según la presentación del producto. Tapas usan unidades enteras.
- No se alteran las reglas de cobertura ni se suman saldos externos al stock local.

## Fuera de alcance

- Confirmar disponibilidad física o fecha de despacho desde ZEROX automáticamente.
- Catálogo nuevo, fórmulas de materiales o cambios a órdenes de producción.
- Cargar saldos iniciales ni importar cantidades externas sin conciliación del operador.
- Enviar solicitudes a ZEROX automáticamente.

## Criterios de aceptación

- [x] Crear una solicitud deja intactos el saldo ZEROX y el stock local.
- [x] Una solicitud rechaza productos ajenos al catálogo de frascos/tapas ZEROX y cantidades inválidas o duplicadas.
- [x] Despachos parciales restan del saldo externo una sola vez; insuficiencia, concurrencia y replay no duplican movimientos.
- [x] Recepciones parciales no exceden lo despachado, actualizan stock local atómicamente y dejan Acta/ActaItem/Movimiento vinculados.
- [x] Errores a mitad de la operación revierten todos sus cambios.
- [x] Historial visible distingue solicitado, en tránsito, parcialmente recibido, recibido y cancelado, con progreso por producto.
- [x] El flujo respeta permisos y conserva la misma clave para reintentar respuestas ambiguas, incluso después de desmontar el panel y con pendiente actualizado a cero.
- [x] Migraciones aditivas verificadas en `platform_test_automation`; no se inicializó ni modificó stock productivo.
- [x] Activar en producción local y comprobar health, tarea/PID/listener, migraciones y recursos HTTP.

## Riesgo

Alto: stock externo/local, transacciones, idempotencia y migración. Requiere Reviewer independiente y Verify antes de publicar.

## Implementación y evidencia

Implementación inicial en el workspace:

| Área | Archivos | Evidencia |
|---|---|---|
| Persistencia | `packages/db/prisma/schema.prisma`, migraciones `20261201120000`–`20261201140000` | Solicitudes, líneas, despacho/recepción y cancelación idempotente, con constraints y relaciones |
| API | `apps/platform/server/src/deposito/routes/zerox.ts`, `services/zerox-reposicion-service.ts` | Creación sin cambio de stock; despacho con lock del producto y salida ZEROX; recepción con lock, Acta/Movimiento e ingreso local en la misma transacción |
| UI | `apps/platform/client/src/modules/deposito/pages/ZeroxReposicionesPanel.tsx`, `queries/use-zerox-reposiciones.ts` | Solicitud, filtros por estado, despacho/recepción parcial, cancelación e historial; se integra en ZEROX |
| Reglas compartidas | `apps/platform/server/src/deposito/services/ingreso-catalogo-rules.ts` | Identificación común de tapas/prospectos que requieren lote |

Verificación 01/12/2026: integración PostgreSQL 6/6; pantalla ZEROX 7/7; cliente 84 suites, 691 PASS y 7 skips existentes; servidor 28 suites, 194/194 PASS; TypeScript y ESLint focalizados PASS; `npm run build:prod` PASS; preflight `node scripts/client-publish.mjs --all` PASS; Reviewer independiente APPROVED. Publicación: 58 migraciones al día, health con DB conectada, tarea y PID 7152 activos, un listener; 596 artefactos servidor y 117 recursos cliente verificados en disco/HTTP. Import map y override/helper de reintentos preservados. Backup y manifiesto de 808 artefactos están registrados en `docs/features/PENDIENTES-2026-11.md`.
