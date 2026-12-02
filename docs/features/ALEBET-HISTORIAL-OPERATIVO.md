# Feature: Historial operativo de pedidos Ale-Bet

> Antes de trabajar esta funcionalidad, leer este documento, `.agents/current.md` y la guía del rol aplicable.

## Alcance

- Simplificar la tabla del historial y mostrar el usuario que registró el pedido.
- Abrir el detalle de cada pedido en un modal accesible.
- Exportar un Excel agrupado por cliente, con tarjetas por pedido y sus productos y cantidades.
- Retirar el selector de estados obsoleto del historial.

## No objetivos

- No cambiar el flujo ni los estados operativos de los pedidos.
- No modificar stock, reservas ni permisos.

## Restricciones

- Mantener el alcance de visibilidad de los vendedores en el servidor.
- Las fechas y cantidades del Excel deben conservar sus tipos nativos.

## Nivel de riesgo

`estándar`

- Justificación: cambio de presentación y de contrato de lectura/exportación, sin transacciones ni mutaciones de inventario.
- Riesgo alto requiere Reviewer independiente y Verify.

## Criterios de aceptación

- [x] La tabla muestra cliente, pedido, fecha, usuario y estado actual, sin filtros por estado ni columnas de vendedor, armador o ítems.
- [x] Al seleccionar una fila se ve el detalle del pedido y las cantidades por producto.
- [x] El Excel agrupa por cliente y contiene una tarjeta por pedido con fecha, productos y cantidades.

## Plan de implementación

- [x] Ajustar contrato y consulta del historial.
- [x] Actualizar interfaz, modal y exportación filtrada.
- [x] Cubrir el comportamiento con pruebas focalizadas.

## Evidencia de implementación

| Cambio | Archivo/ruta | Evidencia |
|---|---|---|
| Tabla, modal y filtros | `apps/platform/client/src/modules/ale-bet/pages/HistorialPage.tsx` | Filas seleccionables, modal con productos/cantidades y sin selector de estado. |
| Contrato de historial | `apps/platform/server/src/routes/ale-bet/historial.ts` | Usuario resuelto desde el pedido o su auditoría de automatización. |
| Excel por tarjetas | `apps/platform/server/src/routes/ale-bet/historial.ts` | Bloques por cliente y tarjeta por pedido con fecha tipada y cantidades numéricas. |

## Evidencia de pruebas

| Criterio | Test/comando | Resultado |
|---|---|---|
| Interfaz y modal | `npm --workspace @platform/client run test -- src/modules/ale-bet/pages/__tests__/HistorialPage.test.tsx` | 5 passed. |
| API y exportación | `npm --workspace @platform/server run test -- src/routes/ale-bet/__tests__/historial.test.ts` | 16 passed. |
| Tipos | `npm --workspace @platform/client run typecheck` y `npm --workspace @platform/server run typecheck` | OK. |

## Evidencia de verificación

| Verificación | Evidencia | Resultado |
|---|---|---|
| Compilación estática cliente | `npm --workspace @platform/client run build:static` | OK. |
| Compilación servidor | `npm --workspace @platform/server run build` | OK. |

## Estado e historial

- Estado actual: `en-verificación`
- Historial:
  - 2026-10-23 — Codex — creado para el rediseño operativo solicitado.
  - 2026-10-23 — Codex — implementación y pruebas focalizadas completadas.

## Bloqueos

- Ninguno.
