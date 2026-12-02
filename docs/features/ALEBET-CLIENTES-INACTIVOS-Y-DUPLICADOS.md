# Clientes inactivos y duplicados

El listado operativo de clientes continúa devolviendo solo activos por defecto; la pantalla de administración solicita también inactivos y permite filtrar y reactivar con confirmación. La creación, edición e importación comprueban nombres normalizados y CUIT de once dígitos, incluidos registros inactivos. Los duplicados preexistentes no se fusionan ni se eliminan; una edición que mantiene nombre y CUIT no queda bloqueada por ellos.

Diagnóstico de producción, 12/11/2026: DISTRIBUIDORA CAÑUELAS está validada, inactiva y tiene un pedido. Hay dos fichas activas DOMVIL S.A. y DOMVIL S.A. INTEGRACION; su identidad y tratamiento requieren revisión antes de fusionarlas. No se modificaron datos.

Verificación: pruebas de Clientes y Nuevo pedido, contratos HTTP de clientes y compilación de cliente y servidor. La activación requiere privilegios administrativos y reinicio controlado del servidor; la versión preparada verifica hashes y conserva respaldo.

La comprobación preventiva de nombres y CUIT se realiza a nivel de aplicación y no garantiza exclusión ante creaciones simultáneas; el índice único existente de nombre exacto sigue vigente.
