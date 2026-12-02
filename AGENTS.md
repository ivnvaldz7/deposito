# AGENTS.md — Plataforma

## Propósito

Sistema SaaS de gestión operativa para depósitos de laboratorios veterinarios. Monorepo Turborepo con npm workspaces.

## Contexto

- Consultar `.agents/current.md` para rutas, comandos y evidencia operativa vigente.
- Antes de modificar una funcionalidad, leer su documentación en `docs/features/` y los contratos reales del código. Para cambios de dominio, consultar `docs/PRD.md`, `docs/CONTEXT.md`, `docs/ARCHITECTURE.md` y `docs/GLOSSARY.md`.
- Actualizar la documentación operativa cuando cambie el estado y exista evidencia. Distinguir hechos comprobados de información histórica.

## Forma de trabajo

Inspeccionar, implementar, probar de acuerdo con el riesgo y revisar. Planificar cuando la complejidad lo justifique. Usar revisión independiente para cambios de stock, auth, transacciones, permisos, Prisma/schema o CI.

No hay comandos de metodología, fases documentales ni validadores externos obligatorios para trabajar, hacer commits, publicar o hacer push. Las revisiones se apoyan en el diff real, pruebas pertinentes y evidencia de la aplicación.

## Publicación

Por regla general, implementar, verificar y aplicar cada cambio solicitado en la instancia productiva local, salvo indicación contraria del usuario. Comprobar los artefactos y la instancia activa antes de dar el cambio por publicado. Respetar el alcance autorizado, el procedimiento de publicación y la integridad de los datos. Si falta un permiso técnico, dejar el paquete concreto preparado y explicar cómo activarlo.

## Colaboración y Git

- No hacer commits ni push sin pedido explícito del usuario.
- No trabajar directamente sobre `master`.
- Conservar los cambios ajenos del workspace; no resetear, restaurar ni sobrescribirlos.
- No ampliar el alcance sin autorización.
- Commits: Conventional Commits `type(scope): descripción`; sin `Co-Authored-By` ni atribución de IA.
- TypeScript estricto: sin `any`, `as unknown` ni `@ts-ignore` en código nuevo.
- No versionar secretos, archivos de entorno reales, respaldos productivos ni compilaciones temporales.

## Inventario y runtime

Mantener stock no negativo, auditoría de movimientos, transacciones con rollback, permisos e idempotencia. Respetar el orden determinista de locks y la política de selección de lotes de cada módulo. Consultar `.agents/DEV_RUNTIME_GUARD.md` antes de iniciar o detener entornos locales.
