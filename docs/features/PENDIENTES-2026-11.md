# Implementación de pendientes auditados — noviembre 2026

## Autorización y alcance

El 30/11/2026 el usuario autorizó implementar los once puntos del informe `.tmp/revision-pendientes-20261130/informe.json`, incluidos los dos antes diferidos. No se autorizaron commits ni push. La autorización incluye publicar localmente las entregas verificadas; no habilita borrar cambios previos ni inventar stock/configuraciones reales.

## Estado

Implementación de los once puntos completada. Reposición Zerox y los demás cambios previos están publicados localmente. El 02/12 el usuario confirmó las comprobaciones visuales y la entrega parcial funcionando. También solicitó retirar multiinsumo de esta versión: retirada en fuentes, incluida en el paquete de consolidación pendiente de activación elevada. La configuración de multiinsumo deja de ser un pendiente de esta versión.

| Punto | Estado al 01/12/2026 |
|---|---|
| Recuperar altas/recuentos productivos | Fuentes TypeScript recuperadas, montaje y metadata; integración 25/25 aprobada; publicado y verificado el 30/11 |
| Reintentos de transferencias | Clave persistida por payload en sessionStorage antes del envío, incluso tras cierre/reapertura; publicado y verificado el 30/11 |
| Typecheck real | Comando cliente corregido; siete diagnósticos corregidos; tipos cliente/servidor aprobados |
| Contratos/pruebas | Suite final del servidor 194/194 PASS en 28 archivos; cliente 691 PASS / 7 skips previos, cero fallos |
| Corregir lote de Actas | Endpoint y formulario; conserva ingreso original y usa compensaciones; rechaza consumos/otros ingresos, vencimientos incompatibles, saldo no conciliado o no distribuido; cinco pruebas integración aprobadas; publicado y verificado el 30/11 |
| Clientes concurrentes | Check+write transaccional serializado; mismo helper desde remitos manuales; suite final incluye carreras cruzadas por nombre y CUIT entre /clientes y /remitos manuales; publicado y verificado |
| Etiqueta ESTUCHE/ETIQUETA | Código preexistente y contrato de pruebas alineado; publicado y verificado el 30/11 |
| Transición visual Órdenes | Publicada; comprobación visual aprobada por el usuario el 02/12 |
| Móvil standalone | Usuario confirmó el 30/11 que abre desde Android sin barra de direcciones; completado |
| Cajas/multiinsumo | Retirado de esta versión por decisión del usuario el 02/12. Menú, ruta y montaje API retirados en fuentes; activación incluida en consolidación. Datos y migraciones conservados; no requiere configuración operativa. |
| Reposición a Zerox | Publicada y verificada el 01/12: 6/6 integración, recovery UI 7/7, suite servidor 194/194, cliente 691 PASS / 7 skips previos; migraciones 58/58, 596 artefactos servidor y 117 recursos cliente verificados. |

## Verificación y límites

- Servidor completo final: 880/880 pruebas aprobadas; compilación aislada aprobada.
- Cliente completo: 687 aprobadas, cero fallidas, siete omitidas (antes de extraer el generador compartido); focales posteriores: 15/15 aprobadas.
- Recuperación productiva y clientes: 26/26 integración aprobadas.
- Corrección lote: 5/5 integración, incluyendo 401/403, normalización, replay y carrera con distribución parcial.
- Revisión independiente: APPROVED para los fixes de fuentes, reintentos, tipos, clientes y corrección de actas, después de atender los hallazgos. No cubre desarrollos futuros.
- Pruebas SQL solo en platform_test_automation y bases temporales de tests. No se modificaron datos productivos ni se aplicaron migraciones productivas.
- Cierre de regresiones (01/12/2026): suite completa `test:integration`, 27/27 archivos y 188/188 pruebas PASS, cero fallidas y cero omitidas; incluye aprobación/reedición de pedidos, carrera remito-edición, identidad cruzada de clientes, catálogo saneado, constraints de inventario y los cinco casos físicos MVP-01. ESLint de los cinco archivos de prueba tocados: PASS.
- La suite focal MVP-01 ejecutó 5/5; su `beforeAll` ahora tiene 120 s porque el rollout físico serial demoró 69,5 s dentro de la corrida completa. Revisión independiente aprobó el ajuste acotado, sin cambiar aserciones ni agregar skips/reintentos.
- Dos fixtures físicos adicionales pasaron 15/15 aislados y también limpiaron sus bases; la corrida final completa confirmó sus teardowns sin timeout.
- Reposición Zerox (01/12/2026): integración 6/6 con PostgreSQL; cubre replay idempotente, rollback después del ingreso local, carrera contra `descontarStockOrden`, empaque por defecto y permisos. Cliente focal 7/7, incluyendo reanudación renderizada de una recepción completada con pendiente cero. Typecheck servidor/cliente y ESLint focal PASS.
- Verificación completa Zerox: servidor 28/28 suites, 194/194 PASS; cliente 84/84 suites, 691 PASS, 7 skips existentes, cero fallos. Reviewer independiente APPROVED. `npm run build:prod` y `node scripts/client-publish.mjs --all` preflight PASS; import map/override previo quedó preservado y el código de transferencias está en fuentes y probado.
- Respaldo productivo previo a activar: `C:\AleBet\backups\platform_prod_2026-12-01_09-23-48.dump`, 727377 bytes, SHA256 `40C98F22161758E4A1BEF00A37AB9F6C0997F39A7D7E4CD524BB6796B496B3D2`, `pg_restore --list` 349 entradas.
- Manifiesto congelado de artefactos: `.tmp/revision-pendientes-20261130/zerox-release-manifest.json` (808 archivos). La sesión no es administradora; el despliegue preparado requiere ejecución elevada y verificación posterior.
- Antes de la publicación: sesión Windows sin token de administrador. La activación elevada fue ejecutada por el usuario y verificada después por el agente.
- Candidatas compiladas aisladas en `.tmp/revision-pendientes-20261130/server-final-build` y `client-final-build`; no equivalen a publicación autorizada/verificada.
- Evidencia y logs en `.tmp/revision-pendientes-20261130`.

