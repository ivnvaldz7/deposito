# Búsqueda aproximada unificada

## Estado

Verificado localmente: tipos de cliente y servidor, y pruebas focalizadas de
inventario, paleta de comandos, métricas, movimientos y pendientes.

## Objetivo

Cada buscador operativo debe responder mientras se escribe, sin exigir tildes,
mayúsculas, guiones, barras ni espacios idénticos. Las coincidencias directas se
mantienen primero y se añaden coincidencias por error pequeño de tipeo.

## Alcance

- Catálogos, inventarios, actas, ZEROX, clientes, transportistas y selectores.
- Búsqueda de productos de Ale-Bet que se resuelve en el servidor.
- No altera identificadores, filtros de fecha/estado ni datos de negocio.

## Regla

El texto se normaliza quitando diacríticos y separadores. Al buscar varias
palabras, todas deben aparecer en una coincidencia directa; si no, se ofrece un
ranking tolerante a errores de tipeo. Las coincidencias directas siempre
preceden a las aproximadas.
