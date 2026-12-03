# Alta de lotes de producción desde Productos

## Flujo recuperado

Desde **Productos → Nuevo producto → Nuevo lote de producción** se abre el formulario con mes compartido y varios renglones. Cada renglón permite buscar producto y presentación, completar automáticamente su prefijo, editar el número de lote, indicar una cantidad manual y elegir Acondicionado (por defecto) o Depósito. Se revisan los renglones antes de confirmar.

Las presentaciones pueden compartir el mismo número impreso, con identidad y saldo independientes por producto. Se agregan con **Agregar renglón**; seleccionar un nombre no crea automáticamente todas sus presentaciones. No se solicita cantidad prevista.

La API existente `/api/ale-bet/productos/produccion` conserva las transacciones, auditoría, permisos e idempotencia. El acceso exige los permisos de creación y ajuste de lotes, al igual que el endpoint. La creación de productos de catálogo sigue disponible en el mismo menú.

## Regresión corregida el 03/12/2026

El formulario estaba conservado en otra rama y en un recurso publicado, pero la pantalla activa dejó de referenciarlo. Se incorpora `ProductionLots.tsx` al árbol principal y se conecta desde la pantalla actual sin reemplazar sus buscadores, métricas ni gestión de lotes. Las pruebas de pantalla ejercitan el acceso desde el botón y el envío de varios renglones; la suite de integración recuperada cubre altas, reintentos, rollback, reservas, transferencias y permisos en una base de ensayo aislada.
