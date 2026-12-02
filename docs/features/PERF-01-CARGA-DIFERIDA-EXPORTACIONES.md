# Feature: PERF-01 — Carga diferida de exportaciones

## Alcance

- Evitar que la librería `exceljs` forme parte de la carga inicial de la pantalla de ventas.
- Cargar el generador de Excel únicamente cuando la persona solicita la exportación.
- Conservar el archivo descargado, los mensajes y los estados actuales de la interfaz.
- Separar la bandeja operativa de pedidos del listado general, con una respuesta mínima y paginada.

## No objetivos

- No modificar el cálculo de ventas, los datos consultados ni los contratos de API.
- No cambiar el formato del libro Excel.
- No modificar inventario, la máquina de estados de pedidos ni configuración de despliegue.

## Restricciones

- TypeScript estricto, sin `any`, `as unknown` ni `@ts-ignore`.
- Preservar cambios ajenos del workspace.

## Nivel de riesgo

`estándar`

- Justificación: optimiza consultas y carga de frontend sin modificar datos ni reglas de negocio.

## Criterios de aceptación

- [x] `exceljs` no se importa de forma estática desde `VentasPage`.
- [x] La exportación mensual y anual conserva la descarga y los mensajes de éxito/error.
- [x] Las pruebas focalizadas y el build del cliente validan la carga diferida.
- [x] La bandeja usa una ruta paginada de 50 pedidos que no modifica el listado completo usado por edición y detalle.
- [x] La bandeja conserva sus permisos, orden operativo, etiquetas y acceso a todos los pedidos mediante “Cargar más pedidos”.

## Plan de implementación

- [x] Sustituir la importación estática por una importación dinámica al exportar.
- [x] Confirmar con las pruebas existentes que el módulo cargado bajo demanda conserva el flujo de exportación.
- [x] Ejecutar pruebas focalizadas, typecheck y build del cliente.
- [x] Crear una proyección de bandeja mínima y cursorizada en el servidor.
- [x] Consumirla mediante una consulta infinita y agregar la carga de la siguiente página.

## Evidencia de implementación

| Cambio | Archivo/ruta | Evidencia |
|---|---|---|
| Importación dinámica | `apps/platform/client/src/modules/ale-bet/pages/VentasPage.tsx` | `ventas-excel` se importa dentro de `handleExportExcel`, tras activar el estado de generación. |
| Bandeja cursorizada | `apps/platform/server/src/routes/ale-bet/pedidos.ts` | `GET /pedidos/bandeja` conserva la visibilidad por rol, selecciona sólo los campos de la card y devuelve hasta 50 elementos más cursor. |
| Carga incremental | `apps/platform/client/src/modules/ale-bet/queries/use-pedidos.ts`, `apps/platform/client/src/modules/ale-bet/pages/PedidosPage.tsx` | React Query conserva las páginas ya vistas y habilita “Cargar más pedidos” sólo cuando existe cursor. |

## Evidencia de pruebas

| Criterio | Test/comando | Resultado |
|---|---|---|
| Exportación mensual/anual | `npm --workspace @platform/client run test -- src/modules/ale-bet/pages/__tests__/VentasPage.test.tsx src/modules/ale-bet/lib/__tests__/ventas-excel.test.ts` | PASS — 31 tests. |
| Tipos | `npm --workspace @platform/client run typecheck` | PASS. |
| Bundle productivo | `npm --workspace @platform/client run build` | PASS — `VentasPage` queda en 13.13 kB y `ventas-excel` en un chunk diferido de 937.38 kB. |
| Bandeja frontend | `npm --workspace @platform/client run test -- src/modules/ale-bet/pages/__tests__/PedidosPage.test.tsx` | PASS — 21 tests, incluido cargar una segunda página sin reemplazar la primera. |
| Bandeja y permisos server | `npm --workspace @platform/server run test -- src/__tests__/ale-bet.test.ts src/routes/ale-bet/__tests__/pedidos-permissions-contract.test.ts` | PASS — 46 tests, incluido cursor, proyección y permiso `pedidos.read`. |
| Tipos server | `npm --workspace @platform/server run typecheck` | PASS. |

## Estado e historial

- Estado actual: `verificado`
- Historial:
  - 2026-10-19 — Codex — creado para reducir el bundle inicial de ventas.
  - 2026-10-19 — Codex — carga diferida implementada y validada con pruebas, typecheck y build.
  - 2026-10-19 — Codex — bandeja de pedidos separada, paginada y validada sin alterar edición ni detalle.

## Bloqueos

- Ninguno.
