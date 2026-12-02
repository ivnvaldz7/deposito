# Cajas de embalaje y órdenes multiinsumo por lote

> Retirada de esta versión por solicitud explícita del usuario el 02/12/2026. Se eliminaron navegación, ruta cliente y montaje API; se conservan tablas, migraciones y registros. La documentación siguiente conserva la historia de implementación. Retiro publicado y verificado con el paquete de consolidación, PID 19792.

## Alcance

- Administrar cajas de cartón como inventario separado de `InventarioFrasco`, asociadas a un producto terminado de Ale-Bet, con código, nombre, capacidad entera y estado.
- Registrar ingresos y ajustes de stock de cajas con usuario, fecha, motivo, saldo previo y nuevo.
- Configurar recetas por producto terminado: unidades por lote, frasco, etiqueta, estuche y caja de embalaje. Se podrán mantener varias configuraciones para un producto si usa distintos SKUs de caja; el encargado elige la configuración en cada orden.
- Crear órdenes operativas de Depósito en modo `POR_LOTE` o `MANUAL`. Producción sigue avisando verbalmente; no se crean solicitudes digitales para Producción.
- Calcular cantidades de forma server-side, permitir ajuste controlado con motivo y auditoría, revisar existencias y confirmar en una única transacción sin reservas ni entregas parciales.
- Mantener intacto el flujo legacy de órdenes mientras se incorpora esta funcionalidad aditiva.

## No objetivos

- Sembrar cantidades iniciales, capacidades, recetas o asociaciones reales.
- Fórmulas químicas, drogas, notificaciones a Producción, reservas o entregas parciales.
- Modificar stock de producto terminado Ale-Bet como efecto de confirmar los insumos.
- Reutilizar `InventarioFrasco.cantidadCajas` para cajas de cartón.

## Restricciones

- Producto terminado es el catálogo `ale_bet.Producto`; componentes son inventario de Depósito. Una caja de otro SKU/presentación/mercado es otro `CajaEmbalaje`; el inventario de cajas no tendrá un campo genérico `mercado`.
- En `POR_LOTE`: `unidadesTotales = unidadesPorLote × cantidadLotes`; frascos, etiquetas y estuches usan `unidadesTotales`; cajas usan `ceil(unidadesTotales / frascosPorCaja)`.
- Stock de cajas es entero no negativo. Los movimientos son auditados.
- La creación del borrador no descuenta stock. Confirmar descuenta todas las líneas en orden determinista y con locks; cualquier insuficiencia revierte todo. Confirmaciones repetidas no duplican movimientos.
- No se crean datos de catálogo/receta/stock de ejemplo en migraciones, seeds ni despliegues.

## Nivel de riesgo

`alto`

- Justificación: inventario físico, transacciones, movimientos auditables, permisos y nuevas tablas Prisma. Reviewer independiente y Verify obligatorios.

## Criterios de aceptación

- [x] Crear SKU de cajas vinculado a producto terminado, capacidad y estado; se inicia con stock cero. Borrado físico no habilitado para conservar trazabilidad.
- [x] Ingresos y ajustes de caja con motivo, usuario, saldo resultante, historial y replay seguro; se rechaza stock negativo.
- [x] Configuración de lote por producto terminado, con componentes exactos y capacidad tomada del SKU de caja.
- [x] Órdenes `POR_LOTE` calculan en servidor las líneas con techo para cajas y permiten elegir configuración.
- [x] Órdenes `MANUAL` admiten varias líneas del alcance aprobado; solo Encargado crea esta orden operativa.
- [x] Ajustes de cantidades calculadas requieren motivo y conservan cantidad calculada/final, actor y fecha.
- [x] Confirmación transaccional bloquea inventarios en orden estable, registra cada movimiento y revierte todas las líneas si alguna falla; no hay reservas ni parciales.
- [x] Replays y solicitudes concurrentes no duplican ni sobregiran; se devuelve conflicto recuperable al competir por saldo.
- [x] La UI ofrece gestión de cajas/configuración, stock por insumo y revisión/confirmación solo a usuarios con permiso de Encargado.
- [x] Las órdenes legacy continúan funcionando en la suite de integración completa; no se agregaron valores o relaciones operativas iniciales.

## Plan de implementación

- [x] Añadir modelos/migración aditiva para caja, inventario, movimientos, configuración y orden multiinsumo; usar relación Prisma cross-schema hacia Ale-Bet Producto y no cargar datos.
- [x] Implementar flujo transaccional aislado con lock order determinista, auditoría y replay, sin cambiar el contrato legacy.
- [x] Añadir endpoints y control de permisos para inventario, configuraciones y órdenes multiinsumo.
- [x] Añadir pantalla nueva de producción con modos por lote/manual, ajustes, revisión de stock y confirmación atómica.
- [x] Cubrir unidades, redondeo, permisos, concurrencia, idempotencia y rollback en pruebas de integración PostgreSQL.
- [x] Revisión independiente final APPROVED, regresión completa y Verify del candidato.
- [x] Crear y validar backup productivo reciente previo a la migración.
- [ ] Publicar migraciones y candidato; comprobar el flujo autenticado en la instancia activa.

## Evidencia de implementación

