# Feature: Cobertura anticipada de órdenes para todos los insumos solicitables

Implementación de cobertura anticipada y confirmación de entrega parcial. Contexto: `.agents/current.md`, `ORDENES-SIMPLE-FLOW.md` y contratos de órdenes, inventario y Zerox.

## Flujo actual y momento del aviso

Hoy **crear la solicitud** registra la demanda sin descontar stock. En la tarjeta pendiente, el botón **Aprobar** ejecuta aprobación y descuento en una sola operación; si alcanza solo para una parte, descuenta esa parte y deja el resto solicitado. No hay una segunda acción separada de «aprobar el descuento».

El aviso aparece **mientras se carga la cantidad** y queda visible en la tarjeta pendiente. Antes de enviar una solicitud con faltante se exige reconocerlo explícitamente tras un cálculo actualizado. El botón **Entregar stock** muestra la cantidad entregable y exige confirmar la parcialidad exacta **antes de descontar**. El servidor vuelve a comprobar el stock dentro de la operación de entrega.

## Alcance

- Mostrar al crear cada línea y en la solicitud pendiente: cantidad solicitada, stock físico local, demanda previa, faltante local y saldo externo registrado en Zerox cuando corresponda.
- Cubrir drogas, frascos, estuches, etiquetas y tapas. Las tapas se incorporan al formulario de órdenes usando el inventario de material de empaque; no se habilitan los demás materiales de esa categoría.
- Señalar faltantes antes de enviar la solicitud y mantener el aviso visible para el encargado al prepararla.
- Tener en cuenta otras órdenes pendientes del mismo producto para no presentar el mismo stock local como cobertura plena de varias solicitudes; distinguir esta proyección de una reserva efectiva.

## No objetivos

- Sumar el saldo de Zerox al stock físico local antes de recibirlo.
- Descontar stock al crear una solicitud ni cambiar la regla transaccional vigente de entrega parcial en la acción que hoy se llama **Aprobar**.
- Archivar o modificar órdenes históricas.
- Gestionar pedidos de traslado a Zerox en esta primera versión; queda como mejora posterior.

## Restricciones

- InventarioFrasco.total es la fuente de stock físico local en unidades; el saldo Zerox es un libro externo separado, calculado por suma de movimientos.
- El cálculo al crear es informativo y puede cambiar; el servidor debe recalcular antes de cada entrega.
- Una solicitud a Zerox no confirma disponibilidad física ni fecha de llegada.
- Mantener permisos, auditoría, operaciones idempotentes y descuentos transaccionales cuando haya movimiento real.

## Nivel de riesgo

`alto`: disponibilidad, stock, concurrencia y posible trazabilidad de reposición; requiere Reviewer independiente y Verify si se implementa.

## Criterios de aceptación

- [x] Un pedido de 5.900 DORADO 50 ML con 3.872 locales muestra 2.028 faltantes locales en su tarjeta pendiente; una solicitud nueva del mismo frasco reconoce además la demanda previa.
- [x] La alerta funciona para drogas, frascos, estuches, etiquetas y tapas con su unidad y mercado correctos.
- [x] Zerox aparece como saldo externo separado; no se presenta como stock entregable hasta registrar el ingreso al depósito.
- [x] Las órdenes abiertas del mismo producto figuran como demanda pendiente para evitar una promesa duplicada.
- [x] Antes de **Entregar stock** se muestra la cobertura; una entrega parcial requiere confirmación exacta antes del descuento transaccional.
- [x] Las tapas pueden solicitarse y entregarse con trazabilidad de movimiento, sin habilitar otros materiales de empaque.

## Plan de implementación

- [x] Acordar el alcance: alertas para las cuatro categorías actuales más tapas; seguimiento de reposición a Zerox queda fuera de esta entrega.
- [x] Definir contrato de cálculo de cobertura por producto, demanda previa y entrega transaccional.
- [x] Integrar indicador en nueva solicitud y tarjeta pendiente; aclarar la acción de entrega y confirmar explícitamente una parcialidad antes del descuento.
- [x] Incorporar tapas al contrato de órdenes y al descuento/regularización de stock.
- [x] Ejecutar pruebas focalizadas, revisión independiente y publicación local.

## Evidencia de implementación

| Cambio | Archivo/ruta | Evidencia |
|---|---|---|
| Cobertura agrupada por producto y mercado | `apps/platform/server/src/deposito/services/orden-coverage-service.ts` | Stock local, demanda previa y saldo Zerox separado |
| Consulta y entrega segura | `apps/platform/server/src/deposito/routes/ordenes.ts`, `services/orden-stock-service.ts` | Tapas elegibles; parcialidad exacta confirmada antes del movimiento |
| Solicitud y pendientes | `apps/platform/client/src/modules/deposito/pages/OrdenesPage.tsx`, `components/ProductoSelector.tsx` | Alertas, reconocimiento de faltante y botón Entregar stock |

## Evidencia de pruebas

| Criterio | Test/comando | Resultado |
|---|---|---|
| Cobertura y entrega por categoría | `apps/platform/server/src/deposito/__tests__/ordenes.test.ts` | 26/26 PASS |
| Transacción y Zerox en PostgreSQL | `apps/platform/server/src/__tests__/integration/orden-cobertura-tapas.test.ts` | 1/1 PASS |
| Formulario y tarjeta pendiente | `apps/platform/client/src/modules/deposito/pages/__tests__/OrdenesPage.test.tsx` | 27/27 PASS |
| Contratos y compilación | `permissions-contract`; typecheck de cliente y servidor; ESLint focalizado; builds temporales | PASS |

## Evidencia de verificación

| Verificación | Evidencia | Resultado |
|---|---|---|
| Lectura de caso real, 2026-11-04 | DORADO 50 ML: 3.872 unidades locales, orden solicitada de 5.900, saldo Zerox registrado de 10.164 | Faltante local: 2.028; sin cambios de datos |
| Revisión independiente | Reviewer de cobertura de órdenes | APPROVED; sin hallazgos P0/P1/P2 pendientes |
| Respaldo productivo | `C:\AleBet\backups\platform_prod_2026-11-04_14-14-31.dump` | `pg_restore --list`: 330 entradas |
| Publicación local | 9 artefactos acotados en `dist`, tarea `LOGISTICA - Server`, `/api/health` | Hashes de artefactos coincidentes; tarea Running; HTTP 200 y base conectada |
| Lectura posterior a publicación | Servicio nuevo contra producción, solo lectura | DORADO: 3.872 locales, 5.900 pendientes, 10.164 Zerox; sin entregas realizadas |
| Verify independiente | Tarea, PID, listener, health, importmap, artefactos y datos productivos | PASS; comprobaciones de solo lectura, sin ejecutar entregas reales |

## Estado e historial

- Estado actual: `verificado`.
- 2026-11-04: propuesta creada a partir del faltante detectado por el usuario y los contratos actuales.
- 2026-11-04: implementado, probado, revisado, publicado y verificado en la instancia productiva local.

## Decisión de alcance

- 2026-11-04: el usuario pidió aplicar la prevención a todos los insumos solicitables y, por ahora, sumar únicamente tapas a las cuatro categorías existentes.
