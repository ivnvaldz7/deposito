# Depósito — corrección de lote en actas

## Corrección puntual del 11/11/2026

- El usuario confirmó el ingreso del 04/11/2026 de HIERRO CITRATO, 50 kg, lote ingresado `260102`, cuyo lote correcto es `526004`; confirmó registrar la operación como Administrador.
- Ambos registros tenían vencimiento marzo de 2030; se comprobó ausencia de otros movimientos para el lote `260102` y saldo previo de 50 kg en ese lote y 125 kg en `526004`.
- Se respaldó la base en `C:\AleBet\backups\correccion-hierro-f96da972094046d6a8c58cdafc6ef270\platform_prod_2026-11-11_13-27-02.dump` y se validó el formato mediante `pg_restore --list`.
- La transacción conservó el movimiento original, actualizó el lote del acta y registró dos movimientos compensatorios de −50 y +50 kg asociados al ítem y al usuario Administrador, con motivo.
- Resultado verificado en producción: `260102` con 0 kg, `526004` con 175 kg, total de HIERRO CITRATO sin cambios y acta con lote `526004`.
- La operación fue revisada independientemente y ensayada contra `platform_prod_restore_test`, con validación de doble ejecución y rollback.

## Pendiente de diseño

- La operación puntual no implementa todavía una acción reutilizable para corregir lotes desde Actas. Debe definirse y probarse el tratamiento de consumos o movimientos posteriores antes de ofrecer esa función general.
