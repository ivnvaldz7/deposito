# Entorno de pruebas del depósito

Abrir **http://127.0.0.1:3200** en la PC del depósito. La marca **PRUEBAS** permanece visible al navegar. El acceso local usa las cuentas copiadas al preparar la base. Los pedidos y cambios quedan guardados entre sesiones. La base es una foto del 19 de noviembre de 2026 y evoluciona por separado.

## Qué versión se está probando

La selección está en `C:\AleBet\staging\config\active.json`. Inicialmente, `busqueda-lista` contiene el cliente completo con la búsqueda de Automation corregida y `baseline` es el servidor copiado de producción. También se conserva el cliente original en la versión `baseline`. Cada versión tiene un inventario de archivos y sus huellas SHA-256. La aplicación accede a PostgreSQL por el puerto 5445 con claves propias. Las sesiones, Google Sheets, la impresora Brother y el inicio con Google están separados o desactivados en pruebas.

## Preparar una mejora

1. Editar la copia de trabajo en `C:\AleBet\staging\workspace`. Allí están las fuentes y dependencias locales. Para compilar el cliente, ejecutar desde esa carpeta `npm --workspace @platform/client run build:static`. La salida está en `.tmp\client-release-candidate`. El archivo de utilidades de Tailwind en el workspace conserva las clases del cliente publicado.
2. Para una corrección de una pantalla existente, empaquetar el resultado con un nombre nuevo. Desde el repositorio, ejecutar `node scripts/staging/client-candidate.mjs "C:\AleBet\staging\workspace\.tmp\client-release-candidate" NOMBRE busqueda-lista RUTA_FUENTE_DE_LA_PANTALLA`. Este control se detiene si se agregan rutas o cambian dependencias compartidas. Las funcionalidades que requieran esos cambios necesitan una revisión explícita de los archivos adicionales. Para un cambio de servidor preparar una nueva versión de backend y probar sus migraciones únicamente sobre la base de ensayo.
3. Seleccionar la versión usando `node scripts/staging/select-release.mjs NOMBRE baseline`. El supervisor recarga la web y la API. Comprobar el flujo en el navegador y consultar `http://127.0.0.1:3200/api/health`. Para volver al cliente y servidor iniciales usar `node scripts/staging/select-release.mjs baseline baseline`. El cambio de versión conserva los datos de ensayo.
4. Registrar los identificadores y las huellas de la versión aprobada. Para llevarla a producción usar el procedimiento de publicación local con el artefacto probado, el respaldo y la revisión correspondientes. La selección de pruebas solo actúa en `C:\AleBet\staging`.

## Arranque y evidencia

El supervisor se inicia al entrar a Windows con el usuario del depósito. También puede iniciarse mediante `pwsh -NoProfile -File C:\AleBet\staging\ops\start.ps1`. Los logs se guardan en `C:\AleBet\staging\logs`. La copia inicial de la base de datos está en `C:\AleBet\staging\postgres\baseline.dump`.

Se comprobó la compilación del cliente candidato contra sus 117 archivos servibles. Se hizo una prueba de login local, catálogo, consulta de pedidos de estuches y confirmación de un pedido de ensayo con un lote que pasó de dos unidades a una. El script `scripts/staging/smoke-order.mjs` repite el ensayo y deja un pedido identificado en esta base.
