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
