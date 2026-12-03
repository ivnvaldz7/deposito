# Ajustes móviles de navegación, stock y vencimientos

## Alcance

- Menú Más de Depósito con la presentación de Logística: tarjeta flotante, dos columnas, espaciados y botón Cambiar módulo completo. Conservar rutas, permisos y cierre de sesión.
- Predictivo de productos/lotes en Productos y Stock: nombre, unidades totales, Depósito, Acondicionado y lotes con saldo. Eliminar el selector Estado redundante de Productos.
- Ingreso MM/AA para vencimientos de lotes y MP: convertir al contrato existente al guardar (fin de mes UTC en AleBet, YYYY-MM en ingresos de MP). No cambiar fechas fiscales, de movimiento o de producción.
- Botones de operaciones de stock en verde: acciones principales llenas y secundarias delineadas según referencias.
- Publicación únicamente del cliente, con comprobación de alcance y respaldo. Sin operaciones sobre stock/datos productivos, servidor, autenticación, permisos o migraciones.

## Riesgo y verificación

- Riesgo alto por conversión de fechas de lote; revisión independiente y pruebas focalizadas de comportamiento.
- Probar formato inválido, bisiestos, búsqueda y selección con teclado/táctil, filtros por ubicación, navegación y conservación de contratos.
- Capturar interfaz móvil en entorno local aislado; verificar recursos servidos después de publicar.

## Estado

- Implementado y publicado en la instancia local el 2026-11-18. Referencias: seis capturas aportadas por el usuario.
- Baseline fuente y build anterior preservados en `.tmp/mobile-ui-20261118` y `.tmp/mobile-ui-before-build`; baseline idéntica a los artefactos activos.
- 93 pruebas focalizadas aprobadas y lint focalizado sin errores. Revisión independiente aprobada; la comprobación completa de TypeScript conserva nueve errores preexistentes, sin diagnósticos nuevos frente al baseline.
- Interfaz y conversiones verificadas con datos simulados en vista móvil. Tras la publicación se verificaron el HTML y los recursos de las páginas modificadas contra el candidato, y el servicio productivo permaneció activo.
- Refresco publicado el 2026-12-03: la instancia servía el módulo Ale-Bet de Productos bajo una URL con caché inmutable que podía conservar una copia antigua en móviles. Se agregó un alias con hash del contenido y se actualizó el import map; la página y el módulo responden HTTP 200 y el hash servido coincide con el archivo publicado. No se reinició el servidor.

## Productos móvil: diseño compacto aprobado el 03/12/2026

En pantallas de hasta 767 px se usan tarjetas compactas con nombre completo, cantidad de lotes activos y stock en Depósito y Acondicionado. Se retiraron de esa vista el resumen superior, las barras y referencias de distribución, el filtro de ubicación y el total de la tarjeta. La búsqueda por producto/lote y el historial siguen disponibles; un filtro elegido antes en escritorio no limita silenciosamente la lista móvil.

El único botón de administración de cada tarjeta es **Gestionar**. Abre la gestión de lotes existente y, para quienes pueden editar el catálogo, incorpora los campos de nombre y stock mínimo en el mismo panel. Un usuario con permiso de stock conserva solo las operaciones de lotes; un usuario sin permisos de gestión puede consultar y desplegar los lotes. Se reutilizan los contratos existentes de actualización y stock. La tabla y los controles de escritorio se conservan.

Verificación de implementación: 48 pruebas focales aprobadas entre Productos y el panel de gestión, incluidas búsqueda móvil, ausencia de controles retirados, edición desde Gestionar y separación por permisos. La publicación del cliente se comprueba mediante el import map y los recursos servidos; esto no sustituye la confirmación visual en el teléfono del usuario.
