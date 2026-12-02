# Consolidación de la versión del 02/12/2026

## Alcance autorizado

El usuario confirmó la entrega parcial activa y funcionando, aprobó las comprobaciones visuales y solicitó retirar multiinsumo de esta versión y consolidar fuentes/publicación.

- Retirar entrada de navegación, ruta cliente y montaje API de multiinsumo.
- Conservar migraciones, tablas y registros históricos. Sin operaciones de stock ni destrucción de datos.
- Comparar compilaciones contra artefactos activos, congelar fuentes e inventarios y preparar publicación reproducible con respaldo y rollback.
- Registrar aprobaciones visuales del usuario; cerrar los pendientes obsoletos de esta versión.

## Riesgo y comprobaciones

Riesgo alto por publicación de API. Revisión independiente del alcance, build, pruebas de navegación, types e inventarios antes de activar. El usuario autorizó commit y push el 02/12/2026, después de verificar la publicación.

## Estado

Publicado y verificado el 02/12/2026. Activación exitosa registrada a las 15:49:06 UTC, PID 19792 y respaldo `C:\AleBet\releases\consolidacion-backup-0d4cc115482d439992064ed3040c2059`. El verificador `--live` confirmó fuentes/artefactos íntegros, 107 módulos enlazados, HTML y recursos HTTP servidos, health OK y DB conectada. Multiinsumo ya no está en el manifiesto ni en el montaje API.

Paquete final: `C:\AleBet\releases\consolidacion-20261202-final`. Revisión independiente sin bloqueos para activar. CheckOnly PASS y 107 módulos enlazados PASS; 835 archivos de fuentes/configuración y 2.122 recursos cliente congelados. El usuario ejecutó la activación elevada y el agente verificó después la instancia activa.

Las mejoras de IP fija/DHCP y resolución del nombre `DEPOSITO` quedan descartadas por ahora por decisión del usuario. El acceso compartido se trabajará con Tailscale; no está configurado como parte de esta consolidación.

## Evidencia

- Sidebar y Órdenes: 38/38 pruebas aprobadas; ESLint focalizado PASS; compilación completa del servidor y compilación del cliente PASS.
- Comparación de 108 entradas cliente contra producción: las únicas diferencias normalizadas son el módulo de Depósito (navegación y rutas) y la pantalla multiinsumo retirada. Comparación de 150 módulos JavaScript servidor: solo cambia `deposito/routes/index.js` por el montaje retirado.
- `scripts/prepare-consolidated-release.mjs` crea un paquete congelado con cliente, servidor, fuentes/configuración y hashes. Omite archivos `.env`; no copia configuración externa ni secretos productivos. Las fuentes conservan el workspace sin commits ni push.
- `scripts/windows/activate-consolidated-release.ps1` recibe el paquete, exige administrador, valida hashes antes de detener la tarea, respalda y reemplaza solo los cuatro artefactos del índice de rutas. Publica la compilación cliente consolidada conservando recursos versionados para sesiones existentes y overrides previos. Hace rollback ante fallas.
- `scripts/verify-consolidated-release.mjs` comprueba hashes y enlace de módulos sin ejecutarlos. Con `--live`, verifica además disco, HTML servido, recursos de Órdenes/Depósito y health con DB conectada.

## Reproducción

Compilar cliente con `npm --workspace @platform/client run build:static` y servidor con `npx tsc -p apps/platform/server/tsconfig.json --outDir .tmp/consolidation-release/server-build`; generar una carpeta nueva mediante `node scripts/prepare-consolidated-release.mjs <carpeta>`. El preparador valida el alcance específico de este retiro contra la base activa: no sirve para autorizar cambios futuros arbitrarios. El paquete contiene la fuente exacta de esta compilación y los recursos de compatibilidad anteriores; conservarlo como base de recuperación.
