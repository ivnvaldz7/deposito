import { Router, type Request } from 'express'
import ExcelJS from 'exceljs'
import { platformDb as prisma, type Prisma } from '@platform/db'
import { getAppAccess, type JwtPayload } from '@platform/core'
import { requirePermission } from '../../middlewares/require-permission'

const router = Router()

interface HistorialPedidoResponse {
  id: string
  numero: string
  estado: string
  createdAt: Date
  clienteNombre: string
  usuarioNombre: string
  vendedorNombre: string
  armadorNombre: string | null
  items: Array<{ productoNombre: string; cantidad: number }>
}

function parseDateFilter(value: unknown, endOfDay = false): Date | null | 'invalid' {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null
  }

  const trimmed = value.trim()
  const hasTime = trimmed.includes('T')
  const parsed = new Date(hasTime ? trimmed : `${trimmed}T00:00:00`)

  if (Number.isNaN(parsed.getTime())) {
    return 'invalid'
  }

  if (!hasTime && endOfDay) {
    parsed.setHours(23, 59, 59, 999)
  }

  return parsed
}

async function getPlatformUserNames(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) {
    return new Map()
  }

  try {
    const users = await prisma.platformUser.findMany({
      where: { id: { in: userIds } },
      select: { id: true, nombre: true },
    })

    return new Map(users.map((user) => [user.id, user.nombre]))
  } catch {
    return new Map()
  }
}

function buildHistorialWhere(req: Request, user: JwtPayload): Prisma.PedidoWhereInput | { error: string } {
  const desde = parseDateFilter(req.query.desde)
  if (desde === 'invalid') {
    return { error: 'Parámetro "desde" inválido' }
  }

  const hasta = parseDateFilter(req.query.hasta, true)
  if (hasta === 'invalid') {
    return { error: 'Parámetro "hasta" inválido' }
  }

  const vendedorId = typeof req.query.vendedorId === 'string' ? req.query.vendedorId : undefined
  const clienteId = typeof req.query.clienteId === 'string' ? req.query.clienteId : undefined
  const rol = getAppAccess(user, 'ale-bet')?.rol

  const where: Prisma.PedidoWhereInput = {}

  if (desde || hasta) {
    where.createdAt = {}
    if (desde) where.createdAt.gte = desde
    if (hasta) where.createdAt.lte = hasta
  }

  if (clienteId) {
    where.clienteId = clienteId
  }

  if (rol === 'vendedor') {
    where.vendedorId = user.sub
  } else if (vendedorId) {
    where.vendedorId = vendedorId
  }

  return where
}

async function loadHistorialPedidos(where: Prisma.PedidoWhereInput): Promise<HistorialPedidoResponse[]> {
  const pedidos = await prisma.pedido.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      cliente: true,
      items: { include: { producto: true } },
      auditorias: {
        where: {
          accion: { in: ['BORRADOR_CREADO_AUTOMATION', 'PEDIDO_CONFIRMADO_AUTOMATION'] },
        },
        orderBy: { createdAt: 'asc' },
        select: { actorId: true, accion: true, createdAt: true },
      },
    },
  })

  const userIds = new Set<string>()

  for (const pedido of pedidos) {
    if (pedido.vendedorId) userIds.add(pedido.vendedorId)
    if (pedido.armadorId) {
      userIds.add(pedido.armadorId)
    }
    for (const auditoria of pedido.auditorias ?? []) {
      userIds.add(auditoria.actorId)
    }
  }

  const userMap = await getPlatformUserNames([...userIds])

  return pedidos.map((pedido) => {
    const usuarioId = pedido.vendedorId ?? pedido.auditorias?.[0]?.actorId ?? null
    const usuarioNombre = userMap.get(usuarioId ?? '') ?? (pedido.origen === 'AUTOMATION' ? 'Automation' : 'Sin asignar')

    return {
      id: pedido.id,
      numero: pedido.numero,
      estado: pedido.estado,
      createdAt: pedido.createdAt,
      clienteNombre: pedido.cliente.nombre,
      usuarioNombre,
      vendedorNombre: pedido.origen === 'AUTOMATION' ? 'Automation' : userMap.get(pedido.vendedorId ?? '') ?? 'Sin vendedor',
      armadorNombre: pedido.armadorId ? (userMap.get(pedido.armadorId) ?? 'Sin armador') : null,
      items: pedido.items.map((item) => ({
        productoNombre: item.producto.nombre,
        cantidad: item.cantidad,
      })),
    }
  })
}

router.get('/', requirePermission('ale-bet', 'historial.read'), async (req, res) => {
  const user = req.user as JwtPayload
  const where = buildHistorialWhere(req, user)

  if ('error' in where) {
    res.status(400).json({ error: where.error })
    return
  }

  res.json(await loadHistorialPedidos(where))
})

