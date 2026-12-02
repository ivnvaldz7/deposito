import { Router, type Request, type Response, type NextFunction, type RequestHandler } from 'express'
import { z } from 'zod'
import { platformDb, Prisma, TipoMovimiento } from '@platform/db'
import { requireApp } from '../../middlewares/require-app'
import { requirePermission } from '../../middlewares/require-permission'
import { getSingleIdempotencyKey, calculateFingerprint, acquireIdempotencyRecord, toPersistableResponseBody, completeIdempotencyRecord } from '../../utils/idempotency'
import { ProductStockAdminConflict, lockProductLotPrefix, createManagedLot, adjustManagedStock } from './product-stock-admin-service'
import { syncStockProjectionAfterCommit } from './stock-projection/direct-sync'
// Reconciled from the published production module on 2026-11-30.
function handle(fn: (req: Request, res: Response) => Promise<void>): RequestHandler {
    return (req: Request, res: Response, next: NextFunction) => {
        void fn(req, res).catch((error) => {
            if (error && typeof error === 'object' && 'status' in error && (error.status === 400 || error.status === 409)
                && 'message' in error && typeof error.message === 'string') {
                res.status(error.status).json({ error: error.message });
                return;
            }
            next(error);
        });
    };
}
export const productionLots = Router();
productionLots.use(requireApp('ale-bet'));
const create = requirePermission('ale-bet', 'stock.lots.create');
const adjust = requirePermission('ale-bet', 'stock.lots.adjust');
const read = requirePermission('ale-bet', 'stock.lots.read');
const max = 2147483647;
const units = z.number().int().min(0).max(max);
const location = z.enum(['ACONDICIONADO', 'DEPOSITO']);
const batch = z.object({
    mes: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/),
    lineas: z.array(z.object({
        productoId: z.string().min(1), numero: z.string().trim().toUpperCase().max(60).regex(/^[A-Z]{1,12}[0-9]+$/),
        prevista: units.optional(), real: units.min(1), ubicacion: location.default('ACONDICIONADO'),
    })).min(1).max(50),
});
const recount = z.object({ anterior: units, real: units, motivo: z.string().trim().min(1).max(300) });
const baseProduct = { activo: true, targetTransferRules: { none: { tipo: 'PRESENTATION' } } } satisfies Prisma.ProductoWhereInput;
const conflict = (message: string) => new ProductStockAdminConflict(message);
productionLots.get('/catalogo', create, adjust, handle(async (_req, res) => {
    res.json(await platformDb.producto.findMany({
        where: baseProduct, select: { id: true, nombre: true, prefijoLote: true }, orderBy: { nombre: 'asc' },
    }));
}));
async function mutate(req: Request, res: Response, scope: string, entity: string, body: unknown, status: number, work: (tx: Prisma.TransactionClient, actor: string, operation: string) => Promise<unknown>) {
    const key = getSingleIdempotencyKey(req.rawHeaders);
    if (!key) {
        res.status(400).json({ error: 'Idempotency-Key requerido' });
        return;
    }
    const actor = req.user?.sub;
    if (!actor) { res.status(401).json({ error: 'Autenticación requerida' }); return; }
    try {
        const fingerprint = calculateFingerprint('POST', scope, entity, body);
        const result = await platformDb.$transaction(async (tx) => {
            const record = await acquireIdempotencyRecord(tx, actor, scope, key, fingerprint);
            if (record.type === 'REPLAY')
                return record.body;
            const response = toPersistableResponseBody(await work(tx, actor, record.id));
            await completeIdempotencyRecord(tx, record.id, status, response);
            return response;
        }, { timeout: 30000 });
        await syncStockProjectionAfterCommit();
        res.status(status).json(result);
    }
    catch (error) {
        if (error instanceof ProductStockAdminConflict) {
            res.status(409).json({ error: error.message });
            return;
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            res.status(409).json({ error: 'Ya existe ese lote para el producto. Revisá el número del lote.' });
            return;
        }
        throw error;
    }
}
productionLots.post('/altas', create, adjust, handle(async (req, res) => {
    const data = batch.safeParse(req.body);
    if (!data.success) {
        res.status(400).json({ error: 'Revisá el mes, el lote y las cantidades por renglón.' });
        return;
    }
    const { lineas, mes } = data.data;
    const [year, month] = mes.split('-').map(Number);
    await mutate(req, res, 'produccion.alta', 'productos', data.data, 201, async (tx, actor, operation) => {
        const lotes = [];
        // Lock products in the same order for overlapping multi-product receipts.
        for (const line of [...lineas].sort((a, b) => a.productoId.localeCompare(b.productoId))) {
            await lockProductLotPrefix(tx, line.productoId, line.numero);
            const product = await tx.producto.findFirst({ where: { id: line.productoId, ...baseProduct }, select: { id: true } });
            if (!product)
                throw conflict('Elegí un producto base activo. Las variantes se preparan desde el producto base.');
            const origin = await tx.ubicacionStock.findFirst({ where: { codigo: line.ubicacion, activo: true }, select: { id: true } });
            if (!origin)
                throw conflict('La ubicación seleccionada no está activa.');
            const lot = await createManagedLot(tx, { productoId: product.id, numero: line.numero,
                fechaProduccion: new Date(Date.UTC(year, month - 1, 1)), fechaVencimiento: new Date(Date.UTC(year + 2, month, 0, 23, 59, 59)) });
            await adjustManagedStock(tx, { productoId: product.id, loteId: lot.id, ubicacionId: origin.id,
                cantidadFinal: line.real, actorId: actor, motivo: 'Alta de producción', fechaEfectiva: new Date().toISOString().slice(0, 10),
                idempotencyKey: operation + ':' + lot.id, tipoMovimiento: TipoMovimiento.SALDO_APERTURA,
                produccion: { clase: 'alta', prevista: line.prevista ?? null } });
            lotes.push({ id: lot.id, productoId: product.id, numero: lot.numero });
        }
        return { lotes };
    });
}));
const marker = z.object({ produccion: z.discriminatedUnion('clase', [
        z.object({ clase: z.literal('alta'), prevista: units.nullable() }), z.object({ clase: z.literal('recuento') }),
    ]) });
