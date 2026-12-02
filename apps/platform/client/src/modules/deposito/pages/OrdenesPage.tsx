import { useState, useEffect, useRef, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { Plus, Check, X, Pencil, Trash2 } from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { api, ApiError } from '../lib/api'
import { toast } from '../lib/toast'
import {
  useOrdenes,
  useCreateOrden,
  useAgregarProductosOrden,
  useActualizarCantidadOrden,
  useQuitarOrden,
  useOrdenLotesDisponibles,
  useCoberturasOrdenes,
  useAprobarOrden,
  useRegularizarOrden,
  useRechazarOrden,
  ordenesKeys,
} from '../queries'
import { ProductoSelector, type Producto as ProductoCatalogo } from '../components/ProductoSelector'
import { MERCADOS as MERCADOS_COMPARTIDOS, formatMercadoLabel } from '../components/inventory-shared/mercados'
import { InventoryPageHeader } from '../components/inventory-shared/InventoryPageHeader'
import { LoadingState } from '../components/inventory-shared/inventory-states'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from '../components/ui/Dialog'

import type { OrdenProduccion, Categoria, EstadoOrden, OrdenInput, CoberturaOrden, CoberturaOrdenInput } from '../queries/use-ordenes'
import type { Mercado } from '../components/inventory-shared/mercados'
// ─── Helpers ──────────────────────────────────────────────────────────────────

const CATEGORIA_LABELS: Record<Categoria, string> = {
  droga: 'Droga',
  estuche: 'Estuche',
  etiqueta: 'Etiqueta',
  frasco: 'Frasco',
  material_empaque: 'Tapa',
}

const formatCantidad = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 9 })

function coberturaKey(item: Pick<CoberturaOrdenInput, 'categoria' | 'productoId' | 'mercado'>): string {
  return `${item.categoria}:${item.productoId}:${item.mercado ?? ''}`
}

function CoberturaAviso({ cobertura, solicitada }: { cobertura: CoberturaOrden; solicitada: number }) {
  const faltanteLocal = Math.max(0, Number((solicitada - cobertura.stockLocal).toFixed(9)))
  const faltanteEstimado = Math.max(0, Number((solicitada - cobertura.disponibleEstimado).toFixed(9)))
  return (
    <div role="status" className={`rounded-lg border px-3 py-2 text-xs ${faltanteEstimado > 0 ? 'border-warning/50 bg-warning/10 text-on-surface' : 'border-primary/25 bg-primary-container/10 text-on-surface'}`}>
      <p className="font-semibold">{faltanteEstimado > 0 ? `Faltan ${formatCantidad.format(faltanteEstimado)} para cubrir esta solicitud` : 'Cobertura estimada suficiente'}</p>
      <p className="mt-1">Solicitada: {formatCantidad.format(solicitada)} · En depósito: {formatCantidad.format(cobertura.stockLocal)}{faltanteLocal > 0 ? ` · Faltante físico: ${formatCantidad.format(faltanteLocal)}` : ''}</p>
      {cobertura.demandaPrevia > 0 && <p className="mt-1">Órdenes anteriores pendientes: {formatCantidad.format(cobertura.demandaPrevia)} · Disponible estimado: {formatCantidad.format(cobertura.disponibleEstimado)}</p>}
      {cobertura.saldoZerox !== null && <p className="mt-1">Zerox (saldo registrado, fuera del depósito): {formatCantidad.format(cobertura.saldoZerox)}</p>}
      {faltanteEstimado > 0 && cobertura.pendienteEsteban != null && <div className="mt-2 border-t border-warning/20 pt-2">
        <p className="font-semibold">{cobertura.pendienteEsteban > 0 ? `Esteban tiene ${formatCantidad.format(cobertura.pendienteEsteban)} estuches pendientes de entregar.` : 'Esteban: sin entregas pendientes registradas.'}</p>
        <p className="mt-1">El ingreso al stock se registra desde Actas.</p>
      </div>}
      <p className="mt-1 opacity-75">Estimación informativa; el stock se comprueba otra vez al entregar.</p>
    </div>
  )
}

const MERCADOS_POR_PAIS = MERCADOS_COMPARTIDOS.filter(({ value }) => value !== 'no_exportable')

function needsMercado(cat: Categoria) {
  return cat === 'estuche' || cat === 'etiqueta'
}

