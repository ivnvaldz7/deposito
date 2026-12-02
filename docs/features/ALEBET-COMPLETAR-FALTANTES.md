# Feature: Completar faltantes de pedidos Automation

## Alcance

- Desde el detalle de un pedido Automation en `PENDIENTE_PARCIAL`, permitir a Admin o Encargado completar las unidades pendientes cuando exista stock.
- Consultar y seleccionar lotes elegibles, trasladar stock de Acondicionado a Depósito cuando corresponda, descontar exactamente lo faltante y cambiar el pedido a `DESPACHADO`.
- Completar sin emitir un remito adicional. Si existe un remito vigente cuyo descuento aún no fue aprobado, conservar el flujo anterior y no ofrecer esta acción.
- Proteger el cambio con versión esperada, fingerprint de disponibilidad, bloqueo transaccional, idempotencia y trazabilidad de movimientos/auditoría.

## No objetivos

- No ejecutar este flujo para pedidos `PENDIENTE_PRODUCCION` ni modificar pedidos reales como parte de la publicación.
- No emitir ni crear un remito al completar el pedido.
- No alterar la cantidad ya entregada ni volver a descontar stock previamente despachado.

## Restricciones

- El stock físico de `SaldoStock` es la fuente de verdad; reservas activas inesperadas bloquean la acción.
- La selección se vuelve a validar dentro de la transacción y cualquier conflicto de estado, versión o inventario responde `409`.
- Una repetición con igual clave y payload devuelve el resultado original sin repetir movimientos.
- Preservar modificaciones ajenas del workspace y no hacer commit/push sin pedido explícito.

## Nivel de riesgo

`alto`

- Justificación: la operación descuenta stock y actualiza el ciclo de vida de pedidos.
- Revisado independientemente; ver pruebas de integración y contrato descritas abajo.

## Criterios de aceptación

- [x] Admin o Encargado consulta disponibilidad para los faltantes de un pedido Automation parcial.
- [x] Los lotes elegidos cubren exactamente las cantidades pendientes y se descuentan dentro de una transacción.
- [x] El pedido pasa a `DESPACHADO`; el contador de entregado cubre la cantidad pedida y no se emite un remito nuevo.
- [x] Stock insuficiente, selección desactualizada, versión cambiada o reservas previas impiden completar.
- [x] Reintentar la misma operación con igual payload no duplica descuentos.
- [x] El cliente muestra el flujo sin remito y actualiza pedidos, remitos, stock y dashboard.

## Plan de implementación

- [x] Agregar disponibilidad de faltantes y endpoint transaccional de finalización.
- [x] Integrar selector de lotes editable y mutación con clave de idempotencia persistente para reintentos.
- [x] Cubrir permisos, pantalla, descuento de unidades, estado final y replay.
- [x] Revisar el cambio de riesgo alto de forma independiente.
- [x] Preparar, verificar y publicar una candidata aislada en el runtime local.

## Evidencia de implementación

| Cambio | Archivo/ruta | Evidencia |
|---|---|---|
| Disponibilidad y descuento transaccional | `apps/platform/server/src/routes/ale-bet/remitos.ts` | Fingerprint actualizado, permisos Admin/Encargado, locking de pedido, lotes revalidados, movimientos, auditoría e idempotencia. |
| Selector y acción del operador | `apps/platform/client/src/modules/ale-bet/pages/PedidoDetailPage.tsx` | Completa los pendientes y muestra que no se genera remito; la acción admite remitos previos ya aprobados. |
| Cachés de stock | `apps/platform/client/src/modules/ale-bet/queries/use-remitos.ts` | Invalida pedidos, remitos, productos, stock y dashboard. |

## Evidencia de pruebas

| Criterio | Test/comando | Resultado |
|---|---|---|
| Permisos HTTP | `npm --workspace @platform/server exec vitest run src/routes/ale-bet/__tests__/logistics-permissions-contract.test.ts` | PASS, 13/13. |
| Pantalla y reintentos | `npm --workspace @platform/client exec vitest run src/modules/ale-bet/pages/__tests__/PedidoDetailPage.test.tsx` | PASS, 48/48. |
| Stock y estado en PostgreSQL aislado | `npm --workspace @platform/server run test:integration -- src/__tests__/integration/complete-automation-missing.test.ts` | PASS, 1/1 en `platform_test_automation`; stock pendiente descontado una vez y remito preexistente conservado. |
| Tipos | `npm --workspace @platform/server run typecheck` y `npm --workspace @platform/client run typecheck` | PASS. |

