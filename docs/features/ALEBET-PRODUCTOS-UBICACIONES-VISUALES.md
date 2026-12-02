# Ale-Bet — ubicaciones y movimientos de stock

## Alcance

- Presentar saldos de Depósito y Acondicionado por producto y por lote con colores, texto y proporción.
- Abrir cada lote desde su tarjeta y destacar los movimientos disponibles; mantener las correcciones en un apartado separado con motivo obligatorio.
- Mantener la creación de lotes y las reglas de presentación existentes.
- Incorporar indicadores del producto abierto, filtros por ubicación y estado, y búsqueda por número de lote con saldo.

## Verificación

- Typecheck del cliente y 39 pruebas de Productos y gestión de stock: aprobados el 11/11/2026.
- Revisión independiente: aprobada para los cambios visuales y las acciones revisadas.
- La publicación local sigue pendiente: el control de alcance detectó cambios ajenos en el build del workspace y rechazó la candidata.
- Riesgo preexistente pendiente: un reintento de transferencia después de perder la respuesta utiliza una clave nueva; revisar idempotencia antes de depender de reintentos automáticos.
