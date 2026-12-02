# Feature: Ajuste unificado de pedidos Automation confirmados

> Antes de trabajar esta funcionalidad, leer este documento, `.agents/current.md` y la guía del rol aplicable.

## Alcance

- Reemplazar las acciones separadas de ampliación y devolución en pedidos Automation confirmados por un único ajuste de cantidades objetivo.
- Reconciliar en una transacción la cantidad del pedido y el stock: sumar descuenta el adicional y reducir repone la diferencia.
- Mantener los pedidos con entregas vigentes fuera de este ajuste.

## No objetivos

- No alterar el flujo de armado ni la devolución de pedidos manuales.
- No modificar remitos existentes ni permisos globales.

## Restricciones

- El ajuste debe usar versión esperada, idempotencia, FEFO y las mismas reservas/lotes que el pedido ya consumió.
- Una reducción no puede dejar la cantidad por debajo de lo entregado.

## Nivel de riesgo

`alto`

- Justificación: modifica cantidades confirmadas y repone/descuenta stock.
- Riesgo alto requiere Reviewer independiente y Verify.

## Criterios de aceptación

- [x] El pedido Automation confirmado muestra un único botón de ajuste.
- [x] El modal permite fijar la cantidad final de productos existentes o nuevos, y explica el cambio de stock.
- [x] Reducir de 25 a 24 actualiza el pedido a 24 y repone exactamente una unidad en el lote original.
- [x] Aumentar conserva el descuento FEFO e impide cambios cuando hay una entrega vigente.

## Plan de implementación

- [x] Crear endpoint transaccional para objetivos de cantidad y auditoría.
- [x] Sustituir los dos modales de Automation por un único modal de ajuste.
- [x] Incorporar pruebas de reducción, ampliación y restricciones de entrega.

## Evidencia de implementación

| Cambio | Archivo/ruta | Evidencia |
|---|---|---|
| Endpoint `POST /pedidos/:id/ajustes`, con idempotencia, control de versión, auditoría y reconciliación FEFO/devolución por reserva | `apps/platform/server/src/routes/ale-bet/pedidos.ts` | Ajustes descendentes devuelven la reserva consumida del mismo `itemPedido`; los incrementos crean una reserva FEFO nueva. |
| Devolución dirigida al item del pedido cuando el ajuste lo requiere | `apps/platform/server/src/routes/ale-bet/reservas-service.ts` | La reposición conserva la trazabilidad del lote realmente asociado a la línea reducida. |
| Modal único de cantidades finales | `apps/platform/client/src/modules/ale-bet/pages/PedidoDetailPage.tsx` | Reemplaza los botones y modales separados de agregar/devolver en Automation. |

## Evidencia de pruebas

| Criterio | Test/comando | Resultado |
|---|---|---|
| Modal 25 → 24 y agregado desde el mismo flujo | `npm --workspace @platform/client run test -- src/modules/ale-bet/pages/__tests__/PedidoDetailPage.test.tsx` | 46 pruebas aprobadas. |
| Reducción y ampliación de stock confirmadas | `npm --workspace @platform/server run test -- src/__tests__/ale-bet.test.ts -t "adjusts a confirmed Automation"` | 2 pruebas aprobadas. |
| Contrato de permisos del endpoint | `npm --workspace @platform/server run test -- src/routes/ale-bet/__tests__/pedidos-permissions-contract.test.ts` | 20 pruebas aprobadas. |
| Tipos y compilación | `npm --workspace @platform/{client,server} run typecheck`; builds client/server | Aprobado. |

## Evidencia de verificación

| Verificación | Evidencia | Resultado |
|---|---|---|
| Integridad | Cantidades objetivo, cantidades entregadas, reserva consumida y versión esperada se validan dentro de una única transacción | Aprobado mediante revisión y pruebas focalizadas. |

## Estado e historial

- Estado actual: `en-verificación`
- Historial:
  - 2026-10-23 — Codex — creado desde el caso de corrección 25 → 24.
  - 2026-10-23 — Codex — implementado y validado con pruebas focalizadas y builds.

## Bloqueos

- Ninguno.
