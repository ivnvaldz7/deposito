export {
  useDrogas,
  drogasKeys,
} from './use-drogas'
export type { DrogaRecord } from './use-drogas'

export {
  useEstuches,
  useCreateEstuche,
  useUpdateEstuche,
  useDeleteEstuche,
  estuchesKeys,
} from './use-estuches'
export type { Estuche } from './use-estuches'

export {
  useEtiquetas,
  useCreateEtiqueta,
  useUpdateEtiqueta,
  useDeleteEtiqueta,
  etiquetasKeys,
} from './use-etiquetas'
export type { Etiqueta } from './use-etiquetas'

export {
  useFrascos,
  useCreateFrasco,
  useUpdateFrasco,
  useDeleteFrasco,
  frascosKeys,
} from './use-frascos'
export type { Frasco } from './use-frascos'

export {
  useMaterialesEmpaque,
  useUpdateMaterialEmpaque,
  materialesEmpaqueKeys,
} from './use-materiales-empaque'
export type { MaterialEmpaque } from './use-materiales-empaque'

export {
  useActas,
  useActa,
  useCreateActa,
  useAddActaItem,
  useDistribuirItem,
  useAprobarCalidad,
  actasKeys,
} from './use-actas'

export {
  useUsuarios,
  usuariosKeys,
} from './use-usuarios'
export type { DepositoUser } from './use-usuarios'

export {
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
} from './use-ordenes'
export type { OrdenProduccion, LoteDisponibleOrden, CoberturaOrden, CoberturaOrdenInput } from './use-ordenes'

export {
  usePendientes,
  useFrascosDisponibles,
  useEnviarEsterilizacion,
  useRecibirEsterilizacion,
  pendientesKeys,
} from './use-pendientes'
export type { InsumoPendiente, EstadoPendiente } from './use-pendientes'

export {
  useMovimientos,
  movimientosKeys,
} from './use-movimientos'
export type { Movimiento } from './use-movimientos'

export {
  useMetricas,
  useProductosCatalogo,
  metricasKeys,
} from './use-metricas'
export type { MetricasData } from './use-metricas'

export {
  useProductos,
  useCreateProducto,
  useUpdateProducto,
  useDeleteProducto,
  useActivarProducto,
  useReactivarProducto,
  useDesactivarProducto,
  useImportDryRun,
  useImportConfirmar,
  productosKeys,
} from './use-productos'
export type {
  Producto,
  ProductoFormData,
  EstadoProducto,
  CategoriaProducto,
  ImportDryRunResult,
  ImportConfirmResult,
} from './use-productos'

export {
  useDashboard,
  dashboardKeys,
} from './use-dashboard'
export type { 
  DashboardStats,
  TipoMovimiento,
  UltimoMovimiento,
  DrogaBajo,
  ItemMercadoBajo,
  FrascoBajo,
  DrogaPorVencer
} from './use-dashboard'