## Evidencia de verificación

| Verificación | Evidencia | Resultado |
|---|---|---|
| Revisión independiente | Reviewer inspeccionó permisos, versionado, transacción, lotes, reservas, cachés y reintentos. | APROBADO; se incorporaron sus hallazgos. |
| Base aislada | El test usa `platform_test_automation` y verifica estado, `cantidadEntregada`, saldo, movimiento único, remito previo y replay. | PASS. |
| Candidata aislada | Se preservaron los módulos activos, el override de Productos, los recursos públicos y los estilos. El detalle y dos dependencias incorporan el flujo; las demás diferencias de JavaScript son solo URLs versionadas con verificación reversible. | Revisado independientemente y APROBADO. |
| Publicación local | `.tmp/complete-missing-activation-result.json`: activación exitosa, PID 8312, backup `C:/AleBet/releases/complete-missing-1a1d8fbcd8a9462b84ee520001f98792`. | Publicado el 2026-11-30; health `ok`, DB conectada. |
| Archivos servidos | `.tmp/verify-complete-missing-http.cjs` compara SHA-256 de 124 recursos HTTP y dos artefactos de servidor contra el inventario congelado. | PASS. |
| Navegador tras publicación | `.tmp/verify-complete-missing-ui.py post`: Chromium abre Productos y completa seis faltantes en el detalle con API simulada, sin emitir remito. | PASS, cero errores de página. |
| Runtime publicado con DB aislada | `.tmp/verify-complete-missing-runtime.cjs` carga el módulo de servidor publicado contra `platform_test_automation`: descuenta dos faltantes, despacha y repite sin doble descuento. | PASS, cero remitos nuevos. |
| Corrección de indicador | El selector anima `Descontando stock...` únicamente con `submitting`; al fallar muestra el error dentro del diálogo y permite actualizar disponibilidad y versión del pedido. | Publicado; 53 pruebas focalizadas y Chromium pre/post con respuesta 409 simulada, actualización y reintento exitoso. |
| Causa real del 409 | La migración histórica de remitos parciales intentó eliminar una constraint con otro nombre; producción conservaba `ReservaStock_item_lote_ubicacion_key`. Las reservas CONSUMIDA de entregas anteriores impedían reservar el faltante del mismo ítem/lote. | Confirmado con catálogo SQL y log P2002 productivo. |
| Corrección de esquema | Migración `20261130143000_fix_partial_delivery_reservation_constraint` elimina únicamente la constraint legacy, conserva el índice no único y queda registrada con checksum. | Aplicada transaccionalmente; 547 reservas verificadas idénticas antes/después. |
| Regresión con entrega previa real | La prueba ahora consume tres unidades del mismo ítem/lote antes de completar otras dos, y comprueba dos reservas consumidas, movimientos -3/-2 y replay sin tercer movimiento. | RED: 409 antes del cambio. GREEN: 8/8 en integración junto con disponibilidad y transferencias. |
| Respaldo y revisión de migración | Backup custom `C:/AleBet/backups/partial-reservation-20261130/platform_prod_2026-11-30_11-25-32.dump` verificado con pg_restore; Reviewer independiente aprobó DDL, destino, conservación de filas e índice, ledger transaccional y regresión. | APROBADO y aplicado. |

## Estado e historial

- Estado actual: `verificado`
- Historial:
  - 2026-11-30 — Implementación, pruebas, revisión independiente y verificación contra la base aislada.
  - 2026-11-30 — Publicación aislada con backup y reinicio supervisado; verificación de HTTP, Chromium y runtime compilado contra base de pruebas.
  - 2026-11-30 — Corrección de indicador animado y errores visibles; reparación del UNIQUE legacy que bloqueaba completar desde lotes consumidos previamente. La orden real sigue pendiente: no se descontó stock durante la reparación.

## Bloqueos

- Ninguno.
