# Feature: Proyección de Estuches, Frascos y pendientes Esteban en Sheets

## Alcance

- Mantener la réplica outbound de inventario de Estuches y Frascos en sus solapas de Google Sheets.
- Agregar a la solapa administrada de Estuches una tabla separada de pendientes de Esteban, con pedido, entregado y pendiente por producto y mercado.
- Actualizar esa proyección tras crear un pedido a Esteban o registrar una entrega.

## No objetivos

- Convertir Sheets en fuente de verdad, editar stock desde Sheets ni sumar pendientes del proveedor al stock físico.
- Cambiar la tabla protegida de Frascos ni sus fórmulas.

## Restricciones

- PostgreSQL e inventario local son la única fuente de verdad; Sheets es una proyección outbound.
- Las entregas de Esteban siguen ingresando stock exclusivamente desde Actas.
- Una falla de Sheets no revierte ni falla la operación de proveedor ya confirmada en base de datos.

## Nivel de riesgo

`alto`: integración externa y proyección operativa de inventario.

## Criterios de aceptación

- [ ] ESTUCHES conserva sus bloques de stock por mercado y suma una tabla independiente de pendientes Esteban.
- [ ] La tabla identifica referencia, fecha, artículo, mercado, pedido, entregado y pendiente.
- [ ] Crear pedidos y registrar entregas de Esteban dispara una actualización no bloqueante de Sheets.
- [ ] FRASCO continúa reflejando el inventario sin reemplazar las fórmulas protegidas.

## Estado e historial

- Estado actual: `en-construcción`.
- 2026-11-05 — Codex — alcance solicitado por el usuario; se confirma que la proyección de stock existente se extiende con pendientes del proveedor.

## Bloqueos

- Ninguno.