function formatFecha(iso: string): string {
  return new Date(iso).toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

function formatVencimiento(iso: string | null): string {
  return iso ? formatFecha(iso) : 'Sin vencimiento'
}

function cantidadPendiente(orden: OrdenProduccion): number {
  return Math.max(0, Number((orden.cantidad - (orden.cantidadEntregada ?? 0)).toFixed(9)))
}

function esEntregaParcial(orden: OrdenProduccion): boolean {
  return orden.estado === 'solicitada' && (orden.cantidadEntregada ?? 0) > 0 && cantidadPendiente(orden) > 0
}

// ─── Chips ────────────────────────────────────────────────────────────────────

const ESTADO_CLASSES: Record<EstadoOrden, string> = {
  solicitada: 'text-warning bg-warning/10',
  aprobada:   'text-primary bg-primary-container/10',
  ejecutada:  'text-success bg-success/10',
  completada: 'text-success bg-success/15',
  rechazada:  'text-error bg-error/10',
}

const ESTADO_LABELS: Record<EstadoOrden, string> = {
  solicitada: 'Solicitada',
  aprobada: 'Aprobada',
  ejecutada: 'Ejecutada',
  completada: 'Completada',
  rechazada: 'Rechazada',
}

function EstadoChip({ orden }: { orden: OrdenProduccion }) {
  const { estado } = orden
  const parcial = esEntregaParcial(orden)
  return (
    <span
      className={`inline-block font-body text-xs font-medium px-2 py-0.5 rounded shrink-0 ${ESTADO_CLASSES[estado]}`}
    >
      {parcial ? 'Solicitada · parcial' : ESTADO_LABELS[estado]}
    </span>
  )
}

function RegularizacionChip({ motivo }: { motivo: string }) {
  return (
    <span
      aria-label={`Regularización: ${motivo}`}
      title={`Regularización: ${motivo}`}
      className="inline-flex max-w-32 shrink items-center gap-1 rounded bg-[#f6dc93]/10 px-2 py-0.5 font-body text-xs font-medium text-[#e8ce7a]"
    >
      <Pencil aria-hidden="true" size={11} strokeWidth={2} />
      <span className="truncate">{motivo}</span>
    </span>
  )
}

// ─── Modal Nueva Orden ────────────────────────────────────────────────────────

const nuevaOrdenSchema = z.object({
  categoria: z.enum(['droga', 'estuche', 'etiqueta', 'frasco', 'material_empaque']),
  productoId: z.string().uuid('Seleccioná un producto del catálogo'),
  productoNombre: z.string().min(2, 'Seleccioná un producto'),
  mercado: z.string().optional(),
  cantidad: z
    .string()
    .min(1, 'Requerido')
    .refine((v) => Number.isFinite(Number(v)) && Number(v) > 0, 'Debe ser una cantidad positiva'),
}).superRefine((data, ctx) => {
  if (data.categoria !== 'droga' && !Number.isInteger(Number(data.cantidad))) {
    ctx.addIssue({ code: 'custom', path: ['cantidad'], message: 'Debe ser un entero para materiales de empaque' })
  }
  if (needsMercado(data.categoria) && !data.mercado) {
    ctx.addIssue({ code: 'custom', path: ['mercado'], message: 'Seleccioná el país' })
  }
})


type NuevaOrdenForm = z.infer<typeof nuevaOrdenSchema>

type OrdenDraft = {
  familia: 'droga' | 'empaque' | null
  form: NuevaOrdenForm
  lineas: Array<OrdenInput & { key: string; productoNombre: string }>
}

type OrdenLinea = OrdenInput & { key: string; productoNombre: string }

const ORDEN_DRAFT_KEY = 'deposito:orden-produccion:borrador:v1'
const EMPTY_ORDEN_FORM: NuevaOrdenForm = { categoria: 'droga', productoId: '', productoNombre: '', mercado: '', cantidad: '' }

function loadOrdenDraft(): OrdenDraft | null {
  try {
    const raw = window.localStorage.getItem(ORDEN_DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<OrdenDraft>
    if (!parsed.form || !Array.isArray(parsed.lineas)) return null
    return {
      familia: parsed.familia === 'droga' || parsed.familia === 'empaque' ? parsed.familia : null,
      form: { ...EMPTY_ORDEN_FORM, ...parsed.form },
      lineas: parsed.lineas.filter((linea): linea is OrdenDraft['lineas'][number] =>
        Boolean(linea && typeof linea.key === 'string' && typeof linea.productoId === 'string' && typeof linea.productoNombre === 'string' && typeof linea.cantidad === 'number'),
      ),
    }
  } catch {
    return null
  }
}

function NuevaOrdenModal({
  open,
  onOpenChange,
  ordenBaseId,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  ordenBaseId?: string
}) {
  const [serverError, setServerError] = useState<string | null>(null)
  const [lineaConfirmada, setLineaConfirmada] = useState<string | null>(null)
  const [consultandoAlEnviar, setConsultandoAlEnviar] = useState(false)
  const [confirmacionFaltantes, setConfirmacionFaltantes] = useState<{ firma: string; faltantes: Array<{ clave: string; nombre: string; cantidad: number }> } | null>(null)
  const envioEnCurso = useRef(false)
  const [familia, setFamilia] = useState<'droga' | 'empaque' | null>(null)
  const createMutation = useCreateOrden()
  const agregarMutation = useAgregarProductosOrden()
  const restoredDraft = useRef(false)
  const categoriaAnterior = useRef<Categoria | null>(null)
  const shouldFocusProducto = useRef(false)
  const shouldFocusCantidad = useRef(false)
  const cantidadInputRef = useRef<HTMLInputElement>(null)

  const {
    register,
    control,
    setValue,
    getValues,
    trigger,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<NuevaOrdenForm>({
    resolver: zodResolver(nuevaOrdenSchema),
    defaultValues: EMPTY_ORDEN_FORM,
  })

  const categoria = useWatch({ control, name: 'categoria' })
  const productoId = useWatch({ control, name: 'productoId' })
  const productoNombre = useWatch({ control, name: 'productoNombre' })
  const mercado = useWatch({ control, name: 'mercado' })
  const cantidad = useWatch({ control, name: 'cantidad' })
  const cantidadRegistration = register('cantidad')
  const [productoSeleccionado, setProductoSeleccionado] = useState<ProductoCatalogo | null>(null)
  const [lineas, setLineas] = useState<OrdenLinea[]>([])
  const cantidadActual = Number(cantidad)
  const lineasParaCobertura = [
    ...lineas,
    ...(productoId && Number.isFinite(cantidadActual) && cantidadActual > 0
      ? [{ categoria, productoId, productoNombre, cantidad: cantidadActual, ...(needsMercado(categoria) && mercado ? { mercado: mercado as Mercado } : {}) }]
      : []),
  ]
  const resumenCobertura = new Map<string, { linea: OrdenInput & { productoNombre: string }; cantidad: number }>()
  for (const linea of lineasParaCobertura) {
    const clave = coberturaKey(linea)
    const previa = resumenCobertura.get(clave)
    resumenCobertura.set(clave, { linea, cantidad: (previa?.cantidad ?? 0) + linea.cantidad })
  }
  const identidadesCobertura = [...resumenCobertura.values()].map(({ linea }) => ({ categoria: linea.categoria, productoId: linea.productoId, ...(linea.mercado ? { mercado: linea.mercado } : {}) }))
  const { data: coberturas, isLoading: cargandoCobertura, isError: errorCobertura } = useCoberturasOrdenes(identidadesCobertura)
  const coberturasPorClave = new Map((Array.isArray(coberturas) ? coberturas : []).map((item) => [coberturaKey(item), item]))
  useEffect(() => {
    if (!open || restoredDraft.current) return
    const draft = loadOrdenDraft()
    if (draft) {
      reset(draft.form)
      setFamilia(draft.familia)
      setLineas(draft.lineas)
    }
    restoredDraft.current = true
  }, [open, reset])

  useEffect(() => {
    if (!open || !restoredDraft.current) return
    const draft: OrdenDraft = { familia, form: getValues(), lineas }
    window.localStorage.setItem(ORDEN_DRAFT_KEY, JSON.stringify(draft))
  }, [familia, categoria, productoId, productoNombre, mercado, cantidad, lineas, getValues, open])

  useEffect(() => {
    if (!open || !restoredDraft.current) return
    const cambioCategoria = categoriaAnterior.current !== null && categoriaAnterior.current !== categoria
    categoriaAnterior.current = categoria
    if (!cambioCategoria) return
    setValue('productoId', '')
    setValue('productoNombre', '')
    if (needsMercado(categoria)) setValue('mercado', '')
    setProductoSeleccionado(null)
  }, [categoria, open, setValue])

  useEffect(() => {
    if (!open || !productoId || !shouldFocusCantidad.current) return
    const frame = requestAnimationFrame(() => {
      cantidadInputRef.current?.focus()
      cantidadInputRef.current?.select()
      shouldFocusCantidad.current = false
    })
    return () => cancelAnimationFrame(frame)
  }, [open, productoId])

  useEffect(() => {
    if (!open || productoId || !shouldFocusProducto.current) return
    const frame = requestAnimationFrame(() => {
      document.getElementById('orden-producto')?.focus()
      shouldFocusProducto.current = false
    })
    return () => cancelAnimationFrame(frame)
  }, [categoria, mercado, open, productoId])

  function seleccionarMercado(nuevoMercado: Mercado) {
    setValue('mercado', nuevoMercado, { shouldValidate: true })
    setValue('productoId', '', { shouldValidate: true })
    setValue('productoNombre', '', { shouldValidate: true })
    setProductoSeleccionado(null)
  }

  function hayProductoEnEdicion(data: NuevaOrdenForm): boolean {
    return Boolean(data.cantidad)
  }

  async function obtenerLineaEnEdicion(): Promise<OrdenLinea | null> {
    const valid = await trigger()
    if (!valid) return null
    const data = getValues()
    if (needsMercado(data.categoria) && !data.mercado) {
      setServerError('Seleccioná el país')
      return null
    }
    return {
      key: `${data.productoId}-${Date.now()}`,
      categoria: data.categoria,
      productoId: data.productoId,
      productoNombre: data.productoNombre,
      cantidad: Number(data.cantidad),
      ...(needsMercado(data.categoria) && data.mercado ? { mercado: data.mercado as Mercado } : {}),
    }
  }

  function limpiarLineaEnEdicion({ conservarProducto = false }: { conservarProducto?: boolean } = {}) {
    if (!conservarProducto) {
      shouldFocusProducto.current = true
      setValue('productoId', '')
      setValue('productoNombre', '')
      setProductoSeleccionado(null)
    }
    setValue('cantidad', '')
  }

  async function agregarLinea(): Promise<void> {
    setServerError(null)
    setLineaConfirmada(null)
    const linea = await obtenerLineaEnEdicion()
    if (!linea) return
    setLineas((current) => [...current, linea])
    setLineaConfirmada('Línea agregada a la solicitud. Se confirmará por separado al descontar stock.')
    limpiarLineaEnEdicion()
  }

  async function onSubmit(confirmarFaltantes = false) {
    if (envioEnCurso.current) return
    envioEnCurso.current = true
    setConsultandoAlEnviar(true)
    setServerError(null)
    setLineaConfirmada(null)
    try {
      const formActual = getValues()
      const lineaEnEdicion = hayProductoEnEdicion(formActual) ? await obtenerLineaEnEdicion() : null
      if (hayProductoEnEdicion(formActual) && !lineaEnEdicion) return
      const items = lineaEnEdicion ? [...lineas, lineaEnEdicion] : lineas
      if (items.length === 0) {
        setServerError('Agregá al menos un producto a la solicitud')
        return
      }
      const itemsParaEnviar = items.map(({ key: _key, productoNombre: _nombre, ...linea }) => linea)
      const agrupadas = new Map<string, { linea: OrdenLinea; cantidad: number }>()
      for (const linea of items) {
        const clave = coberturaKey(linea)
        const previa = agrupadas.get(clave)
        agrupadas.set(clave, { linea, cantidad: (previa?.cantidad ?? 0) + linea.cantidad })
      }
      const consultas = [...agrupadas.values()].map(({ linea }) => ({ categoria: linea.categoria, productoId: linea.productoId, ...(linea.mercado ? { mercado: linea.mercado } : {}) }))
      const coberturaActual = await api.post<CoberturaOrden[]>('/ordenes/coberturas', { items: consultas })
      if (!Array.isArray(coberturaActual) || coberturaActual.length !== consultas.length) throw new Error('No se pudo verificar la disponibilidad. Reintentá antes de enviar.')
      const porClave = new Map(coberturaActual.map((item) => [coberturaKey(item), item]))
      const faltantes = [...agrupadas.entries()].map(([clave, { linea, cantidad }]) => {
        const cobertura = porClave.get(clave)
        if (!cobertura) throw new Error('No se pudo verificar la disponibilidad. Reintentá antes de enviar.')
        return { clave, nombre: `${linea.productoNombre}${linea.mercado ? ` · ${formatMercadoLabel(linea.mercado)}` : ''}`, cantidad: Math.max(0, Number((cantidad - cobertura.disponibleEstimado).toFixed(9))) }
      }).filter((item) => item.cantidad > 0)
      const firma = JSON.stringify({ items: itemsParaEnviar, cobertura: coberturaActual.map(({ categoria: tipo, productoId: id, mercado: pais, stockLocal, demandaPrevia }) => ({ tipo, id, pais, stockLocal, demandaPrevia })) })
      if (faltantes.length > 0 && (!confirmarFaltantes || confirmacionFaltantes?.firma !== firma)) {
        setConfirmacionFaltantes({ firma, faltantes })
        return
      }
      setConfirmacionFaltantes(null)
      const solicitud = ordenBaseId
        ? await agregarMutation.mutateAsync({ id: ordenBaseId, items: itemsParaEnviar })
        : await createMutation.mutateAsync({ items: itemsParaEnviar })
      toast.info(ordenBaseId
        ? `${solicitud.ordenes.length} producto${solicitud.ordenes.length === 1 ? '' : 's'} agregado${solicitud.ordenes.length === 1 ? '' : 's'} a la solicitud.`
        : `Solicitud creada con ${solicitud.ordenes.length} producto${solicitud.ordenes.length === 1 ? '' : 's'}.`)
      window.localStorage.removeItem(ORDEN_DRAFT_KEY)
      reset(EMPTY_ORDEN_FORM)
      setFamilia(null)
      setLineas([])
      restoredDraft.current = false
      categoriaAnterior.current = null
      onOpenChange(false)
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Error al crear la orden')
    } finally {
      envioEnCurso.current = false
      setConsultandoAlEnviar(false)
    }
  }

  function handleOpenChange(next: boolean) {
    if (!next) { setServerError(null); setLineaConfirmada(null); setConfirmacionFaltantes(null); setProductoSeleccionado(null); restoredDraft.current = false; categoriaAnterior.current = null }
    onOpenChange(next)
  }

  function discardDraft() {
    window.localStorage.removeItem(ORDEN_DRAFT_KEY)
    reset(EMPTY_ORDEN_FORM)
    setFamilia(null)
    setLineas([])
    setProductoSeleccionado(null)
    setServerError(null)
    setLineaConfirmada(null)
    setConfirmacionFaltantes(null)
  }

  function cancelarOrden() {
    discardDraft()
    restoredDraft.current = false
    categoriaAnterior.current = null
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{ordenBaseId ? 'Agregar productos a la solicitud' : 'Nueva orden de producción'}</DialogTitle>
          <DialogDescription>
            {ordenBaseId ? 'Los productos se agregan mientras la solicitud siga pendiente de aprobación.' : 'Solicitá insumos al encargado. La orden quedará pendiente de aprobación.'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-container-high px-3 py-2 text-xs text-on-surface-variant">
          <span>El borrador se guarda automáticamente aunque cierres esta pantalla.</span>
          <button type="button" onClick={discardDraft} className="btn-press shrink-0 font-semibold text-error hover:underline">Descartar</button>
        </div>

        <form onSubmit={(event) => { event.preventDefault(); void onSubmit() }} noValidate className="space-y-4">
          {/* Categoría */}
          <div className="space-y-1">
            <label className="font-body text-on-surface-variant text-xs uppercase tracking-widest font-medium">
              ¿Qué necesitás?
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { setFamilia('droga'); setValue('categoria', 'droga') }} className={`btn-press input-field ${familia === 'droga' ? 'ring-1 ring-primary' : ''}`}>Drogas</button>
              <button type="button" onClick={() => { setFamilia('empaque'); setValue('categoria', categoria === 'droga' ? 'frasco' : categoria) }} className={`btn-press input-field ${familia === 'empaque' ? 'ring-1 ring-primary' : ''}`}>Material de Empaque</button>
            </div>
            {familia === 'empaque' && (
              <div className="flex gap-2 pt-2 animate-reveal">
                {(['frasco', 'estuche', 'etiqueta', 'material_empaque'] as const).map((tipo) => (
                  <button key={tipo} type="button" onClick={() => setValue('categoria', tipo)} className={`btn-press px-3 py-2 rounded text-xs capitalize ${categoria === tipo ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface'}`}>{tipo === 'material_empaque' ? 'Tapas' : tipo}</button>
                ))}
              </div>
            )}
          </div>

          {familia && <>
          {needsMercado(categoria) && (
            <fieldset className="space-y-2 animate-reveal">
              <legend className="font-body text-on-surface-variant text-xs uppercase tracking-widest font-medium">
                País
              </legend>
              <div className="flex flex-wrap gap-2" aria-label="Elegí el país del insumo">
                {MERCADOS_POR_PAIS.map(({ value, label }) => {
                  const selected = mercado === value
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => seleccionarMercado(value)}
                      className={`btn-press rounded-lg border px-3 py-2 font-body text-xs font-medium transition-colors ${
                        selected
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-outline-variant bg-surface-container-high text-on-surface hover:border-primary'
                      }`}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
              {errors.mercado && <p className="font-body text-error text-xs">{errors.mercado.message}</p>}
            </fieldset>
          )}

          {/* Producto (fuzzy search) */}
          <div className="space-y-1">
            <label className="font-body text-on-surface-variant text-xs uppercase tracking-widest font-medium">
              Producto
            </label>
            <ProductoSelector
              id="orden-producto"
              key={`${categoria}-${mercado || 'sin-pais'}-${productoId ?? 'empty'}`}
              categoria={categoria}
              soloTapas={categoria === 'material_empaque'}
              expandirMercados={false}
              mercadoFiltro={needsMercado(categoria) && mercado ? mercado as Mercado : null}
              displayValue={productoNombre}
              onChange={(id, nombre, producto) => {
                shouldFocusCantidad.current = Boolean(id)
                setValue('productoId', id ?? '', { shouldValidate: true })
                setValue('productoNombre', nombre, { shouldValidate: true })
                setProductoSeleccionado(producto ?? null)
              }}
              placeholder={needsMercado(categoria) && !mercado
                ? 'Primero seleccioná un país'
                : `Buscá un ${CATEGORIA_LABELS[categoria].toLowerCase()}...`}
              disabled={needsMercado(categoria) && !mercado}
            />
            {errors.productoNombre && (
              <p className="font-body text-error text-xs">{errors.productoNombre.message}</p>
            )}
            {productoSeleccionado && (
              <p role="status" className="mt-2 rounded-lg border border-primary/20 bg-primary-container/10 px-3 py-2 text-xs text-on-surface-variant animate-reveal">
                <strong className="text-on-surface">Seleccionado:</strong>{' '}
                {CATEGORIA_LABELS[productoSeleccionado.categoria as Categoria]} · {productoSeleccionado.codigo ?? 'sin código'}
                {mercado && needsMercado(categoria) && <>{' '}· {formatMercadoLabel(mercado as Mercado)} · Stock disponible: {productoSeleccionado.stockPorMercado?.[mercado as Mercado] ?? 0}</>}
              </p>
            )}
          </div>

          {/* Cantidad */}
          <div className="space-y-1">
            <label htmlFor="orden-cantidad" className="font-body text-on-surface-variant text-xs uppercase tracking-widest font-medium">
              Cantidad
            </label>
            <input
              id="orden-cantidad"
              {...cantidadRegistration}
              ref={(element) => {
                cantidadRegistration.ref(element)
                cantidadInputRef.current = element
              }}
              type="number"
              min={categoria === 'droga' ? '0.001' : '1'}
              step={categoria === 'droga' ? 'any' : '1'}
              placeholder="0"
              autoComplete="off"
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void agregarLinea()
                }
              }}
              className="input-field"
            />
            <p className="font-body text-xs text-on-surface-variant">Confirmá la cantidad para seguir cargando. Cada confirmación queda como una línea independiente. También podés usar la tecla Enter.</p>
            {errors.cantidad && <p className="font-body text-error text-xs">{errors.cantidad.message}</p>}
          </div>

          <button type="button" onClick={() => void agregarLinea()} className="btn-secondary btn-press w-full py-2.5 text-sm">
            + Confirmar producto y cargar otro
          </button>

          {lineas.length > 0 && (
            <section aria-label="Productos de la solicitud" className="rounded-xl border border-outline-variant/50 bg-surface-container-low p-3 animate-reveal">
              <div className="mb-2 flex items-center justify-between gap-2"><p className="font-body text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Productos agregados</p><span className="font-body text-xs text-primary">{lineas.length}</span></div>
              <div className="space-y-2">
                {lineas.map((linea) => <div key={linea.key} className="flex items-center justify-between gap-3 rounded-lg bg-surface-container-high px-3 py-2 animate-reveal"><div className="min-w-0"><p className="truncate text-sm font-semibold text-on-surface">{linea.productoNombre}</p><p className="text-xs text-on-surface-variant">{CATEGORIA_LABELS[linea.categoria]}{linea.mercado ? ` · ${formatMercadoLabel(linea.mercado)}` : ''} · {linea.cantidad}</p></div><button type="button" aria-label={`Quitar ${linea.productoNombre}`} onClick={() => setLineas((current) => current.filter((candidate) => candidate.key !== linea.key))} className="btn-press rounded p-1.5 text-error hover:bg-error/10"><X size={16} /></button></div>)}
              </div>
            </section>
          )}

          {resumenCobertura.size > 0 && (
            <section aria-label="Cobertura de la solicitud" className="space-y-2 rounded-xl border border-outline-variant/50 bg-surface-container-low p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Cobertura antes de enviar</p>
              {[...resumenCobertura.entries()].map(([clave, resumen]) => (
                <div key={clave} className="space-y-1">
                  <p className="text-xs font-semibold text-on-surface">{resumen.linea.productoNombre}{resumen.linea.mercado ? ` · ${formatMercadoLabel(resumen.linea.mercado)}` : ''}</p>
                  {coberturasPorClave.get(clave)
                    ? <CoberturaAviso cobertura={coberturasPorClave.get(clave)!} solicitada={resumen.cantidad} />
                    : <p role="status" className="text-xs text-warning">{errorCobertura ? 'No se pudo verificar la disponibilidad. Reintentá antes de enviar.' : cargandoCobertura ? 'Consultando stock y órdenes pendientes…' : 'Esperando información de stock…'}</p>}
                </div>
              ))}
            </section>
          )}

          {serverError && (
            <div className="bg-error/10 text-error font-body text-sm px-4 py-3 rounded animate-reveal">{serverError}</div>
          )}
          {lineaConfirmada && (
            <div role="status" className="flex items-center gap-2 rounded bg-primary-container/15 px-4 py-3 font-body text-sm text-primary animate-reveal">
              <Check size={16} aria-hidden="true" className="animate-check-pop" />
              {lineaConfirmada}
            </div>
          )}
          {confirmacionFaltantes && (
            <div role="alert" className="space-y-2 rounded-lg border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-on-surface">
              <p className="font-semibold">La solicitud supera la cobertura estimada</p>
              {confirmacionFaltantes.faltantes.map((item) => <p key={item.clave}>{item.nombre}: faltan {formatCantidad.format(item.cantidad)}</p>)}
              <p className="text-xs">Podés enviarla para dejar la necesidad registrada. El stock se volverá a comprobar antes de entregar.</p>
              <div className="flex gap-2">
                <button type="button" disabled={consultandoAlEnviar} onClick={() => void onSubmit(true)} className="btn-primary btn-press rounded px-3 py-1.5 text-xs disabled:opacity-50">Enviar con faltantes</button>
                <button type="button" disabled={consultandoAlEnviar} onClick={() => setConfirmacionFaltantes(null)} className="btn-press rounded bg-surface-container-high px-3 py-1.5 text-xs">Revisar cantidades</button>
              </div>
            </div>
          )}

          </>}

          {familia ? <div className="flex gap-3 pt-1">
            <button type="submit" disabled={isSubmitting || consultandoAlEnviar || createMutation.isPending || agregarMutation.isPending || (lineas.length === 0 && !hayProductoEnEdicion(getValues()))} className="btn-primary btn-press flex-1 py-2.5 text-sm">
              {consultandoAlEnviar ? 'Verificando stock…' : isSubmitting || createMutation.isPending || agregarMutation.isPending
                ? 'Guardando...'
                : ordenBaseId ? `Agregar productos${lineas.length > 0 ? ` (${lineas.length})` : ''}` : `Enviar solicitud${lineas.length > 0 ? ` (${lineas.length})` : ''}`}
            </button>
            <button
              type="button"
              onClick={cancelarOrden}
              className="btn-press flex-1 py-2.5 text-sm font-semibold rounded text-on-surface-variant bg-surface-container-high hover:bg-surface-bright transition-colors"
            >
              Cancelar
            </button>
          </div> : <div className="flex justify-end pt-1"><button type="button" onClick={cancelarOrden} className="btn-press px-4 py-2 text-sm rounded text-on-surface-variant bg-surface-container-high">Cancelar</button></div>}
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── Modal Rechazar ───────────────────────────────────────────────────────────

function RechazarModal({
  orden,
  actionBusy,
  onPendingChange,
}: {
  orden: OrdenProduccion
  actionBusy: boolean
  onPendingChange: (pending: boolean) => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rejectMutation = useRechazarOrden()

  async function handleRechazar() {
    setError(null)
    onPendingChange(true)
    try {
      await rejectMutation.mutateAsync({ id: orden.id })
      toast.success(`Orden "${orden.productoNombre}" rechazada.`)
      setConfirming(false)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al rechazar')
    } finally {
      onPendingChange(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => { setConfirming(true); setError(null) }}
        disabled={actionBusy || rejectMutation.isPending}
        className="btn-press flex items-center gap-1.5 px-3 py-1.5 rounded font-semibold text-xs transition-colors text-error bg-error/10"
      >
        <X size={12} strokeWidth={2} />
        Rechazar
      </button>
      {confirming && <div className="flex items-center gap-2 animate-reveal">
        <span className="text-xs text-on-surface-variant">¿Rechazar esta orden?</span>
        <button type="button" onClick={handleRechazar} disabled={rejectMutation.isPending} className="btn-press px-3 py-1.5 rounded text-xs bg-error text-white disabled:opacity-50">{rejectMutation.isPending ? 'Rechazando…' : 'Confirmar'}</button>
        <button type="button" onClick={() => setConfirming(false)} disabled={rejectMutation.isPending} className="btn-press px-3 py-1.5 rounded text-xs bg-surface-container-high text-on-surface">Cancelar</button>
      </div>}
      {error && <div className="text-xs text-error animate-reveal">{error}</div>}
    </>
  )
}

function RegularizarOrdenModal({ orden }: { orden: OrdenProduccion }) {
  const [open, setOpen] = useState(false)
  const [cantidadEntregada, setCantidadEntregada] = useState(String(orden.cantidadEntregada ?? orden.cantidad))
  const [tipoMotivo, setTipoMotivo] = useState<'ajuste' | 'otro'>('ajuste')
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const regularizarMutation = useRegularizarOrden()
  const registrada = orden.cantidadEntregada ?? 0
  const cantidadNueva = Number(cantidadEntregada)
  const diferencia = Number.isFinite(cantidadNueva) ? Number((cantidadNueva - registrada).toFixed(9)) : 0

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (next) {
      setCantidadEntregada(String(registrada))
      setTipoMotivo('ajuste')
      setMotivo('')
      setError(null)
    }
  }

  async function regularizar() {
    if (!Number.isFinite(cantidadNueva) || cantidadNueva <= 0 || (orden.categoria !== 'droga' && !Number.isInteger(cantidadNueva))) {
      setError(orden.categoria === 'droga' ? 'Ingresá una cantidad positiva.' : 'Ingresá una cantidad entera positiva.')
      return
    }
    if (tipoMotivo === 'otro' && motivo.trim().length < 3) {
      setError('Indicá brevemente el motivo de la regularización.')
      return
    }
    setError(null)
    try {
      await regularizarMutation.mutateAsync({
        id: orden.id,
        cantidadEntregada: cantidadNueva,
        motivo: tipoMotivo === 'ajuste' ? 'Ajuste' : motivo.trim(),
      })
      toast.success(`Orden "${orden.productoNombre}" regularizada.`)
      setOpen(false)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo regularizar la orden')
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="Regularizar"
        title="Regularizar"
        onClick={() => handleOpenChange(true)}
        className="btn-press inline-flex size-8 items-center justify-center rounded-md border border-[#e5c76f]/45 bg-[#f6dc93] text-[#5e4a0a] shadow-sm transition-colors hover:bg-[#eed183] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f6dc93]"
      >
        <Pencil aria-hidden="true" size={14} strokeWidth={2} />
      </button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent>
        <DialogHeader>
          <DialogTitle>Regularizar orden</DialogTitle>
          <DialogDescription>
            Registrá lo que realmente se produjo o entregó. El stock se ajustará solo por la diferencia y el motivo quedará trazado.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 rounded-lg bg-surface-container-high p-3 text-xs">
            <div><p className="text-on-surface-variant">Entregada registrada</p><p className="mt-1 font-semibold tabular-nums text-on-surface">{registrada}</p></div>
            <div><p className="text-on-surface-variant">Efecto en stock</p><p className={`mt-1 font-semibold tabular-nums ${diferencia > 0 ? 'text-warning' : diferencia < 0 ? 'text-primary' : 'text-on-surface'}`}>
              {diferencia > 0 ? `Descontar ${diferencia}` : diferencia < 0 ? `Reintegrar ${Math.abs(diferencia)}` : 'Sin cambio'}
            </p></div>
          </div>
          <div className="space-y-1">
            <label htmlFor={`regularizar-cantidad-${orden.id}`} className="block text-xs font-semibold text-on-surface">Cantidad realmente entregada</label>
            <input id={`regularizar-cantidad-${orden.id}`} type="number" min={orden.categoria === 'droga' ? '0.001' : '1'} step={orden.categoria === 'droga' ? 'any' : '1'} value={cantidadEntregada} onChange={(event) => setCantidadEntregada(event.target.value)} disabled={regularizarMutation.isPending} className="input-field w-full py-2 text-sm" />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold text-on-surface">Motivo de la regularización</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={tipoMotivo === 'ajuste'}
                onClick={() => { setTipoMotivo('ajuste'); setError(null) }}
                disabled={regularizarMutation.isPending}
                className={`btn-press flex min-h-11 items-center gap-2 rounded border px-3 text-left text-sm font-semibold transition-colors ${tipoMotivo === 'ajuste' ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant bg-surface-container-high text-on-surface-variant hover:border-primary/50'}`}
              >
                <span className={`flex size-5 items-center justify-center rounded border ${tipoMotivo === 'ajuste' ? 'border-primary bg-primary text-primary-foreground' : 'border-outline-variant'}`}>
                  {tipoMotivo === 'ajuste' && <Check size={14} />}
                </span>
                Ajuste
              </button>
              <button
                type="button"
                aria-pressed={tipoMotivo === 'otro'}
                onClick={() => { setTipoMotivo('otro'); setError(null) }}
                disabled={regularizarMutation.isPending}
                className={`btn-press flex min-h-11 items-center gap-2 rounded border px-3 text-left text-sm font-semibold transition-colors ${tipoMotivo === 'otro' ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant bg-surface-container-high text-on-surface-variant hover:border-primary/50'}`}
              >
                <span className={`flex size-5 items-center justify-center rounded border ${tipoMotivo === 'otro' ? 'border-primary bg-primary text-primary-foreground' : 'border-outline-variant'}`}>
                  {tipoMotivo === 'otro' && <Check size={14} />}
                </span>
                Otro motivo
              </button>
            </div>
          </fieldset>
          {tipoMotivo === 'otro' && (
            <div className="space-y-1">
              <label htmlFor={`regularizar-motivo-${orden.id}`} className="block text-xs font-semibold text-on-surface">Detalle del otro motivo</label>
              <textarea id={`regularizar-motivo-${orden.id}`} value={motivo} onChange={(event) => setMotivo(event.target.value)} disabled={regularizarMutation.isPending} maxLength={500} rows={3} className="input-field w-full resize-y py-2 text-sm" placeholder="Ej.: producción final menor por merma" />
            </div>
          )}
          {error && <p className="text-xs text-error animate-reveal">{error}</p>}
          <div className="flex justify-end gap-2">
            <DialogClose asChild><button type="button" disabled={regularizarMutation.isPending} className="btn-press rounded bg-surface-container-high px-3 py-2 text-xs font-semibold text-on-surface">Cancelar</button></DialogClose>
            <button type="button" onClick={() => void regularizar()} disabled={regularizarMutation.isPending} className="btn-primary btn-press px-3 py-2 text-xs disabled:opacity-50">{regularizarMutation.isPending ? 'Regularizando…' : 'Confirmar regularización'}</button>
          </div>
        </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

function EditarOrdenPendiente({ orden }: { orden: OrdenProduccion }) {
  const actualizarMutation = useActualizarCantidadOrden()
  const quitarMutation = useQuitarOrden()
  const [editing, setEditing] = useState(false)
  const [confirmingRemove, setConfirmingRemove] = useState(false)
  const [cantidad, setCantidad] = useState(String(orden.cantidad))
  const [error, setError] = useState<string | null>(null)

  async function guardarCantidad() {
    const nuevaCantidad = Number(cantidad)
    if (!Number.isFinite(nuevaCantidad) || nuevaCantidad <= 0 || (orden.categoria !== 'droga' && !Number.isInteger(nuevaCantidad))) {
      setError(orden.categoria === 'droga' ? 'Ingresá una cantidad positiva.' : 'Ingresá una cantidad entera positiva.')
      return
    }
    setError(null)
    try {
      await actualizarMutation.mutateAsync({ id: orden.id, cantidad: nuevaCantidad })
      toast.success(`Cantidad de "${orden.productoNombre}" actualizada.`)
      setEditing(false)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar la cantidad')
    }
  }

  async function quitarProducto() {
    setError(null)
    try {
      await quitarMutation.mutateAsync(orden.id)
      toast.success(`"${orden.productoNombre}" fue quitado de la solicitud.`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo quitar el producto')
    }
  }

  if (editing) {
    return (
      <div className="space-y-2 rounded-lg border border-outline-variant/50 bg-surface-container-high p-3 animate-reveal">
        <label htmlFor={`editar-cantidad-${orden.id}`} className="block text-xs font-semibold text-on-surface">Cantidad solicitada</label>
        <input
          id={`editar-cantidad-${orden.id}`}
          type="number"
          min={orden.categoria === 'droga' ? '0.001' : '1'}
          step={orden.categoria === 'droga' ? 'any' : '1'}
          value={cantidad}
          onChange={(event) => setCantidad(event.target.value)}
          disabled={actualizarMutation.isPending}
          className="input-field w-full py-2 text-sm"
        />
        <div className="flex gap-2">
          <button type="button" onClick={() => void guardarCantidad()} disabled={actualizarMutation.isPending} className="btn-primary btn-press px-3 py-1.5 text-xs disabled:opacity-50">{actualizarMutation.isPending ? 'Guardando...' : 'Guardar'}</button>
          <button type="button" onClick={() => { setEditing(false); setCantidad(String(orden.cantidad)); setError(null) }} disabled={actualizarMutation.isPending} className="btn-press rounded bg-surface-bright px-3 py-1.5 text-xs text-on-surface">Cancelar</button>
        </div>
        {error && <p className="text-xs text-error animate-reveal">{error}</p>}
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => { setEditing(true); setConfirmingRemove(false); setError(null) }} disabled={quitarMutation.isPending} className="btn-press flex items-center gap-1.5 rounded bg-surface-container-high px-3 py-1.5 text-xs font-semibold text-on-surface-variant"><Pencil size={12} />Editar cantidad</button>
        <button type="button" onClick={() => { setConfirmingRemove(true); setError(null) }} disabled={quitarMutation.isPending} className="btn-press flex items-center gap-1.5 rounded bg-error/10 px-3 py-1.5 text-xs font-semibold text-error"><Trash2 size={12} />Quitar</button>
      </div>
      {confirmingRemove && <div className="flex flex-wrap items-center gap-2 animate-reveal"><span className="text-xs text-on-surface-variant">¿Quitar este producto?</span><button type="button" onClick={() => void quitarProducto()} disabled={quitarMutation.isPending} className="btn-press rounded bg-error px-3 py-1.5 text-xs text-white disabled:opacity-50">{quitarMutation.isPending ? 'Quitando...' : 'Confirmar'}</button><button type="button" onClick={() => setConfirmingRemove(false)} disabled={quitarMutation.isPending} className="btn-press rounded bg-surface-container-high px-3 py-1.5 text-xs text-on-surface">Cancelar</button></div>}
      {error && <p className="text-xs text-error animate-reveal">{error}</p>}
    </div>
  )
}

// ─── Orden card ───────────────────────────────────────────────────────────────

function OrdenCard({
  orden,
  canAprobarPerm,
  canRechazarPerm,
  canRegularizarPerm,
  canEditar,
  cobertura,
  errorCobertura,
  completandoSolicitud = false,
  onEntregaCompleta,
}: {
  orden: OrdenProduccion
  canAprobarPerm: boolean
  canRechazarPerm: boolean
  canRegularizarPerm: boolean
  canEditar: boolean
  cobertura?: CoberturaOrden
  errorCobertura: boolean
  completandoSolicitud?: boolean
  onEntregaCompleta?: (ordenId: string) => void
}) {
  const approveMutation = useAprobarOrden()
  const queryClient = useQueryClient()
  const [rejectPending, setRejectPending] = useState(false)
  const [confirmandoParcial, setConfirmandoParcial] = useState(false)
  const [entregaParcialManual, setEntregaParcialManual] = useState(false)
  const [cantidadEntregaManual, setCantidadEntregaManual] = useState('')
  const [loteIdPreferido, setLoteIdPreferido] = useState('')
  const { data: lotesDisponibles = [], isLoading: cargandoLotes } = useOrdenLotesDisponibles(
    canAprobarPerm && orden.estado === 'solicitada' && orden.categoria === 'droga' ? orden.id : undefined,
  )
  const actionBusy = approveMutation.isPending || rejectPending || completandoSolicitud

  async function handleAction(confirmarParcial = false, cantidadElegida?: number) {
    const entregaFisica = cobertura ? Math.min(cantidadPendiente(orden), cobertura.stockLocal) : null
    if (!confirmarParcial && entregaFisica !== null && entregaFisica > 0 && entregaFisica < cantidadPendiente(orden)) {
      setConfirmandoParcial(true)
      return
    }
    try {
      const result = await approveMutation.mutateAsync({
        id: orden.id,
        loteIdPreferido: loteIdPreferido || undefined,
        ...(cantidadElegida !== undefined
          ? { cantidadEntregaSolicitada: cantidadElegida }
          : confirmarParcial && entregaFisica !== null && entregaFisica > 0
            ? { cantidadParcialConfirmada: entregaFisica }
            : {}),
      })
      setConfirmandoParcial(false)
      setEntregaParcialManual(false)
      if (result.pendiente <= 0) onEntregaCompleta?.(orden.id)
      if (result.pendiente > 0) {
        if (result.cantidadDescontada > 0) {
          toast.info(`Entrega parcial: ${result.cantidadDescontada}. Quedan ${result.pendiente} de "${orden.productoNombre}".`)
        } else {
          toast.info(`Sin stock disponible. "${orden.productoNombre}" queda pendiente por ${result.pendiente}.`)
        }
      } else {
        toast.success(`Orden "${orden.productoNombre}" aprobada.`)
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && cantidadElegida !== undefined) {
        void queryClient.invalidateQueries({ queryKey: ordenesKeys.all })
      }
      if (err instanceof ApiError && err.status === 409 && err.message.includes('entrega parcial requiere confirmación')) {
        setEntregaParcialManual(false)
        setConfirmandoParcial(true)
        void queryClient.invalidateQueries({ queryKey: ordenesKeys.all })
        toast.warning('El stock cambió. Revisá la entrega parcial antes de confirmarla.')
        return
      }
      toast.error(err instanceof ApiError ? err.message : 'Error al procesar la acción')
    }
  }

  const canAprobar = canAprobarPerm && orden.estado === 'solicitada'
  const canRechazar = canRechazarPerm && orden.estado === 'solicitada'
  const canRegularizar = canRegularizarPerm && orden.estado !== 'rechazada' && (orden.cantidadEntregada ?? 0) > 0

  return (
    <article className="animate-reveal space-y-4 rounded-xl border border-outline-variant/60 bg-surface-container-high/70 p-4 shadow-sm transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-px hover:border-primary/30 hover:shadow-float">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-body text-on-surface text-sm font-medium truncate">{orden.productoNombre}</p>
          <p className="font-body text-on-surface-variant text-xs mt-0.5">
            {CATEGORIA_LABELS[orden.categoria]}
            {orden.mercado && ` · ${formatMercadoLabel(orden.mercado)}`}
          </p>
        </div>
        <div className="flex min-w-0 shrink-0 items-center gap-1.5">
          <EstadoChip orden={orden} />
          {orden.motivoAjuste && <RegularizacionChip motivo={orden.motivoAjuste} />}
        </div>
      </div>

      {/* Data */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-y border-outline-variant/30 py-3">
        <div>
          <p className="font-body text-on-surface-variant text-xs uppercase tracking-widest">Solicitada</p>
          <p className="font-body text-on-surface text-sm tabular-nums font-medium">{orden.cantidad}</p>
        </div>
        {(orden.cantidadEntregada ?? 0) > 0 && (
          <>
            <div>
              <p className="font-body text-on-surface-variant text-xs uppercase tracking-widest">Entregada</p>
              <p className="font-body text-sm tabular-nums font-medium text-primary">{orden.cantidadEntregada}</p>
            </div>
            {cantidadPendiente(orden) > 0 && (
              <div>
                <p className="font-body text-on-surface-variant text-xs uppercase tracking-widest">Pendiente</p>
                <p className="font-body text-sm tabular-nums font-medium text-warning">{cantidadPendiente(orden)}</p>
              </div>
            )}
          </>
        )}
        <div>
          <p className="font-body text-on-surface-variant text-xs uppercase tracking-widest">Solicitante</p>
          <p className="font-body text-on-surface text-sm">{orden.solicitante.name}</p>
        </div>
        <div>
          <p className="font-body text-on-surface-variant text-xs uppercase tracking-widest">Fecha</p>
          <p className="font-body text-on-surface text-sm tabular-nums">{formatFecha(orden.createdAt)}</p>
        </div>
        {orden.aprobador && (
          <div>
            <p className="font-body text-on-surface-variant text-xs uppercase tracking-widest">
              {orden.estado === 'rechazada' ? 'Rechazada por' : 'Aprobada por'}
            </p>
            <p className="font-body text-on-surface text-sm">{orden.aprobador.name}</p>
          </div>
        )}
      </div>

      {orden.motivoRechazo && (
        <div className="rounded px-3 py-2 bg-error/5">
          <p className="font-body text-xs text-error">
            <span className="font-semibold">Motivo: </span>
            {orden.motivoRechazo}
          </p>
        </div>
      )}

      {canEditar && <EditarOrdenPendiente orden={orden} />}

      {orden.estado === 'solicitada' && (cobertura
        ? <CoberturaAviso cobertura={cobertura} solicitada={cantidadPendiente(orden)} />
        : <p role="status" className="text-xs text-warning">{!orden.productoId ? 'Orden antigua sin producto vinculado: verificá el stock al entregar.' : errorCobertura ? 'No se pudo consultar la cobertura: verificá el stock antes de entregar.' : 'Consultando cobertura de stock…'}</p>)}

      {canAprobar && orden.categoria === 'droga' && (
        <fieldset aria-label="Lote para despachar" className="space-y-2 rounded-xl border border-primary/20 bg-primary-container/5 p-3 animate-reveal">
          <legend className="px-1 font-body text-xs font-semibold text-on-surface">Elegí el lote para despachar</legend>
          <div className="grid gap-2">
            <button
              type="button"
              aria-pressed={loteIdPreferido === ''}
              onClick={() => setLoteIdPreferido('')}
              disabled={actionBusy || cargandoLotes}
              className={`btn-press flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors disabled:opacity-50 ${
                loteIdPreferido === ''
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-outline-variant/60 bg-surface-container-high text-on-surface-variant hover:border-primary/50'
              }`}
            >
              <span className="font-semibold">Automático</span><span>FEFO</span>
            </button>
            {lotesDisponibles.map((lote) => {
              const selected = loteIdPreferido === lote.id
              return (
                <button
                  key={lote.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setLoteIdPreferido(lote.id)}
                  disabled={actionBusy || cargandoLotes}
                  className={`btn-press grid grid-cols-[1fr_auto] items-center gap-x-3 rounded-lg border px-3 py-2 text-left text-xs transition-colors disabled:opacity-50 ${
                    selected
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-outline-variant/60 bg-surface-container-high text-on-surface hover:border-primary/50'
                  }`}
                >
                  <span className="font-semibold">{lote.lote ?? 'Sin número'}</span>
                  <span className="font-mono font-semibold tabular-nums">{lote.cantidad}</span>
                  <span className="col-span-2 mt-0.5 text-on-surface-variant">Vto. {formatVencimiento(lote.vencimiento)}</span>
                </button>
              )
            })}
          </div>
          <p className="font-body text-xs text-on-surface-variant">
            {cargandoLotes ? 'Cargando lotes disponibles…' : lotesDisponibles.length === 0 ? 'No hay lotes con saldo para esta droga.' : loteIdPreferido ? 'Se descontará primero el lote elegido.' : 'Sin selección, se descuenta por vencimiento más próximo.'}
          </p>
        </fieldset>
      )}

      {/* Actions */}
      {(canAprobar || canRechazar || canRegularizar) && (
        <div aria-label="Acciones de la orden" className="flex flex-wrap items-center gap-2 pt-1">
          {canRegularizar && <RegularizarOrdenModal orden={orden} />}
          {canAprobar && (
            <>
              <button
                type="button"
                onClick={() => void handleAction()}
                disabled={actionBusy}
                className="btn-press flex items-center gap-1.5 px-3 py-1.5 rounded font-semibold text-xs disabled:opacity-50 transition-opacity text-primary bg-primary-container/10"
              >
                <Check size={12} strokeWidth={2} />
                {approveMutation.isPending ? 'Entregando...' : esEntregaParcial(orden) ? 'Entregar saldo' : 'Entregar stock'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCantidadEntregaManual(String(Math.min(cantidadPendiente(orden), cobertura?.stockLocal ?? 0)))
                  setEntregaParcialManual(true)
                  setConfirmandoParcial(false)
                }}
                disabled={actionBusy || !cobertura || cobertura.stockLocal <= 0 || cantidadPendiente(orden) <= 0}
                className="btn-press rounded border border-outline-variant/60 px-3 py-1.5 text-xs font-semibold text-on-surface-variant disabled:opacity-50"
              >
                Entrega parcial
              </button>
            </>
          )}
          {canRechazar && (
            <RechazarModal orden={orden} actionBusy={actionBusy} onPendingChange={setRejectPending} />
          )}
        </div>
      )}
      {canAprobar && confirmandoParcial && (
        <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-xs text-on-surface">
          <p className="font-semibold">Confirmar entrega parcial</p>
          <p className="mt-1">Se necesitan {formatCantidad.format(cantidadPendiente(orden))} y hay {cobertura ? formatCantidad.format(cobertura.stockLocal) : 'stock por consultar'} en depósito. El resto quedará pendiente.</p>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={actionBusy || !cobertura || cobertura.stockLocal <= 0} onClick={() => void handleAction(true)} className="btn-primary btn-press rounded px-3 py-1.5 disabled:opacity-50">{cobertura ? `Entregar ${formatCantidad.format(Math.min(cantidadPendiente(orden), cobertura.stockLocal))}` : 'Consultando…'}</button>
            <button type="button" disabled={actionBusy} onClick={() => setConfirmandoParcial(false)} className="btn-press rounded bg-surface-container-high px-3 py-1.5">Cancelar</button>
          </div>
        </div>
      )}
      {canAprobar && entregaParcialManual && cobertura && (
        <div className="space-y-2 rounded-lg border border-primary/30 bg-primary-container/5 p-3 text-xs text-on-surface animate-reveal">
          <label htmlFor={`cantidad-entrega-parcial-${orden.id}`} className="block font-semibold">Cantidad que se entrega ahora</label>
          <input
            id={`cantidad-entrega-parcial-${orden.id}`}
            type="number"
            min={orden.categoria === 'droga' ? '0.001' : '1'}
            max={Math.min(cantidadPendiente(orden), cobertura.stockLocal)}
            step={orden.categoria === 'droga' ? 'any' : '1'}
            inputMode="decimal"
            value={cantidadEntregaManual}
            onChange={(event) => setCantidadEntregaManual(event.target.value)}
            disabled={actionBusy}
            className="input-field w-full py-2 text-sm"
          />
          <p className="text-on-surface-variant">
            Pendiente: {formatCantidad.format(cantidadPendiente(orden))} · Disponible: {formatCantidad.format(cobertura.stockLocal)} · Quedará pendiente: {formatCantidad.format(Math.max(0, cantidadPendiente(orden) - (Number(cantidadEntregaManual) || 0)))}
          </p>
          {(() => {
            const cantidad = Number(cantidadEntregaManual)
            const maximo = Math.min(cantidadPendiente(orden), cobertura.stockLocal)
            const cantidadValida = Number.isFinite(cantidad) && cantidad > 0 && cantidad <= maximo && (orden.categoria === 'droga' || Number.isInteger(cantidad))
            return (
              <div className="flex gap-2">
                <button type="button" disabled={actionBusy || !cantidadValida} onClick={() => void handleAction(true, cantidad)} className="btn-primary btn-press rounded px-3 py-1.5 disabled:opacity-50">
                  {approveMutation.isPending ? 'Registrando...' : 'Confirmar entrega'}
                </button>
                <button type="button" disabled={actionBusy} onClick={() => setEntregaParcialManual(false)} className="btn-press rounded bg-surface-container-high px-3 py-1.5">Cancelar</button>
              </div>
            )
          })()}
        </div>
      )}
    </article>
  )
}

function SolicitudCard({
  grupoId,
  ordenes,
  canAprobarPerm,
  canRechazarPerm,
  canRegularizarPerm,
  coberturasPorOrden,
  errorCobertura,
  onAgregarProductos,
  completandoSolicitud = false,
  onTransicionCompletada,
  onEntregaCompleta,
  userId,
}: {
  grupoId: string
  ordenes: OrdenProduccion[]
  canAprobarPerm: boolean
  canRechazarPerm: boolean
  canRegularizarPerm: boolean
  coberturasPorOrden: Map<string, CoberturaOrden>
  errorCobertura: boolean
  onAgregarProductos: (ordenId: string) => void
  completandoSolicitud?: boolean
  onTransicionCompletada: (grupoId: string) => void
  onEntregaCompleta: (grupoId: string, ordenId: string) => void
  userId?: string
}) {
  const carouselRef = useRef<HTMLDivElement>(null)
  const [productoActivo, setProductoActivo] = useState(0)
  const confirmadas = ordenes.filter((orden) => ['aprobada', 'ejecutada', 'completada'].includes(orden.estado)).length
  const pendientes = ordenes.filter((orden) => orden.estado === 'solicitada').length
  const rechazadas = ordenes.filter((orden) => orden.estado === 'rechazada').length
  const cantidadSolicitada = ordenes.filter((orden) => orden.estado !== 'rechazada').reduce((total, orden) => total + orden.cantidad, 0)
  const cantidadEntregada = ordenes.reduce((total, orden) => total + (orden.cantidadEntregada ?? (['aprobada', 'ejecutada', 'completada'].includes(orden.estado) ? orden.cantidad : 0)), 0)
  const porcentaje = cantidadSolicitada === 0 ? 0 : Math.round((cantidadEntregada / cantidadSolicitada) * 100)
  const porcentajeVisible = completandoSolicitud ? 100 : porcentaje
  const confirmadasVisibles = completandoSolicitud ? ordenes.length : confirmadas
  const fecha = ordenes[0]?.createdAt ? formatFecha(ordenes[0].createdAt) : ''
  const ordenEditable = ordenes.find((orden) => orden.solicitante.id === userId && orden.estado === 'solicitada' && (orden.cantidadEntregada ?? 0) === 0)

  useEffect(() => {
    setProductoActivo(0)
    carouselRef.current?.scrollTo?.({ left: 0 })
  }, [grupoId, ordenes.length])

  useEffect(() => {
    if (!completandoSolicitud) return
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const timer = window.setTimeout(() => onTransicionCompletada(grupoId), reduceMotion ? 0 : 900)
    return () => window.clearTimeout(timer)
  }, [completandoSolicitud, grupoId, onTransicionCompletada])

  function desplazarAProducto(index: number) {
    const viewport = carouselRef.current
    const card = viewport?.children.item(index)
    if (!viewport || !card) return
    const left = viewport.scrollLeft + card.getBoundingClientRect().left - viewport.getBoundingClientRect().left
    viewport.scrollTo?.({
      left,
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    })
    setProductoActivo(index)
  }

  function actualizarProductoActivo() {
    const viewport = carouselRef.current
    if (!viewport) return
    const left = viewport.getBoundingClientRect().left
    const cards = Array.from(viewport.children)
    const closest = cards.reduce((best, card, index) =>
      Math.abs(card.getBoundingClientRect().left - left) < Math.abs(cards[best].getBoundingClientRect().left - left)
        ? index
        : best, 0)
    setProductoActivo(closest)
  }

  return (
    <section
      className="relative isolate mb-4 break-inside-avoid animate-reveal overflow-hidden rounded-2xl border border-outline-variant/60 bg-surface-container-low/80 p-4 shadow-float sm:p-5"
      aria-label={`Solicitud ${grupoId}`}
      data-completando={completandoSolicitud || undefined}
    >
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-0 bg-primary-container transition-[clip-path,opacity] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          completandoSolicitud
            ? 'opacity-100 [clip-path:circle(150%_at_50%_50%)]'
            : 'opacity-0 [clip-path:circle(0%_at_50%_50%)]'
        }`}
      />
      <div className="relative z-10">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="font-body text-sm font-bold text-on-surface">Solicitud de producción</h2><p className="text-xs text-on-surface-variant">{ordenes.length} producto{ordenes.length === 1 ? '' : 's'} · {fecha}</p>{ordenEditable && <button type="button" onClick={() => onAgregarProductos(ordenEditable.id)} className="btn-press mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"><Plus size={13} />Agregar productos</button>}</div>
        <div className="text-right"><p className="text-sm font-bold tabular-nums text-primary">{porcentajeVisible}%</p><p className="text-xs text-on-surface-variant">{confirmadasVisibles}/{ordenes.length} completos</p></div>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-container-high" aria-label={`${porcentajeVisible}% cumplido`}><div className="h-full rounded-full bg-primary shadow-[0_0_12px_rgba(154,216,185,0.35)] transition-[width]" style={{ width: `${porcentajeVisible}%` }} /></div>
      <p className="mt-2 text-xs text-on-surface-variant" aria-live="polite">{completandoSolicitud ? 'Solicitud completada. Pasando a seguimiento…' : pendientes > 0 ? `${pendientes} pendiente${pendientes === 1 ? '' : 's'} de disponibilidad o aprobación` : rechazadas > 0 ? `${rechazadas} sin completar` : 'Solicitud completada'}</p>
      {ordenes.length > 1 && (
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="font-body text-xs text-on-surface-variant" aria-live="polite">Producto {productoActivo + 1} de {ordenes.length}</span>
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Producto anterior" onClick={() => desplazarAProducto(productoActivo - 1)} disabled={productoActivo === 0} className="btn-press flex h-8 w-8 items-center justify-center rounded-lg border border-outline-variant/60 text-on-surface disabled:opacity-40">‹</button>
            <button type="button" aria-label="Producto siguiente" onClick={() => desplazarAProducto(productoActivo + 1)} disabled={productoActivo === ordenes.length - 1} className="btn-press flex h-8 w-8 items-center justify-center rounded-lg border border-outline-variant/60 text-on-surface disabled:opacity-40">›</button>
          </div>
        </div>
      )}
      <div ref={carouselRef} role={ordenes.length > 1 ? 'region' : undefined} aria-label={ordenes.length > 1 ? 'Productos de la solicitud' : undefined} onScroll={actualizarProductoActivo} className="mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2">
        {ordenes.map((orden) => <div key={orden.id} className="w-full shrink-0 snap-start"><OrdenCard orden={orden} canAprobarPerm={canAprobarPerm} canRechazarPerm={canRechazarPerm} canRegularizarPerm={canRegularizarPerm} canEditar={orden.solicitante.id === userId && orden.estado === 'solicitada' && (orden.cantidadEntregada ?? 0) === 0} cobertura={coberturasPorOrden.get(orden.id)} errorCobertura={errorCobertura} completandoSolicitud={completandoSolicitud} onEntregaCompleta={(ordenId) => onEntregaCompleta(grupoId, ordenId)} /></div>)}
      </div>
      </div>
    </section>
  )
}

// ─── Main page ─────────────────────────────────────────────────────────────────

import { can } from '@/lib/permissions'
export default function OrdenesPage({ archivadas = false }: { archivadas?: boolean }) {
  const user = useAuthStore((s) => s.user)
  const canCreate = can(user, 'deposito', 'ordenes.create')

  const [nuevaOrdenOpen, setNuevaOrdenOpen] = useState(false)
  const [ordenBaseParaAgregar, setOrdenBaseParaAgregar] = useState<string | null>(null)
  const [pendientesDestacadas, setPendientesDestacadas] = useState(false)
  const [solicitudesEnTransicion, setSolicitudesEnTransicion] = useState<Set<string>>(() => new Set())
  const pendingSectionRef = useRef<HTMLElement>(null)

  const { data: ordenes = [], isLoading, error } = useOrdenes(archivadas ? { archivadas: true } : undefined)
  const entradasCobertura = ordenes.filter((orden) => orden.estado === 'solicitada' && orden.productoId).map((orden) => ({
    categoria: orden.categoria,
    productoId: orden.productoId!,
    ordenId: orden.id,
    ...(orden.mercado ? { mercado: orden.mercado } : {}),
  }))
  const { data: coberturas, isError: errorCobertura } = useCoberturasOrdenes(entradasCobertura)
  const coberturasPorOrden = new Map((Array.isArray(coberturas) ? coberturas : []).filter((cobertura) => cobertura.ordenId).map((cobertura) => [cobertura.ordenId!, cobertura]))

  const pendientesAprobacion = ordenes.filter((o) => o.estado === 'solicitada').length
  const confirmadas = ordenes.filter((o) => ['aprobada', 'ejecutada', 'completada'].includes(o.estado)).length
  const ordenesOrdenadas = [...ordenes].sort((a, b) => {
    const aPendiente = a.estado === 'solicitada'
    const bPendiente = b.estado === 'solicitada'
    if (aPendiente !== bPendiente) return aPendiente ? -1 : 1
    const dateDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    if (dateDiff !== 0) return dateDiff
    return 0
  })
  const solicitudes = Array.from(ordenesOrdenadas.reduce((groups, orden) => {
    const id = orden.grupoId || orden.id
    const existing = groups.get(id)
    if (existing) existing.push(orden)
    else groups.set(id, [orden])
    return groups
  }, new Map<string, OrdenProduccion[]>()).entries())
  const solicitudesPendientes = solicitudes.filter(([grupoId, ordenesDeSolicitud]) => solicitudesEnTransicion.has(grupoId) || ordenesDeSolicitud.some((orden) => orden.estado === 'solicitada'))
  const solicitudesEnSeguimiento = solicitudes.filter(([grupoId, ordenesDeSolicitud]) => !solicitudesEnTransicion.has(grupoId) && !ordenesDeSolicitud.some((orden) => orden.estado === 'solicitada'))

  const iniciarTransicionSolicitud = useCallback((grupoId: string, ordenId: string) => {
    const tieneOtraPendiente = solicitudes.find(([id]) => id === grupoId)?.[1].some((orden) => orden.id !== ordenId && orden.estado === 'solicitada')
    if (tieneOtraPendiente) return
    setSolicitudesEnTransicion((actuales) => {
      if (actuales.has(grupoId)) return actuales
      const siguientes = new Set(actuales)
      siguientes.add(grupoId)
      return siguientes
    })
  }, [solicitudes])

  const finalizarTransicionSolicitud = useCallback((grupoId: string) => {
    setSolicitudesEnTransicion((actuales) => {
      if (!actuales.has(grupoId)) return actuales
      const siguientes = new Set(actuales)
      siguientes.delete(grupoId)
      return siguientes
    })
  }, [])

  function mostrarPendientes() {
    setPendientesDestacadas(true)
    window.requestAnimationFrame(() => {
      pendingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  function renderSolicitud([grupoId, ordenesDeSolicitud]: [string, OrdenProduccion[]]) {
    return (
      <SolicitudCard
        key={grupoId}
        grupoId={grupoId}
        ordenes={ordenesDeSolicitud}
        canAprobarPerm={can(user, 'deposito', 'ordenes.approve')}
        canRechazarPerm={can(user, 'deposito', 'ordenes.reject')}
        canRegularizarPerm={can(user, 'deposito', 'ordenes.adjust')}
        coberturasPorOrden={coberturasPorOrden}
        errorCobertura={errorCobertura}
        userId={user?.id}
        onAgregarProductos={(ordenId) => { setNuevaOrdenOpen(false); setOrdenBaseParaAgregar(ordenId) }}
        completandoSolicitud={solicitudesEnTransicion.has(grupoId)}
        onTransicionCompletada={finalizarTransicionSolicitud}
        onEntregaCompleta={iniciarTransicionSolicitud}
      />
    )
  }

  return (
    <div className="space-y-5">
      <InventoryPageHeader
        title={archivadas ? 'Órdenes archivadas' : 'Órdenes'}
        description={archivadas ? 'Historial de órdenes finalizadas y cerradas.' : 'Solicitudes de producción, aprobación y despacho.'}
        stats={[
          { label: 'solicitudes', value: isLoading ? '...' : solicitudes.length },
          {
            label: 'pendientes',
            value: isLoading ? '...' : pendientesAprobacion,
            warning: pendientesAprobacion > 0 && !isLoading,
            onClick: pendientesAprobacion > 0 ? mostrarPendientes : undefined,
            active: pendientesDestacadas,
          },
          { label: 'confirmadas', value: isLoading ? '...' : confirmadas },
        ]}
        statsColumns={3}
        primaryAction={
          canCreate && !archivadas
            ? {
                label: 'Nueva orden',
                onClick: () => { setOrdenBaseParaAgregar(null); setNuevaOrdenOpen(true) },
                icon: <Plus size={14} strokeWidth={2} />,
              }
            : undefined
        }
      />

      {canCreate && !archivadas ? (
        <NuevaOrdenModal
          open={nuevaOrdenOpen || ordenBaseParaAgregar !== null}
          ordenBaseId={ordenBaseParaAgregar ?? undefined}
          onOpenChange={(next) => {
            if (!next) {
              setNuevaOrdenOpen(false)
              setOrdenBaseParaAgregar(null)
            }
          }}
        />
      ) : null}

      {/* Content */}
      {isLoading ? <LoadingState /> : error ? (
        <div className="flex items-center justify-center py-20">
          <p className="font-body text-sm text-warning">{error instanceof Error ? error.message : 'Error'}</p>
        </div>
      ) : ordenesOrdenadas.length === 0 ? (
        <div className="flex items-center justify-center py-20">
          <p className="font-body text-on-surface-variant text-sm">
            {archivadas ? 'No hay órdenes archivadas.' : 'No hay órdenes registradas.'}
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {solicitudesPendientes.length > 0 && (
            <section
              ref={pendingSectionRef}
              aria-label="Solicitudes pendientes"
              className={`scroll-mt-5 rounded-2xl border p-3 transition-[border-color,box-shadow,background-color] duration-500 sm:p-4 ${
                pendientesDestacadas
                  ? 'border-primary/50 bg-primary-container/5 shadow-[0_0_0_1px_rgba(154,216,185,0.12),0_16px_40px_rgba(0,0,0,0.16)]'
                  : 'border-outline-variant/30 bg-surface-container-low/30'
              }`}
            >
              <div className="mb-4 flex flex-wrap items-end justify-between gap-2 px-1">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">Primero a resolver</p>
                  <h2 className="mt-1 text-lg font-bold text-on-surface">Solicitudes pendientes</h2>
                </div>
                <span className="rounded-full bg-primary-container/20 px-3 py-1 text-xs font-semibold text-primary">
                  {pendientesAprobacion} pendiente{pendientesAprobacion === 1 ? '' : 's'}
                </span>
              </div>
              <div className="columns-1 gap-4 md:columns-2">{solicitudesPendientes.map(renderSolicitud)}</div>
            </section>
          )}

          {solicitudesEnSeguimiento.length > 0 && (
            <section aria-label="Solicitudes en seguimiento">
              {solicitudesPendientes.length > 0 && (
                <div className="mb-4 flex items-center gap-3">
                  <div className="h-px flex-1 bg-outline-variant/30" />
                  <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-on-surface-variant">En seguimiento</h2>
                  <div className="h-px flex-1 bg-outline-variant/30" />
                </div>
              )}
              <div className="columns-1 gap-4 md:columns-2">{solicitudesEnSeguimiento.map(renderSolicitud)}</div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
