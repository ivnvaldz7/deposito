# Feature: Búsqueda y auditoría completa del historial de lotes

> Solicitud del usuario con capturas del historial de lotes. Las capturas son evidencia visual, no fuente de reglas de negocio.

## Alcance

- Permitir buscar un número de lote sin elegir producto y mostrar los lotes con ese número en todos los productos.
- Mantener el filtro opcional por producto y estado.
- Mostrar el historial íntegro de movimientos por lote, sin truncarlo a diez.
- Diferenciar en la UI salidas de pedidos y devoluciones; en una devolución mostrar pedido, cliente y motivo de cancelación cuando estén registrados.
- Agregar un botón junto al total de cada lote para abrir un modal con los movimientos en orden FECHA, TIPO, CANTIDAD, SALDO y copiarlos como texto tabulado.
- Alinear el resumen TOTAL/DEP/ACOND en la cabecera de la card y mostrar movimiento animado durante las búsquedas iniciales y posteriores.

## No objetivos

- Modificar cantidades, pedidos, reservas, reglas de stock o la auditoría histórica.
- Inventar motivos o reetiquetar ajustes como devoluciones.
- Cambiar permisos de lectura o archivo de lotes.

## Restricciones

- Los endpoints son de solo lectura y mantienen `stock.history.read`; los lotes archivados requieren el permiso existente.
- El saldo posterior sigue derivándose de saldos reales y el ledger existente en orden cronológico inverso.
- Una devolución solo se rotula como tal si el tipo persistido es `DEVOLUCION_PEDIDO`.
- Búsqueda global exige al menos dos caracteres y no modifica el stock.

## Nivel de riesgo

`alto`

- Justificación: presentación de auditoría de stock y lectura de movimientos. Requiere revisión independiente y Verify.

## Criterios de aceptación

- [x] Buscar lote sin producto devuelve todas las coincidencias con su producto y movimientos.
- [x] La exportación/copia presenta FECHA, TIPO, CANTIDAD, SALDO en ese orden.
- [x] `DEVOLUCION_PEDIDO` se presenta como devolución y muestra el motivo de cancelación asociado cuando existe.
- [x] Cada tarjeta muestra todos los movimientos del lote.
- [x] Se preservan filtros de estado, permisos, balances por ubicación y acciones de archivo.
- [x] TOTAL/DEP/ACOND quedan alineados en la cabecera.
- [x] La carga de resultados muestra animación y conserva los resultados en caché al actualizar.

## Plan de implementación

- [x] Crear una consulta global de solo lectura y reutilizar el formateo/ledger del historial por producto.
- [x] Actualizar la tarjeta y agregar modal accesible con copia TSV.
- [x] Cubrir búsqueda multi-producto, más de diez movimientos, devolución auditada, permisos y UI.
- [x] Revisión independiente, Verify y publicación local.

## Evidencia de implementación

Implementado en `productos.ts`, `HistorialLotesModal.tsx`, `use-productos.ts` y `api.ts`. Se agregó `GET /api/ale-bet/productos/lotes/historial?numero=...`; la ruta mantiene los permisos actuales y requiere dos caracteres como mínimo. La card ya no corta la lista a diez. La devolución incluye el pedido, cliente y motivo de cancelación si está registrado. El modal entrega texto TSV con las columnas solicitadas. Seguimiento visual: resumen de stock con grilla, alineación derecha y cifras tabulares; estado de carga con spinner y skeleton animado, además de indicador de actualización que mantiene visibles los datos ya cargados.

## Evidencia de pruebas

2026-12-01 — `lot-archive.test.ts`: 7/7; `HistorialLotesModal.test.tsx`: 7/7; typecheck de server y client: PASS; builds integral y estático: PASS. Revisión independiente de la mejora visual: APPROVED.

## Evidencia de verificación

Revisión independiente: APPROVED, sin hallazgos bloqueantes. Publicación integral inicial ejecutada por el usuario con `restart-prod.ps1 -AllowFullClient`; la mejora visual posterior fue aplicada por `client-publish.mjs --all --apply`. Verify posterior: tarea `LOGISTICA - Server` en ejecución, health HTTP 200, DB conectada, endpoint global de historial montado y protegido (401 sin autenticación), assets del cliente con HTTP 200 y preflight `--none` confirma que el cliente servido coincide con la candidata.

## Estado e historial

- Estado actual: `verificado`
- Historial:
  - 2026-12-01 — Builder — alcance aprobado explícitamente por el usuario; el caso de Veterinaria Hernández se consultó en producción solo lectura.

## Bloqueos

- Ninguno.
