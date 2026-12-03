# Publicación aislada del cliente de Depósito

## Alcance

- Registrar por qué se sustituyó el dashboard productivo al publicar Proveedores.
- Verificar los artefactos de cada ruta antes de reemplazar el cliente servido.
- Conservar la paleta y disposición aprobadas del dashboard como contrato de regresión.

## No objetivos

- Modificar inventario, base de datos, API o Google Sheets.
- Rediseñar las pantallas existentes.

## Restricciones

- La instancia productiva local usa `apps/platform/client/dist`.
- El árbol de trabajo contiene cambios de otras secciones; no se deben descartar ni publicar implícitamente.
- No hacer commit ni push.

## Causa confirmada

El cliente usa rutas con carga diferida, pero `vite build` reemplaza el directorio `dist` completo. Se publicó desde un árbol cuyo `DashboardPage.tsx` y `index.css` no coincidían con los artefactos activos. Los tests funcionales del dashboard pasaban porque no comprobaban su jerarquía visual ni la paleta. La revisión histórica seleccionó después dos versiones equivocadas, lo que amplificó el problema.

## Criterios de aceptación

- Una compilación de prueba no reemplaza `dist`.
- La comparación de manifiestos identifica los artefactos modificados por ruta y bloquea cambios ajenos a la sección declarada. Un inventario SHA detecta también altas, cambios y bajas de todos los archivos de `public/`, que Vite excluye del manifiesto.
- La publicación conserva los artefactos previos hasta que el nuevo HTML esté listo.
- Se verifica el dashboard y la paleta servidos.

## Procedimiento

1. Ejecutar `npm --workspace @platform/client run typecheck` y `npm --workspace @platform/client run build:static`. La salida queda en `.tmp/client-release-candidate`; `dist` no se modifica.
2. Inspeccionar el alcance: `node scripts/client-publish.mjs --allow src/modules/deposito/pages/EstebanPage.tsx`. Se pueden repetir argumentos `--allow` para los módulos previstos.
3. Si aparece `estilos globales (index.css)`, revisar el impacto en todas las secciones y repetir con `--allow-shared-styles` solo si ese cambio es intencional.
4. Tras verificar la lista de artefactos, repetir el mismo comando con `--apply`. La publicación copia recursos con nombre versionado, conserva los anteriores y respalda HTML, manifiesto y recursos públicos antes de activarlos. Los cambios en `public/` requieren una publicación integral explícita (`--all`).
5. `scripts/windows/deploy-prod.ps1` y `restart-prod.ps1` verifican por defecto `--none`: si el cliente cambió, abortan sin publicarlo. Para una sección, usar `-ClientAllow 'src/modules/deposito/pages/EstebanPage.tsx'`; para una publicación integral deliberada, `-AllowFullClient`.

Un cambio en la pantalla de Proveedores que cambie `DashboardPage.tsx`, otra página o la paleta global se bloquea antes de tocar `dist`. Para la entrada y el enrutador se ignoran solo los nombres versionados de recursos; cualquier otro cambio de código o HTML compartido también se bloquea. Las rutas siguen compartiendo entrada, navegación y tema global; un cambio de éstos debe revisarse como cambio transversal.

## Evidencia

- La compilación candidata y la versión viva coincidieron byte por byte en 112 archivos antes de registrar el manifiesto inicial.
- El comparador bloquea Dashboard, estilos globales, código compartido, otra aplicación y recursos públicos cuando solo se declara Esteban; nueve pruebas automatizadas pasan, incluidas activación integral y reversión ante fallas antes y después de activar el HTML.
- TypeScript del cliente y build candidato pasan.
- La inspección real con el manifiesto inicial informa `Artefactos modificados: ninguno`.

## Estado

Implementado; pendiente revisión operativa del próximo cambio de sección real.

## Movimientos identificados por categoría (03/12/2026)

Los movimientos recientes muestran la leyenda en mayúsculas con el orden TIPO | NOMBRE | PRESENTACIÓN, tanto en escritorio como en celular: por ejemplo, `ESTUCHE OLIVITASAN PLUS 500 ML` o `FRASCO MARRÓN 500 ML`. Las drogas muestran solo su nombre, sin el prefijo DROGA (por ejemplo, `TWEEN` o `VITAMINA E`). La categoría proviene de la API y la presentación ya forma parte del nombre registrado; las cantidades del historial se conservan.