## Próximos pasos

1. Consolidación y retiro de multiinsumo publicados y verificados el 02/12, PID 19792. No quedan funcionalidades de aquel listado por implementar en esta versión. IP fija y resolución del nombre DEPOSITO descartadas por ahora; el usuario eligió Tailscale para el acceso compartido.

## Publicación preparada — 30/11/2026

Usuario pidió publicar lo terminado y ofreció ejecutar el comando elevado. Se preparó `.tmp/revision-pendientes-20261130/activate.ps1`: usa exclusivamente candidata congelada, sin compilar ni migrar. Publica 32 artefactos de ocho módulos servidor; cliente preserva pantallas no afectadas, CSS, recursos públicos e import map de la UI productiva de lotes. El override recibió únicamente la corrección de reintentos persistentes. Su código restante fue comprobado idéntico por revisión independiente.

## Resultado de publicación — reposición Zerox — 01/12/2026

El usuario ejecutó el despliegue oficial elevado. Prisma confirmó 58 migraciones y esquema up-to-date. Health `status=ok`, `app=platform`, `db=connected`; tarea `LOGISTICA - Server` Running; PID/owner proof 7152; un listener en el puerto 3000. Verificador `verify-zerox-release.mjs`: 596 artefactos servidor coinciden con el manifiesto, 117 recursos cliente coinciden en disco y HTTP, import map y override/helper de reintentos preservados. No se ejecutaron operaciones de stock.

- Backup: `C:/AleBet/releases/pendientes-20261130-publicacion/database/platform_prod_2026-11-30_13-48-11.dump`; SHA registrado; pg_restore --list: 349 líneas.
- CheckOnly: PASS sin modificar la instancia activa.
- Enlace de 113 módulos: PASS; simulación del reintento real del override: PASS.
- Reviewer independiente del paquete/activador: APPROVED; 32 artefactos servidor, 130 cliente, baseline servidor y cliente validados.
- Nuevo guard en scripts/client-publish.mjs impide que una candidata elimine el import map productivo incluso con --all. Diez pruebas del publicador PASS.
- Estado de esta entrega: publicado; usuario ejecutó el activador elevado y la comprobación posterior pasó. El conjunto de once pendientes continúa incompleto (ver tabla).
- Comprobación posterior: `node .tmp/revision-pendientes-20261130/verify-publication.mjs`, más tarea/PID/listener activo. Resultado esperado en publication-verification.json.

## Resultado de publicación — 30/11/2026, 13:58 ART

- Activación registrada: `publication-activation-result.json`, success=true, PID nuevo 16008.
- Respaldo de artefactos: `C:/AleBet/releases/pendientes-20261130-b8f88139580f47f5b36e88d3c22e9083`.
- Verificación: 32 artefactos servidor coinciden con candidata; manifiesto cliente activo coincide exactamente; 127 recursos requeridos coinciden en disco y en HTTP, incluidos HTML, import map, override productivo conservado y helper de reintentos.
- Proceso: PID 16008, listener único 0.0.0.0:3000, owner proof nuevo y tarea LOGISTICA - Server Running. Health: status=ok, app=platform, db=connected.
- El inventario candidato contiene un JS antiguo huérfano que fue reemplazado en el import map; no lo requiere ningún módulo ni el HTML y el publicador no lo copia. El verificador comprueba los archivos requeridos por el manifiesto final, HTML y recursos públicos; no exige aquel archivo huérfano.
- No se aplicaron migraciones ni se ejecutaron operaciones de stock para comprobar la publicación. El arranque conserva los mecanismos existentes de sincronización de consulta.
- Pendientes fuera de esta entrega: cajas/órdenes multiinsumo y reposición Zerox. Las regresiones de integración se cerraron y verificaron el 01/12/2026; la suite completa pasó sin skips. No declarar implementadas las dos funcionalidades nuevas.

Verify independiente posterior: VERIFICADO, sin hallazgos bloqueantes. Confirmó 32 artefactos servidor publicados, 541 archivos servidor ajenos sin cambios, 127 recursos cliente en disco/HTTP, import map y helper preservados, tarea Running, PID 16008 y listener único con DB conectada. No ejecutó operaciones de stock.
