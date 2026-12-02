CREATE TABLE deposito.cajas_embalaje (
  id TEXT NOT NULL,
  codigo TEXT NOT NULL,
  nombre TEXT NOT NULL,
  producto_final_id TEXT NOT NULL,
  frascos_por_caja INTEGER NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT cajas_embalaje_pkey PRIMARY KEY (id),
  CONSTRAINT cajas_embalaje_frascos_por_caja_check CHECK (frascos_por_caja > 0),
  CONSTRAINT cajas_embalaje_producto_final_fkey FOREIGN KEY (producto_final_id) REFERENCES ale_bet."Producto"(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX cajas_embalaje_codigo_key ON deposito.cajas_embalaje(codigo);
CREATE INDEX cajas_embalaje_producto_final_id_activo_idx ON deposito.cajas_embalaje(producto_final_id, activo);

CREATE TABLE deposito.inventario_cajas_embalaje (
  id TEXT NOT NULL,
  caja_id TEXT NOT NULL,
  cantidad INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT inventario_cajas_embalaje_pkey PRIMARY KEY (id),
  CONSTRAINT inventario_cajas_embalaje_cantidad_check CHECK (cantidad >= 0),
  CONSTRAINT inventario_cajas_embalaje_caja_fkey FOREIGN KEY (caja_id) REFERENCES deposito.cajas_embalaje(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX inventario_cajas_embalaje_caja_id_key ON deposito.inventario_cajas_embalaje(caja_id);

CREATE TABLE deposito.movimientos_cajas_embalaje (
  id TEXT NOT NULL,
  clave_operacion TEXT NOT NULL,
  caja_id TEXT NOT NULL,
  tipo TEXT NOT NULL,
  cantidad INTEGER NOT NULL,
  delta INTEGER NOT NULL,
  saldo_resultante INTEGER NOT NULL,
  referencia_id TEXT,
  motivo TEXT NOT NULL,
  usuario_id TEXT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT movimientos_cajas_embalaje_pkey PRIMARY KEY (id),
  CONSTRAINT movimientos_cajas_embalaje_delta_check CHECK (delta <> 0),
  CONSTRAINT movimientos_cajas_embalaje_saldo_check CHECK (saldo_resultante >= 0),
  CONSTRAINT movimientos_cajas_embalaje_caja_fkey FOREIGN KEY (caja_id) REFERENCES deposito.cajas_embalaje(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT movimientos_cajas_embalaje_usuario_fkey FOREIGN KEY (usuario_id) REFERENCES deposito.users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX movimientos_cajas_embalaje_clave_operacion_key ON deposito.movimientos_cajas_embalaje(clave_operacion);
CREATE INDEX movimientos_cajas_embalaje_caja_id_created_at_idx ON deposito.movimientos_cajas_embalaje(caja_id, created_at);

CREATE TABLE deposito.configuraciones_acondicionamiento (
  id TEXT NOT NULL,
  producto_final_id TEXT NOT NULL,
  nombre TEXT NOT NULL,
  unidades_por_lote INTEGER NOT NULL,
  frasco_inventario_id TEXT NOT NULL,
  etiqueta_inventario_id TEXT NOT NULL,
  estuche_inventario_id TEXT NOT NULL,
  caja_id TEXT NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT configuraciones_acondicionamiento_pkey PRIMARY KEY (id),
  CONSTRAINT configuraciones_acond_unidades_check CHECK (unidades_por_lote > 0),
  CONSTRAINT configuraciones_acond_producto_fkey FOREIGN KEY (producto_final_id) REFERENCES ale_bet."Producto"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT configuraciones_acond_frasco_fkey FOREIGN KEY (frasco_inventario_id) REFERENCES deposito.inventario_frascos(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT configuraciones_acond_etiqueta_fkey FOREIGN KEY (etiqueta_inventario_id) REFERENCES deposito.inventario_etiquetas(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT configuraciones_acond_estuche_fkey FOREIGN KEY (estuche_inventario_id) REFERENCES deposito.inventario_estuches(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT configuraciones_acond_caja_fkey FOREIGN KEY (caja_id) REFERENCES deposito.cajas_embalaje(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX configuraciones_acond_producto_activo_idx ON deposito.configuraciones_acondicionamiento(producto_final_id, activo);

CREATE TYPE deposito."ModoOrdenMulti" AS ENUM ('POR_LOTE', 'MANUAL');
CREATE TYPE deposito."EstadoOrdenMulti" AS ENUM ('solicitada', 'confirmada');
CREATE TABLE deposito.ordenes_produccion_multi (
  id TEXT NOT NULL,
  producto_final_id TEXT NOT NULL,
  configuracion_id TEXT,
  modo deposito."ModoOrdenMulti" NOT NULL,
  cantidad_lotes INTEGER,
  estado deposito."EstadoOrdenMulti" NOT NULL DEFAULT 'solicitada',
  solicitada_por_id TEXT NOT NULL,
  confirmada_por_id TEXT,
  confirmed_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ordenes_produccion_multi_pkey PRIMARY KEY (id),
  CONSTRAINT ordenes_multi_lotes_check CHECK (cantidad_lotes IS NULL OR cantidad_lotes > 0),
  CONSTRAINT ordenes_multi_producto_fkey FOREIGN KEY (producto_final_id) REFERENCES ale_bet."Producto"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT ordenes_multi_config_fkey FOREIGN KEY (configuracion_id) REFERENCES deposito.configuraciones_acondicionamiento(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT ordenes_multi_solicitante_fkey FOREIGN KEY (solicitada_por_id) REFERENCES deposito.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT ordenes_multi_confirmador_fkey FOREIGN KEY (confirmada_por_id) REFERENCES deposito.users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX ordenes_produccion_multi_estado_created_at_idx ON deposito.ordenes_produccion_multi(estado, created_at);

CREATE TABLE deposito.ordenes_produccion_multi_items (
  id TEXT NOT NULL,
  orden_id TEXT NOT NULL,
  tipo TEXT NOT NULL,
  inventario_id TEXT NOT NULL,
  producto_nombre TEXT NOT NULL,
  cantidad_calculada INTEGER NOT NULL,
  cantidad_final INTEGER NOT NULL,
  motivo_ajuste TEXT,
  ajustada_por_id TEXT,
  ajustada_at TIMESTAMP(3),
  CONSTRAINT ordenes_produccion_multi_items_pkey PRIMARY KEY (id),
  CONSTRAINT orden_multi_item_tipo_check CHECK (tipo IN ('frasco', 'etiqueta', 'estuche', 'caja')),
  CONSTRAINT orden_multi_item_cantidad_check CHECK (cantidad_calculada > 0 AND cantidad_final > 0),
  CONSTRAINT orden_multi_item_ajuste_check CHECK ((cantidad_final = cantidad_calculada AND motivo_ajuste IS NULL AND ajustada_por_id IS NULL AND ajustada_at IS NULL) OR (cantidad_final <> cantidad_calculada AND motivo_ajuste IS NOT NULL AND ajustada_por_id IS NOT NULL AND ajustada_at IS NOT NULL)),
  CONSTRAINT ordenes_multi_items_orden_fkey FOREIGN KEY (orden_id) REFERENCES deposito.ordenes_produccion_multi(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT ordenes_multi_items_user_fkey FOREIGN KEY (ajustada_por_id) REFERENCES deposito.users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX ordenes_multi_items_orden_id_idx ON deposito.ordenes_produccion_multi_items(orden_id);

