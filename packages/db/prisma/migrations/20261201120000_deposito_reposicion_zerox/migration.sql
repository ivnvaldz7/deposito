CREATE TABLE "deposito"."pedidos_reposicion_zerox" (
    "id" TEXT NOT NULL,
    "clave_operacion" TEXT NOT NULL,
    "solicitud_hash" TEXT NOT NULL,
    "referencia" TEXT,
    "fecha_pedido" DATE NOT NULL,
    "observacion" TEXT,
    "usuario_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelada_at" TIMESTAMP(3),
    "motivo_cancelacion" TEXT,
    CONSTRAINT "pedidos_reposicion_zerox_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "deposito"."pedido_reposicion_zerox_items" (
    "id" TEXT NOT NULL,
    "pedido_id" TEXT NOT NULL,
    "producto_id" TEXT NOT NULL,
    "nombre_producto" TEXT NOT NULL,
    "categoria" TEXT NOT NULL,
    "cantidad_solicitada" INTEGER NOT NULL,
    "cantidad_despachada" INTEGER NOT NULL DEFAULT 0,
    "cantidad_recibida" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "pedido_reposicion_zerox_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pedido_reposicion_zerox_items_categoria_check" CHECK ("categoria" IN ('frasco', 'tapa')),
    CONSTRAINT "pedido_reposicion_zerox_items_solicitada_check" CHECK ("cantidad_solicitada" > 0),
    CONSTRAINT "pedido_reposicion_zerox_items_despachada_check" CHECK ("cantidad_despachada" >= 0 AND "cantidad_despachada" <= "cantidad_solicitada"),
    CONSTRAINT "pedido_reposicion_zerox_items_recibida_check" CHECK ("cantidad_recibida" >= 0 AND "cantidad_recibida" <= "cantidad_despachada")
);

CREATE TABLE "deposito"."eventos_reposicion_zerox" (
    "id" TEXT NOT NULL,
    "clave_operacion" TEXT NOT NULL,
    "solicitud_hash" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "fecha" DATE NOT NULL,
    "registrado_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usuario_id" TEXT NOT NULL,
    "observacion" TEXT,
    "zerox_movimiento_id" TEXT,
    "acta_item_id" TEXT,
    CONSTRAINT "eventos_reposicion_zerox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "eventos_reposicion_zerox_tipo_check" CHECK ("tipo" IN ('despacho', 'recepcion')),
    CONSTRAINT "eventos_reposicion_zerox_cantidad_check" CHECK ("cantidad" > 0)
);

CREATE UNIQUE INDEX "pedidos_reposicion_zerox_clave_operacion_key" ON "deposito"."pedidos_reposicion_zerox"("clave_operacion");
CREATE INDEX "pedidos_reposicion_zerox_cancelada_at_created_at_idx" ON "deposito"."pedidos_reposicion_zerox"("cancelada_at", "created_at");
CREATE UNIQUE INDEX "pedido_reposicion_zerox_items_pedido_id_producto_id_key" ON "deposito"."pedido_reposicion_zerox_items"("pedido_id", "producto_id");
CREATE INDEX "pedido_reposicion_zerox_items_producto_id_idx" ON "deposito"."pedido_reposicion_zerox_items"("producto_id");
CREATE UNIQUE INDEX "eventos_reposicion_zerox_clave_operacion_key" ON "deposito"."eventos_reposicion_zerox"("clave_operacion");
CREATE UNIQUE INDEX "eventos_reposicion_zerox_zerox_movimiento_id_key" ON "deposito"."eventos_reposicion_zerox"("zerox_movimiento_id");
CREATE UNIQUE INDEX "eventos_reposicion_zerox_acta_item_id_key" ON "deposito"."eventos_reposicion_zerox"("acta_item_id");
CREATE INDEX "eventos_reposicion_zerox_item_id_registrado_at_idx" ON "deposito"."eventos_reposicion_zerox"("item_id", "registrado_at");

ALTER TABLE "deposito"."pedidos_reposicion_zerox" ADD CONSTRAINT "pedidos_reposicion_zerox_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "deposito"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deposito"."pedido_reposicion_zerox_items" ADD CONSTRAINT "pedido_reposicion_zerox_items_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "deposito"."pedidos_reposicion_zerox"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deposito"."pedido_reposicion_zerox_items" ADD CONSTRAINT "pedido_reposicion_zerox_items_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "deposito"."productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deposito"."eventos_reposicion_zerox" ADD CONSTRAINT "eventos_reposicion_zerox_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "deposito"."pedido_reposicion_zerox_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deposito"."eventos_reposicion_zerox" ADD CONSTRAINT "eventos_reposicion_zerox_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "deposito"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deposito"."eventos_reposicion_zerox" ADD CONSTRAINT "eventos_reposicion_zerox_zerox_movimiento_id_fkey" FOREIGN KEY ("zerox_movimiento_id") REFERENCES "deposito"."zerox_movimientos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deposito"."eventos_reposicion_zerox" ADD CONSTRAINT "eventos_reposicion_zerox_acta_item_id_fkey" FOREIGN KEY ("acta_item_id") REFERENCES "deposito"."acta_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