async function readProduction(tx: Prisma.TransactionClient, loteId: string) {
    const moves = await tx.movimientoStock.findMany({ where: { loteId, tipo: { in: ['SALDO_APERTURA', 'AJUSTE'] } },
        select: { referencia: true, cantidad: true, origenUbicacion: { select: { codigo: true, id: true } }, tipo: true } });
    let opening: { real: number; prevista: number | null; ubicacion: string; ubicacionId: string } | null = null;
    let delta = 0;
    for (const move of moves) {
        let reference;
        try {
            reference = JSON.parse(move.referencia ?? '');
        }
        catch {
            continue;
        }
        const metadata = marker.safeParse(reference);
        if (!metadata.success)
            continue;
        const event = metadata.data.produccion;
        if (event.clase === 'alta' && move.tipo === 'SALDO_APERTURA' && move.origenUbicacion) {
            opening = { real: move.cantidad, prevista: event.prevista, ubicacion: move.origenUbicacion.codigo, ubicacionId: move.origenUbicacion.id };
        }
        else if (event.clase === 'recuento' && move.tipo === 'AJUSTE')
            delta += move.cantidad;
    }
    return opening && { ...opening, real: opening.real + delta };
}
productionLots.get('/lotes/:id', read, handle(async (req, res) => {
    res.json({ produccion: await readProduction(platformDb, String(req.params.id)) });
}));
productionLots.post('/lotes/:id/recuento', adjust, handle(async (req, res) => {
    const parsed = recount.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Indicá el recuento real y el motivo.' });
        return;
    }
    const { anterior, real, motivo } = parsed.data;
    const id = String(req.params.id);
    await mutate(req, res, 'produccion.recuento', id, parsed.data, 200, async (tx, actor, operation) => {
        const [lot] = await tx.$queryRaw<{ productoId: string; activo: boolean }[]> `SELECT "productoId", activo FROM ale_bet."Lote" WHERE id = ${id} FOR UPDATE`;
        if (!lot)
            throw conflict('Lote no encontrado.');
        if (!lot.activo)
            throw conflict('El lote está archivado. Revisá su estado antes de corregir la producción.');
        const production = await readProduction(tx, id);
        if (!production || anterior !== production.real)
            throw conflict('El recuento cambió o el lote no tiene alta de producción. Actualizá la vista.');
        const [stock] = await tx.$queryRaw<{ cantidad: number }[]> `SELECT cantidad FROM ale_bet."SaldoStock" WHERE "loteId" = ${id} AND "ubicacionId" = ${production.ubicacionId} FOR UPDATE`;
        const saldo = (stock?.cantidad ?? 0) + real - anterior;
        if (saldo < 0 || saldo > max)
            throw conflict('La diferencia excede el saldo permitido en la ubicación de origen.');
        await adjustManagedStock(tx, { productoId: lot.productoId, loteId: id, ubicacionId: production.ubicacionId,
            cantidadFinal: saldo, actorId: actor, motivo, fechaEfectiva: new Date().toISOString().slice(0, 10),
            idempotencyKey: operation, produccion: { clase: 'recuento', anterior, real } });
        return { real, saldo };
    });
}));
