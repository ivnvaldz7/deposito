# Depósito — acta con varios lotes de droga

## Alcance

- Cargar varios renglones de materia prima en una misma acta, cada uno con producto, lote, vencimiento y cantidad.
- Reconocer el lote existente antes de registrar cada renglón y mostrar su vencimiento.
- Completar y bloquear el vencimiento del lote existente para sumar la cantidad al mismo registro de inventario.
- Mantener un movimiento auditable por renglón y aplicar todos los saldos en una transacción.
- Reintentos de la misma acta reutilizan una clave de operación y no duplican el stock.
- Conservar los lotes reales agotados con saldo cero para no perder su vencimiento al reintegrar una orden o recibir otra partida.

## No objetivos

- Cambiar el vencimiento histórico de un lote ni fusionar lotes con fechas distintas.
- Cambiar la fecha de un lote histórico automáticamente.

## Restricciones

- El lote VITAMINA B1 606161 tiene 50 kg y vencimiento 29/02/2028 en producción. El usuario confirmó febrero de 2028 como correcto.
- La consulta es de solo lectura; ningún stock se modifica hasta confirmar el ingreso.
- La validación transaccional del servidor sigue siendo la fuente de verdad.

## Nivel de riesgo

`alto`: inventario y trazabilidad. Requiere pruebas focalizadas y revisión independiente.

## Criterios de aceptación

- Una entrega de 20 kg para un lote existente y 80 kg para otro crea una acta con dos renglones y dos movimientos.
- Al ingresar producto y lote existentes, se muestra el vencimiento guardado y se completan y bloquean mes y año.
- Un renglón del mismo producto, lote y vencimiento incrementa la cantidad del lote existente y conserva su ID.
- Cambiar producto o lote limpia el vencimiento autocompletado para no heredarlo en otro renglón.
- Todos los renglones se aplican juntos o ninguno; el saldo del depósito refleja la suma correspondiente.
- El servidor rechaza cantidades con más de tres decimales y reproduce la respuesta de un reintento sin volver a sumar.
- La ruta anterior de ingreso individual rechaza drogas con un mensaje de actualización; la nueva ruta exige una clave de operación.

## Plan de implementación

- Añadir consulta de solo lectura por producto y lote normalizado.
- Construir carga de varios renglones de droga y etiquetas de cuarentena por renglón.
- Aplicar el acta y todos sus saldos en una transacción, con bloqueo determinista de lotes.
- Probar lookup, fecha bloqueada, vencimiento no heredado, ingreso mixto y rollback.
- Probar clave de operación, precisión y preservación del vencimiento de lotes reales agotados.

## Decisión de negocio confirmada

- Un mismo producto y número de lote del proveedor no puede tener dos vencimientos válidos. Si difieren, hay un dato que corregir; el ingreso se rechaza sin alterar el stock.
- Los 20 kg y 80 kg de una misma entrega se cargan en dos renglones de una sola acta cuando corresponden a lotes distintos. Si ambos pertenecen al mismo lote, se suman a su saldo único y usan el vencimiento registrado.

## Verificación y publicación pendientes

- Lectura de producción del 11/11/2026: cero lotes reales con saldo positivo y vencimiento nulo; no hay una reconciliación puntual pendiente en el estado actual.
- Rollback comprobado el 11/11/2026 contra `platform_prod_restore_test`: el segundo renglón con el mismo lote y vencimiento distinto provocó conflicto; usuario, producto, acta, dos items, movimiento y lote creados dentro de la transacción quedaron ausentes después de la falla.
- El reinicio supervisado posterior incorporó las rutas del servidor; el 02/12/2026 la ruta de consulta de lote existente respondió 401 sin credenciales, confirmando que está montada y protegida. El flujo autenticado queda para comprobación visual operativa.

## Incidente en producción — 11/11/2026

- El usuario autorizó publicar directamente el cliente completo. Se publicó, pero el servidor activo conserva la versión anterior.
- Evidencia: `GET /api/deposito/ingresos/lote-existente` y `POST /api/deposito/ingresos/drogas` devuelven 404; la pantalla informa error y no puede registrar el ingreso. No asumir que se haya registrado ningún ingreso sin comprobar Actas y Movimientos.
- La consola muestra además un 401 en una ruta de Ale-Bet y un `TypeError` en `App`; no se ha determinado su causa ni su relación con este incidente.
- Se compiló un servidor candidato en `.tmp/drug-ingress-release`; las diferencias para esta corrección se concentran en `deposito/routes/ingresos.js`, `deposito/services/droga-inventory-service.js` y `deposito/services/orden-stock-service.js`.
- Pendiente: preparar y verificar una activación selectiva de esos archivos con respaldo y recuperación, y reiniciar la tarea supervisada desde un contexto elevado. Esta sesión no tiene permisos de administrador. El reinicio simple no instala las rutas y el procedimiento `deploy-prod.ps1` además ejecuta migraciones y compila todo el workspace, por lo que no se ejecutó para este incidente.

### Preparación de la reparación

- Corregido y publicado el error del atajo global que intentaba leer `key.toLowerCase()` en eventos sin tecla; 8 pruebas de AppLayout aprobadas. La comparación de recursos normalizados detectó únicamente el cambio previsto en App de Depósito.
- La base productiva contiene `platform.idempotency_records` y su índice único. La prueba focalizada del servidor pasó 48 casos. Una prueba en `platform_prod_restore_test` confirmó la compatibilidad de idempotencia y su respuesta JSON.
- Preparado `scripts/windows/activate-drug-ingress.ps1`, con revisión independiente, verificación de hashes, identidad del proceso y tarea, respaldo, reinicio supervisado y recuperación de archivos ante fallas. Su guard confirma que esta sesión no está elevada y no modificó el servidor.
- Pendiente ejecutar el script como administrador y comprobar el formulario autenticado. El 401 de `/api/ale-bet/pedidos/bandeja` sigue sin diagnóstico; una captura por sí sola no permite distinguir una sesión vencida de otro problema de autenticación.

### Resolución posterior

- 2026-12-02 — El servidor ya responde en producción local con health 200 y DB conectada; la tarea supervisada está `Running`. Se verificó `GET /api/deposito/ingresos/lote-existente` como ruta protegida (401 sin credenciales). Esto actualiza la evidencia de publicación anterior; no se ejecutaron escrituras de inventario.

## Mejora de interfaz publicada — 2026-12-02

- Después de agregar un renglón de droga, el foco va al selector de producto del siguiente renglón para continuar el flujo de teclado.
- Los botones de tipo de empaque quedan alineados; los mercados se distribuyen en una grilla uniforme con estilo neutral y sin colores de banderas.
- La tarjeta moderna de último ingreso muestra producto, fecha, mercado, lote y cantidad, debajo de `Registrar ingreso` y `Cancelar`.
- `ActaNuevaPage.test.tsx`: 30/30 PASS; typecheck cliente y build estático: PASS; revisión independiente: APPROVED.
- Publicación `client-publish.mjs --all --apply`: PASS; preflight posterior `--none` sin diferencias; asset `ActaNuevaPage-C5TlQJ4o.js` HTTP 200; servicio supervisado `Running`; health 200 y DB conectada.