router.get('/export', requirePermission('ale-bet', 'historial.export'), async (req, res) => {
  const user = req.user as JwtPayload
  const where = buildHistorialWhere(req, user)

  if ('error' in where) {
    res.status(400).json({ error: where.error })
    return
  }

  const pedidos = await loadHistorialPedidos(where)
  const workbook = new ExcelJS.Workbook()
  const worksheet = workbook.addWorksheet('Historial')
  worksheet.views = [{ showGridLines: false }]
  worksheet.columns = [
    { width: 24 },
    { width: 22 },
    { width: 22 },
    { width: 16 },
  ]
  worksheet.pageSetup = {
    orientation: 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
  }

  const titleFill = '1E3A34'
  const sectionFill = 'DCE8DF'
  const cardFill = 'F5F8F6'
  const borderColor = 'C8D6CD'
  const desde = typeof req.query.desde === 'string' ? req.query.desde : ''
  const hasta = typeof req.query.hasta === 'string' ? req.query.hasta : ''
  const periodo = desde || hasta
    ? `Período: ${desde || 'Inicio'} a ${hasta || 'Hoy'}`
    : 'Todos los pedidos'

  worksheet.mergeCells('A1:D1')
  const titleCell = worksheet.getCell('A1')
  titleCell.value = 'Historial de pedidos'
  titleCell.font = { name: 'Arial', size: 15, bold: true, color: { argb: 'FFFFFFFF' } }
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A34' } }
  titleCell.alignment = { horizontal: 'left', vertical: 'middle' }
  worksheet.getRow(1).height = 28

  worksheet.mergeCells('A2:D2')
  const periodCell = worksheet.getCell('A2')
  periodCell.value = periodo
  periodCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF5A6C62' } }
  periodCell.alignment = { horizontal: 'left', vertical: 'middle' }
  worksheet.getRow(2).height = 20

  const pedidosPorCliente = new Map<string, HistorialPedidoResponse[]>()
  for (const pedido of pedidos) {
    const clientePedidos = pedidosPorCliente.get(pedido.clienteNombre) ?? []
    clientePedidos.push(pedido)
    pedidosPorCliente.set(pedido.clienteNombre, clientePedidos)
  }

  let rowNumber = 4
  for (const [clienteNombre, pedidosCliente] of pedidosPorCliente) {
    worksheet.mergeCells(`A${rowNumber}:D${rowNumber}`)
    const clientCell = worksheet.getCell(`A${rowNumber}`)
    clientCell.value = `Cliente: ${clienteNombre}`
    clientCell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FF1E3A34' } }
    clientCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${sectionFill}` } }
    clientCell.alignment = { horizontal: 'left', vertical: 'middle' }
    worksheet.getRow(rowNumber).height = 22
    rowNumber += 1

    for (const pedido of pedidosCliente) {
      const cardStartRow = rowNumber
      worksheet.mergeCells(`A${rowNumber}:D${rowNumber}`)
      const orderCell = worksheet.getCell(`A${rowNumber}`)
      orderCell.value = `Pedido ${pedido.numero}`
      orderCell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
      orderCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${titleFill}` } }
      orderCell.alignment = { horizontal: 'left', vertical: 'middle' }
      worksheet.getRow(rowNumber).height = 22
      rowNumber += 1

      const metadataRow = worksheet.getRow(rowNumber)
      metadataRow.values = ['Fecha', pedido.createdAt, 'Usuario', pedido.usuarioNombre]
      metadataRow.height = 20
      metadataRow.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${cardFill}` } }
        cell.alignment = { vertical: 'middle' }
      })
      metadataRow.getCell(1).font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF5A6C62' } }
      metadataRow.getCell(2).font = { name: 'Arial', size: 10, color: { argb: 'FF15251F' } }
      metadataRow.getCell(2).numFmt = 'dd/mm/yyyy hh:mm'
      metadataRow.getCell(3).font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF5A6C62' } }
      metadataRow.getCell(4).font = { name: 'Arial', size: 10, color: { argb: 'FF15251F' } }
      rowNumber += 1

      const productHeader = worksheet.getRow(rowNumber)
      productHeader.values = ['Producto', '', '', 'Cantidad']
      productHeader.height = 19
      productHeader.eachCell({ includeEmpty: true }, (cell) => {
        cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FFFFFFFF' } }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4B6A5B' } }
        cell.alignment = { vertical: 'middle' }
      })
      worksheet.mergeCells(`A${rowNumber}:C${rowNumber}`)
      productHeader.getCell(4).alignment = { horizontal: 'right', vertical: 'middle' }
      rowNumber += 1

      for (const item of pedido.items) {
        worksheet.mergeCells(`A${rowNumber}:C${rowNumber}`)
        const productCell = worksheet.getCell(`A${rowNumber}`)
        productCell.value = item.productoNombre
        productCell.font = { name: 'Arial', size: 10, color: { argb: 'FF15251F' } }
        productCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } }
        productCell.alignment = { vertical: 'middle' }
        const quantityCell = worksheet.getCell(`D${rowNumber}`)
        quantityCell.value = item.cantidad
        quantityCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF15251F' } }
        quantityCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } }
        quantityCell.numFmt = '#,##0'
        quantityCell.alignment = { horizontal: 'right', vertical: 'middle' }
        worksheet.getRow(rowNumber).height = 19
        rowNumber += 1
      }

      for (let cardRow = cardStartRow; cardRow < rowNumber; cardRow += 1) {
        for (let column = 1; column <= 4; column += 1) {
          worksheet.getRow(cardRow).getCell(column).border = {
            top: { style: 'thin', color: { argb: `FF${borderColor}` } },
            bottom: { style: 'thin', color: { argb: `FF${borderColor}` } },
            left: { style: 'thin', color: { argb: `FF${borderColor}` } },
            right: { style: 'thin', color: { argb: `FF${borderColor}` } },
          }
        }
      }
      rowNumber += 1
    }
  }

  const fileBuffer = await workbook.xlsx.writeBuffer()
  const buffer = Buffer.isBuffer(fileBuffer) ? fileBuffer : Buffer.from(fileBuffer)

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="historial-pedidos.xlsx"'
  )
  res.send(buffer)
})

export default router
