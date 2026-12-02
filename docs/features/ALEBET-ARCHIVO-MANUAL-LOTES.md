# Feature: Archivo manual de lotes agotados

## Alcance

- Permitir que admin y encargado archiven desde Historial de lotes un lote con saldo total cero y sin reservas activas.
- Registrar actor y fecha en la auditoría existente, sin modificar cantidades ni borrar movimientos.
- Mostrar quién y cuándo archivó el lote, conservando la sección Archivados.

## No objetivos

- Archivar por antigüedad o automáticamente al agotarse.
- Archivar lotes con saldo físico o reservas activas.
- Cambiar la regla vigente de reactivación cuando ingresa stock positivo.

## Restricciones

- Verificar saldo y reservas bajo transacción y bloqueo del lote.
- Exigir permiso de ajuste de lotes y clave de idempotencia.
- No ejecutar ninguna acción de archivo sobre datos productivos durante la verificación.

## Nivel de riesgo

`alto`: estado operativo de lotes, permisos y transacciones. Requiere revisión independiente y verificación.

## Criterios de aceptación

- [x] Un lote agotado y sin reservas se archiva una sola vez, con actor y fecha auditados.
- [x] Un lote con stock o reservas no se archiva y responde con conflicto, sin cambios parciales.
- [x] Solo usuarios con `stock.lots.adjust` pueden archivar.
- [x] El historial refleja el archivo y conserva sus movimientos; un ingreso posterior reactiva el lote.
- [x] El botón solo aparece en lotes agotados para usuarios autorizados.

## Plan de implementación

- [x] Servicio transaccional y ruta con idempotencia.
- [x] Auditoría y lectura de metadatos en historial.
- [x] Acción y estado en el cliente.
- [x] Revisión independiente y publicación acotada.

## Evidencia de implementación

`lot-archive-service.ts` bloquea lote y saldos, verifica reservas, cambia `activo`, registra `PlatformAuditoria` y marca la proyección dentro de la misma transacción. La ruta exige `stock.lots.adjust` e idempotencia. `HistorialLotesModal` muestra el botón solo en lotes agotados y presenta fecha y actor tras archivar. La edición antigua de lotes ya no admite cambiar `activo` y la transferencia de presentación bloquea el lote destino antes de acreditarle stock.

## Evidencia de pruebas

Unitarias servidor: 20 PASS (servicio, lifecycle e historial). Integración `platform_test_automation`: 6 PASS (archivo, auditoría, idempotencia, permiso, stock, reserva, reactivación y carrera con transferencia). Cliente: 21 PASS en las suites focalizadas. Typecheck cliente y servidor: PASS. ESLint focalizado: PASS. Revisión independiente: aprobada tras corregir la ruta antigua y la carrera de transferencia.

## Evidencia de verificación

Respaldo productivo validado en `C:\AleBet\backups\platform_prod_2026-11-04_11-07-32.dump`. Se publicaron únicamente los artefactos compilados del archivo manual y su HTML de entrada; la tarea `LOGISTICA - Server` reinició con PID nuevo y `/api/health` respondió `ok`, `db=connected`. El HTML y los dos assets nuevos respondieron HTTP 200; los seis archivos publicados coinciden por SHA256 con el candidato verificado. El script de arranque temporal se restauró byte por byte. Consulta productiva de solo lectura tras el reinicio: 93 lotes, 0 archivados y 0 auditorías de archivo; la publicación no archivó lotes automáticamente. Verify independiente: PASS sin bloqueos. No se ejecutó un archivo real de lote en producción.

## Estado e historial

- Estado actual: `verificado`.
- 2026-11-04: alcance aprobado por el usuario.
- 2026-11-04: implementación y pruebas focalizadas completas; revisión independiente aprobada y publicación local realizada.
- 2026-11-04: Verify independiente PASS; instancia productiva local comprobada.

## Bloqueos

- Ninguno.
