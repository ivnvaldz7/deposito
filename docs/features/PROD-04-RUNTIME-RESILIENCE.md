# PROD-04 — Resiliencia del runtime productivo

## Alcance

- Capturar de forma global los rechazos asíncronos de rutas Express 4.
- Convertir errores conocidos de Prisma en respuestas HTTP controladas y sanitizadas.
- Evitar que un error de una solicitud termine el proceso Node.
- Mantener la tarea `LOGISTICA - Server` activa como supervisora del proceso y habilitar sus reintentos cuando Node termina inesperadamente.
- Conservar los guards de PID, ownership, puerto único y health existentes.

## No objetivos

- Cambiar reglas de stock, autenticación, permisos o esquema Prisma.
- Desplegar cambios funcionales no relacionados presentes en el workspace.
- Ocultar fallas fatales de inicialización ni continuar un proceso Node en estado desconocido.

## Restricciones

- No agregar un segundo supervisor ni otra tarea programada.
- No matar procesos que no validen como propiedad de esta aplicación.
- No exponer mensajes internos, consultas ni secretos en respuestas HTTP.
- No hacer commit ni push sin pedido explícito.

## Nivel de riesgo

`alto`

- Justificación: modifica el límite global de errores HTTP y la integración con procesos Windows/S4U.
- Requiere revisión independiente y verificación focalizada antes del despliegue.

## Criterios de aceptación

- [x] Un handler asíncrono rechazado responde por el middleware de error y el proceso continúa atendiendo solicitudes.
- [x] Prisma `P2002`, `P2025`, `P2003` y `P2034` reciben estados HTTP controlados sin filtrar detalles internos.
- [x] Los errores desconocidos responden 500 sanitizado con identificador de incidente.
- [x] La ruta de alta de clientes devuelve 409 ante nombre duplicado.
- [x] El inicio automático queda configurado a 15 segundos del arranque de Windows, sin la espera previa de 120 segundos.
- [x] `start-prod.ps1 -Supervise` permanece vivo mientras Node está sano y falla de forma observable cuando Node termina.
- [x] La tarea de inicio exige modo supervisor, sin límite de 20 minutos, `IgnoreNew` y seis reintentos por minuto.
- [x] Deploy, stop, status y ownership conservan sus guards y el deploy exige una tarea saludable en estado `Running`.
- [ ] Build productivo, activación elevada y prueba operativa del reinicio automático completados.

## Plan de implementación

- [x] Incorporar adaptador global para errores asíncronos y middleware HTTP sanitizado.
- [x] Cubrir la barrera y la clasificación con tests de regresión.
- [x] Agregar modo supervisor al script de inicio y adaptar configuración/deploy.
- [x] Extender pruebas Pester de configuración y supervisión.
- [x] Ejecutar validaciones focalizadas y revisión 4R acotada al cambio.
- [ ] Desplegar y hacer prueba operativa solo desde un árbol validado y con permisos elevados.

## Evidencia de implementación

| Cambio | Archivo/ruta | Evidencia |
|---|---|---|
| Barrera global de errores HTTP | `apps/platform/server/src/middlewares/async-errors.ts`, `http-error-handler.ts`, `index.ts` | Rechazos asíncronos llegan a Express; respuestas sanitizadas con `requestId`. |
| Conflicto de cliente duplicado | `routes/ale-bet/clientes.ts` | `P2002`/`23505` devuelven HTTP 409 en alta y edición. |
| Supervisión continua | `start-prod.ps1`, `prod-common.ps1` | La tarea permanece viva; una salida de Node se propaga como falla con PID/código. |
| Arranque y recuperación | `configure-startup-task.ps1`, `deploy-prod.ps1` | Demora de boot 15 s, `PT0S`, `IgnoreNew`, seis reintentos cada minuto y deploy sin fallback no supervisado. |

## Evidencia de pruebas

| Criterio | Test/comando | Resultado |
|---|---|---|
| API y regresión focalizada | `vitest ...async-errors.test.ts ...operations-permissions-contract.test.ts` | PASS: 2 archivos, 14 tests. |
| Suite completa del servidor | `npm --workspace @platform/server test` | PASS: 80 archivos, 815 tests. |
| Tipos | `npm --workspace @platform/server run typecheck` | PASS. |
| Scripts productivos | Parser PowerShell + `Invoke-Pester scripts/windows/tests/prod-deploy.Tests.ps1` | PASS: parse limpio, 23/23 tests; incluye regresión de compatibilidad con Windows PowerShell 5.1. |
| Lint focalizado | ESLint sobre los TypeScript modificados | PASS. |

## Evidencia de verificación

| Verificación | Evidencia | Resultado |
|---|---|---|
| Runtime actual | `/api/health` y listener/PID antes de activación | HTTP 200, DB conectada; aún ejecuta el proceso anterior. |
| Activación productiva | Reconfigurar tarea, reiniciar y comprobar recuperación | Pendiente de PowerShell elevado. |

## Estado e historial

- Estado actual: `en-verificación`
- Historial:
  - 2026-10-22 — Diagnóstico — dos caídas reproducidas por un rechazo Prisma `P2002` no capturado en una ruta `async` de Express 4; Task Scheduler no reinició Node porque el script de arranque había finalizado correctamente.
  - 2026-10-22 — Construcción — iniciado cierre sistémico de errores HTTP y supervisión del proceso.
  - 2026-10-22 — Verificación — suite servidor 815/815, focal 14/14, Pester 22/22, typecheck y lint sin errores; se redujo de 120 a 15 segundos la demora que explicaba el rechazo frecuente inmediatamente después del boot.
  - 2026-10-22 — Activación — la prueba real detectó que Windows PowerShell 5.1 no acepta `Wait-Process -PassThru`; el supervisor se corrigió para retener el objeto `Process`, usar `WaitForExit()` y leer luego el código de salida.

## Bloqueos

- El reinicio/despliegue productivo requiere PowerShell elevado porque el proceso S4U no puede detenerse desde la sesión interactiva actual.
