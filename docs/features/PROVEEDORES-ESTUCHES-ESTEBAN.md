# Feature: Pedidos de estuches a Esteban y pendientes en Órdenes

## Alcance

- Convertir el acceso ZEROX en Proveedores, con vistas separadas ZEROX y Esteban.
- Registrar pedidos a Esteban con referencia opcional, fecha y varios estuches por producto y mercado.
- Registrar entregas parciales auditables e idempotentes, reduciendo el saldo pendiente de cada línea.
- Quitar automáticamente de pendientes los pedidos completamente entregados y conservarlos en el historial.
- Mostrar en la cobertura de Órdenes los estuches pendientes de Esteban para el mismo producto y mercado cuando exista un faltante.

## No objetivos

- Modificar el libro de movimientos de ZEROX o inventar pedidos y entregas iniciales.
- Borrar pedidos o entregas completados ni ejecutar automáticamente órdenes de producción.
- Contar pedidos al proveedor como stock físico disponible.

## Restricciones

- Respetar el workspace con cambios ajenos y no hacer commit ni push.
- Cantidades enteras positivas, sin recibir más de lo pendiente; transacciones y bloqueo determinista.
- Mantener permisos de lectura y gestión de pendientes y validar producto activo y mercado habilitado en servidor.
- El usuario confirmó que registrar una entrega reduce únicamente el pendiente externo: el ingreso de stock continúa desde Actas, sin vínculo automático.
- Publicar en producción local después de pruebas, revisión independiente, respaldo y las autorizaciones que exija una migración productiva.

## Nivel de riesgo

`alto`: esquema, entregas concurrentes, auditoría y conexión con disponibilidad; requiere Reviewer independiente y Verify.

## Criterios de aceptación

- [x] Crear un pedido con varios estuches y mercados, sin alterar stock.
- [x] Cada entrega reduce solo su línea, conserva fecha/usuario/observación y rechaza excesos y duplicados.
- [x] Saldo cero retira el pedido de pendientes y lo conserva en completados.
- [x] Órdenes muestra el pendiente de Esteban por producto y mercado sin sumarlo al stock local.
- [x] ZEROX conserva su funcionamiento y registros.
- [x] Pruebas focalizadas y revisión independiente documentadas.

## Plan de implementación

- [x] Inspeccionar ZEROX, cobertura de Órdenes y contratos de estuches.
- [x] Resolver la relación entre entrega e ingreso a stock con el usuario: Actas conserva el ingreso.
- [x] Agregar modelo de pedidos, líneas y entregas con migración aditiva.
- [x] Implementar API, vista de proveedor y cobertura de Órdenes.
- [x] Probar concurrencia, replay, aislamiento por mercado y cierre automático.
- [ ] Publicar y verificar en la instancia productiva local.

## Evidencia de implementación

| Cambio | Archivo/ruta | Evidencia |
|---|---|---|
| Pedidos auditables | `packages/db/prisma/schema.prisma`, migración `20261104160000_pedidos_proveedor_estuches` | Cabecera, líneas y entregas inmutables; cantidades positivas y recibidas acotadas por la cantidad pedida |
| API transaccional | `apps/platform/server/src/deposito/services/proveedor-estuches-service.ts`, `routes/proveedor-estuches.ts` | Bloqueo por pedido, idempotencia por actor y contenido, entrega parcial y cierre automático |
| Proveedores y Esteban | `apps/platform/client/src/modules/deposito/pages/{ProveedoresPage,EstebanPage}.tsx` | ZEROX preservado; pedido, historial, entrega parcial y reintento seguro visibles |
| Cobertura de órdenes | `apps/platform/server/src/deposito/services/orden-coverage-service.ts`, `client/.../OrdenesPage.tsx` | Pendiente de Esteban separado de stock físico y demanda previa |

## Evidencia de pruebas

| Criterio | Test/comando | Resultado |
|---|---|---|
| API y validaciones | `proveedor-estuches.test.ts` + `ordenes.test.ts` | 31/31 PASS |
| Flujo de interfaz | `EstebanPage`, `ProveedoresPage` y `OrdenesPage` | 40/40 PASS |
| PostgreSQL | `proveedor-estuches.test.ts` y `orden-cobertura-tapas.test.ts` | 11/11 PASS en `platform_test_automation` |
| Compilación | typecheck cliente y servidor; build cliente aislado | PASS; typecheck directo del cliente solo detecta 5 errores preexistentes ajenos en Ale-Bet |

## Evidencia de verificación

| Verificación | Evidencia | Resultado |
|---|---|---|
| Revisión independiente | Revisor read-only sobre el árbol acotado de 25 archivos | Sin hallazgos P0/P1/P2; excluye su propio test de integración de la aprobación |
| Producción local | Backup `C:\AleBet\backups\platform_prod_2026-11-04_15-26-09.dump`; migración SQL aplicada y registrada; artefactos selectivos respaldados en `C:\AleBet\releases\esteban-2026-11-04_15-28-43` | Pendiente de reinicio elevado y smoke test |

## Estado e historial

- Estado actual: `bloqueado`.
- 2026-11-04 — Codex — alcance solicitado; proveedor confirmado por el usuario: Esteban.
- 2026-11-04 — Usuario — las entregas no ingresan stock; se sigue cargando desde Actas.
- 2026-11-04 — Codex — implementación, pruebas, respaldo y migración productiva completados. Los artefactos selectivos se prepararon sin incluir cambios ajenos.
- 2026-11-04 — Codex — no fue posible reiniciar el proceso productivo: Windows devolvió acceso denegado al detener el PID supervisado. Se restauró el import-map anterior para no dejar la interfaz apuntando a una API que aún no se cargó.

## Bloqueos

- Falta un reinicio con privilegios elevados del servicio `LOGISTICA - Server`; el proceso actual se ejecuta en otra sesión de Windows y rechaza su detención desde esta sesión.
