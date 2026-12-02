# Feature: Anular pedidos duplicados desde el sistema

## Alcance

- Acción interna para admin/encargado en el detalle del pedido, con selección del pedido original y motivo obligatorio.
- Vista previa de las unidades realmente descontadas y aún no devueltas. Reponerlas en sus lotes y ubicaciones originales, liberar reservas activas y cancelar el duplicado en una transacción idempotente.
- Conservar pedidos, líneas, movimientos y auditorías. Registrar quién anuló, cuándo, por qué, qué original se conserva y qué stock se repuso.
- Publicar localmente y corregir el último duplicado de Veterinaria Hernández mediante esta acción nativa, conforme a la autorización del usuario.

## No objetivos

- Borrado físico, cambios de schema/permisos globales, cambios ajenos del workspace, commit o push.
- Revertir documentación vigente: si hay un remito vigente, la acción se bloquea con explicación.

## Restricciones

- Solo admin/encargado con permiso de devolución; comparar cliente e ítems consolidados con el original.
- Confirmar que no existió una segunda entrega física. Locks de pedidos y reservas en orden estable; validar versión, vista previa e idempotencia.
- Reutilizar el servicio nativo de devoluciones, incluyendo sincronización de stock posterior al commit.

## Nivel de riesgo

`alto`: stock, transacciones y autorización; revisión independiente obligatoria.

## Criterios de aceptación

- [x] Admin/encargado puede anular un duplicado manual o Automation; otros roles no pueden.
- [x] Se muestra la reposición neta y se exige original, motivo y confirmación.
- [x] Se conserva el original intacto; el duplicado queda CANCELADO y auditable.
- [x] Reintentos/concurrencia no duplican devoluciones. Los fallos hacen rollback completo.
- [x] Un pedido con remito vigente, versión/vista previa obsoleta o evidencia inconsistente no se modifica.
- [x] Pruebas de integración reales en DB aislada y pruebas de interfaz verifican el comportamiento.
- [x] La instancia productiva sirve la opción y la corrección autorizada devuelve exactamente 132 unidades.

## Plan de implementación

- Servicio/rutas independientes; componente de detalle con vista previa y confirmación; pruebas focalizadas.
- Revisión independiente, compilación/publicación acotada, ejecución nativa y conciliación posterior.

## Evidencia de implementación y pruebas

- Backend: `duplicate-order-service.ts`, `duplicate-order-routes.ts` y registro en el router AleBet. Sin migración ni cambios de permisos globales.
- Cliente: `AnularPedidoDuplicado.tsx` en el detalle manual/Automation; vista previa, confirmación y auditoría visible. Al anular se ocultan las opciones de entrega.
- Integración real: `npm --workspace @platform/server run test:integration -- src/__tests__/integration/duplicate-order.test.ts`: **12/12**. Devolución neta, multilote, reservas activas, permisos, idempotencia, evidencia corrupta/obsoleta, concurrencia y rollback.
- Interfaz: **55/55** (8 componente y 47 detalle). Flujo real adicional en navegador con DB aislada: anulación, reposición de 132 y resultado auditado.
- Servidor: typecheck y build separado correctos. Cliente: build y typecheck focalizado real correctos; lint focalizado correcto. `tsc -b` integral detecta errores preexistentes ajenos en `AutomationPage.tsx` y `ActaNuevaPage.tsx`; no se amplió el alcance para corregirlos.
- Revisión independiente: **APPROVED**, incluyendo código, inventarios de artefactos y recuperación de publicación.

## Evidencia de publicación y corrección

- Baseline del cliente reconstruida sin cambios propios: manifiesto, HTML y 106 archivos referenciados idénticos a producción. Candidata limitada lógicamente al detalle y su precarga; CSS y nueve recursos públicos intactos.
- Publicación de seis artefactos del servidor (router y dos módulos nuevos con mapas) y cliente compilado con inventarios SHA congelados. Sin migraciones ni cambios de scripts de arranque.
- La sesión limitada no pudo detener Node; activación completada por UAC con el instalador preparado. Servicio supervisado y health verificados, PID observado 10400. Respaldo de artefactos en `C:\AleBet\releases\duplicate-order-93e70ce6c85047dfb9ea8703f75eec12`.
- Corrección por endpoint autenticado nativo: `P-20261118-C2DF7C83` CANCELADO v3; 132 unidades repuestas en cuatro lotes originales; movimientos netos cero. `P-20261118-FF6358BE` idéntico antes/después; auditoría conservada; Google Sheets `SYNCED`.
- Backup PostgreSQL y conciliación antes/después externos en `C:\AleBet\backups\correcciones\hernandez-20261118-C2DF7C83`.
- Verificación HTTP del HTML servido y del recurso `PedidoDetailPage-CMdmNbvf.js`, que contiene la opción nueva. Servidor de pruebas detenido.
- Verify independiente: comparación READ ONLY de original antes/después/actual exacta; duplicado CANCELADO v3 con ocho movimientos netos cero y cuatro devoluciones por 132; una auditoría; saldos conciliados. Hashes activos: seis artefactos servidor, 117 cliente y nueve públicos, y recursos servidos coincidentes. Servicio supervisado saludable. Dictamen: verificado.

## Estado e historial

- Estado actual: `verificado`.
- 2026-11-18 — Codex — alcance solicitado por el usuario durante la corrección de un duplicado. Backup productivo creado en carpeta externa de correcciones.

## Bloqueos

- Ninguno.