| Cambio | Archivo/ruta | Evidencia |
|---|---|---|
| Modelos y restricciones | `packages/db/prisma/schema.prisma`, `packages/db/prisma/migrations/20261201150000_deposito_cajas_multiinsumo`, `20261201151000_deposito_cajas_movimiento_tipo` | Prisma validate/generate; migraciones aplicadas sobre `platform_test_automation`, sin seed operativo |
| API protegida | `apps/platform/server/src/deposito/routes/produccion-multi.ts` | CRUD no destructivo, stock de cajas, recetas, órdenes multiinsumo, auditoría y confirmación serializable |
| UI | `apps/platform/client/src/modules/deposito/pages/ProduccionMultiPage.tsx`, `App.tsx`, `components/layout/Sidebar.tsx` | Página protegida en `/deposito/produccion-multi`; catálogo, modo por lote/manual, saldo disponible, ajuste y confirmación |

## Evidencia de pruebas

| Criterio | Test/comando | Resultado |
|---|---|---|
| Rollback, cálculo `ceil`, replay, ledger y estado terminal | `npm --workspace @platform/server run test:integration -- src/__tests__/integration/deposito-produccion-multi.test.ts` | 5/5 PASS en PostgreSQL `platform_test_automation` |
| Competencia por stock, replay idempotente y permisos | Integración anterior | Dos órdenes: una 200 y una 409; replay concurrente escribe un movimiento; saldo no negativo; solicitante recibe 403 |
| Regresión servidor completa | `npm --workspace @platform/server run test:integration` | 29/29 archivos, 199/199 PASS |
| Reintentos visuales | `ProduccionMultiPage.test.tsx` | 2/2: error 4xx libera clave/payload y error 5xx conserva clave/payload idénticos |
| Regresión cliente completa | `npm --workspace @platform/client run test` | 85/85 archivos, 693 PASS, 7 skips existentes |
| Tipos | `npm --workspace @platform/server run typecheck`; `npm --workspace @platform/client run typecheck` | PASS |
| Build de producción | `npm run build:prod` | PASS; candidato cliente generado en `.tmp/client-release-candidate` |

## Evidencia de verificación

| Verificación | Evidencia | Resultado |
|---|---|---|
| Reviewer independiente | Revisión final del alcance, permisos, transacciones, SQL, UI/API y replay; dictamen `APPROVED` | PASS |
| Integración focal actual | `npm --workspace @platform/server run test:integration -- src/__tests__/integration/deposito-produccion-multi.test.ts` | 5/5 PASS, corrida serializada contra `platform_test_automation` |
| UI de reintentos | `npm --workspace @platform/client run test -- src/modules/deposito/pages/__tests__/ProduccionMultiPage.test.tsx` | 2/2 PASS |
| Cliente servido | Publicación `node scripts/client-publish.mjs --all --apply`; preflight posterior reporta candidata igual a live; `ProduccionMultiPage-Cu6g3w78.js` | PASS; bundle HTTP 200 |
| Runtime local | Tarea `LOGISTICA - Server` Running; PID 16832 con owner proof y único listener :3000; `/api/health` → 200/db connected; API de cajas sin credenciales → 401 | PASS; el endpoint requiere autenticación; flujo autenticado no observado |
| Estado de migraciones productivas | `prisma migrate status --config prisma.config.ts` con `production.env` | PASS; datasource `platform_prod`, 60 migraciones, schema up to date |
| Backup previo a PR-D1 | `C:\AleBet\backups\platform_prod_2026-12-01_10-41-12.dump`, 742581 bytes; SHA256 `9BD79AA6DC27CEAC31BE10A6E5EA02B16880E9CB8FCACE0CDB477669A4D035A5`; `pg_restore --list` | PASS; backup fresco validado antes de migrar |
| Deploy inicial y recuperación | El deploy informó timeout de health a 30 s; la tarea supervisada alcanzó `STARTUP OK` 32 s después de `schtasks /Run`. Se conservó el supervisor, luego se publicó el cliente con preflight y se verificó el runtime | PASS; health estable, DB conectada, assets publicados y migraciones al día |
| Límite del flujo autenticado | No se hizo login durante esta comprobación; endpoint protegido devuelve 401 sin credenciales | Pendiente solo de comprobación visual/autenticada del usuario |

## Estado e historial

- Estado actual: retirado de la versión y publicado el 02/12/2026; sin menú, ruta cliente ni montaje API. Comprobaciones visuales aprobadas por el usuario; verificación de la consolidación activa aprobada.
- Historial:
  - 2026-12-01 — Implementador — PR-D1 reactivada por autorización explícita del usuario; dominio, restricciones y plan registrados.
  - 2026-12-01 — Builder — migraciones, rutas, página y pruebas focales implementadas; revisión independiente solicitada antes de verificar o publicar.
  - 2026-12-01 — Reviewer — dictamen independiente `APPROVED`; sin cambios pendientes de código en el alcance revisado.
  - 2026-12-01 — Verify — producción validada: backup previo, migraciones productivas 60/60, tarea supervisada activa, health y bundle nuevo servidos; flujo autenticado queda para comprobación visual del usuario.
  - 2026-12-01 — Recuperación de deploy — timeout inicial de 30 s resultó menor al cold start observado; se elevó a 90 s y las pruebas Pester pasaron 24/24.

## Bloqueos

- El deploy inicial agotó su espera de health; la tarea supervisada terminó iniciando el servidor y alcanzó `STARTUP OK` a las 11:00:42. El cliente se publicó después de verificar propietario, listener único y health; no se lanzó ningún proceso sin supervisor.
- 02/12/2026: el usuario confirmó las comprobaciones visuales. Luego solicitó retirar esta sección; no requiere cargar recetas ni stock para esta versión.
