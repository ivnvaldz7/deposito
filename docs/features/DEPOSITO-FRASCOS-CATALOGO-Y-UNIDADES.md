# Depósito — Frascos: catálogo, códigos y unidades

**Estado:** verificado localmente  
**Fecha:** 2026-10-26

## Objetivo

Corregir la carga de frascos para que queden disponibles en el selector de
productos por su nombre y separar los datos de catálogo del conteo físico. El
stock mínimo de frascos se configura y se evalúa en unidades, no en cajas.

## Alcance

- El catálogo conserva el contenido nominal del envase en `volumen` +
  `unidad` (por ejemplo, `500 ML`, `1 L` o `35 GR`). No define el empaque.
- El inventario de frascos contiene `unidadesPorCaja`, `cantidadCajas`,
  `unidadesSueltas` y el `total` físico, con la invariante
  `total = cajas × unidadesPorCaja + unidadesSueltas`.
- La hoja de Frascos permite editar ese conteo directamente; los frascos
  creados allí también crean su producto de catálogo para que sean
  seleccionables por nombre.
- Los frascos activos pueden incorporar o corregir su código ENV desde la
  edición del catálogo, manteniendo la unicidad global del código y auditoría.
- El selector de productos ignora tildes al buscar por nombre.
- Las vistas y alertas de frascos comparan el total de unidades contra el
  stock mínimo.
- El listado de frascos conserva visibles los registros históricos que aún no
  tienen producto de catálogo asociado.

## Salvaguardas

- No se modifica el stock físico. Una migración convierte una sola vez los
  mínimos existentes de cajas a unidades, usando las unidades por caja de cada
  frasco para conservar el mismo umbral operativo.
- Al cambiar las unidades por caja se conserva el total físico y se recalculan
  cajas y sueltas. Cuando se informa un conteo físico nuevo, éste prevalece.
- La migración hace explícitos los restos existentes sin modificar el total. El
  contenido nominal sólo se completa automáticamente cuando aparece sin
  ambigüedad en el nombre del producto.
- Los códigos ENV siguen siendo únicos a nivel de catálogo.

## Verificación

- Pruebas focalizadas de catálogo y frascos del servidor.
- Pruebas de selector, catálogo y página de frascos del cliente.
- Typecheck de cliente y servidor.
