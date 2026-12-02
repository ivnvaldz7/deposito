# Feature: ALEBET-ETIQUETAS-DESPACHO

## Alcance

- Generar etiquetas de despacho desde un pedido Ale-Bet confirmado.
- Proponer una cantidad según los bultos completos o parciales de cada producto,
  permitiendo que el operador la ajuste antes de imprimir.
- Abrir una hoja de impresión A4 con 2 columnas por 5 filas (10 etiquetas por
  página) y numeración correlativa.
- Permitir reimprimir desde pedidos cuyo stock ya fue descontado.

## No objetivos

- Persistir la cantidad de etiquetas ni modificar stock, lotes o pedidos.
- Reemplazar remitos, transportistas o la administración de clientes.

## Restricciones

- La impresión usa los datos actuales del cliente en el pedido.
- El contenido imprimible se escapa antes de insertarse en la vista de impresión.

## Nivel de riesgo

`estándar`

- Justificación: es una función de interfaz y de impresión; no modifica datos ni
  inventario.

## Criterios de aceptación

- [ ] Al confirmar lotes de Automation se abre el selector de etiquetas.
- [ ] La cantidad sugerida puede editarse manualmente.
- [ ] Cada hoja tiene 10 etiquetas, en 2 columnas y 5 filas.
- [ ] Cada etiqueta incluye remitente, cliente, dirección, provincia, país y
  numeración `n/total`.
- [ ] Los pedidos con “Stock descontado” permiten abrir nuevamente el selector.

## Plan de implementación

- [x] Crear el diálogo y la plantilla HTML de impresión.
- [x] Integrarlo en Automation y en la bandeja de pedidos.
- [x] Cubrir cálculo, diseño de impresión e integración con pruebas focalizadas.

## Evidencia de implementación

| Cambio | Archivo/ruta | Evidencia |
|---|---|---|
| Selector e impresión A4 | `ShippingLabelsDialog.tsx` | 2 columnas × 5 filas, numeración y contenido escapado. |
| Cierre de Automation | `AutomationPage.tsx` | El diálogo se abre luego de confirmar lotes. |
| Reimpresión | `PedidosPage.tsx` | Botón Etiquetas junto a “Stock descontado”. |

## Evidencia de pruebas

| Criterio | Test/comando | Resultado |
|---|---|---|
| Cálculo, formato e ingreso manual | `ShippingLabelsDialog.test.tsx` | OK |
| Apertura desde Automation y Pedidos | Tests focalizados de Automation/Pedidos | OK |
| Tipos y build | `typecheck`, `build:static` del cliente | OK |

## Estado e historial

- Estado actual: `en-verificación`
- Historial:
  - 2026-10-19 — Codex — creado para etiquetas de despacho.

## Bloqueos

- Ninguno.
