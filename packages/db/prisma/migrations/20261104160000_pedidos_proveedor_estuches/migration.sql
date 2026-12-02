CREATE TABLE "deposito"."pedido_proveedor_estuches" (
    "id" TEXT NOT NULL,
    "clave_operacion" TEXT NOT NULL,
    "solicitud_hash" TEXT NOT NULL,
    "referencia" TEXT,
    "fecha_pedido" DATE NOT NULL,
    "observacion" TEXT,
    "usuario_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completado_at" TIMESTAMP(3),
    CONSTRAINT "pedido_proveedor_estuches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "deposito"."pedido_proveedor_estuche_items" (
    "id" TEXT NOT NULL,
    "pedido_id" TEXT NOT NULL,
    "producto_id" TEXT NOT NULL,
    "nombre_producto" TEXT NOT NULL,
    "mercado" "deposito"."Mercado" NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "cantidad_recibida" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "pedido_proveedor_estuche_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pedido_proveedor_estuche_items_cantidad_check" CHECK ("cantidad" > 0),
    CONSTRAINT "pedido_proveedor_estuche_items_recibida_check" CHECK ("cantidad_recibida" >= 0 AND "cantidad_recibida" <= "cantidad")
);

CREATE TABLE "deposito"."entrega_proveedor_estuches" (
    "id" TEXT NOT NULL,
    "clave_operacion" TEXT NOT NULL,
    "solicitud_hash" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "fecha_entrega" DATE NOT NULL,
    "registrado_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usuario_id" TEXT NOT NULL,
    "observacion" TEXT,
    CONSTRAINT "entrega_proveedor_estuches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "entrega_proveedor_estuches_cantidad_check" CHECK ("cantidad" > 0)
);

CREATE UNIQUE INDEX "pedido_proveedor_estuches_clave_operacion_key" ON "deposito"."pedido_proveedor_estuches"("clave_operacion");
CREATE INDEX "pedido_proveedor_estuches_completado_at_created_at_idx" ON "deposito"."pedido_proveedor_estuches"("completado_at", "created_at");
CREATE UNIQUE INDEX "pedido_proveedor_estuche_items_pedido_id_producto_id_mercado_key" ON "deposito"."pedido_proveedor_estuche_items"("pedido_id", "producto_id", "mercado");
CREATE INDEX "pedido_proveedor_estuche_items_producto_id_mercado_idx" ON "deposito"."pedido_proveedor_estuche_items"("producto_id", "mercado");
CREATE UNIQUE INDEX "entrega_proveedor_estuches_clave_operacion_key" ON "deposito"."entrega_proveedor_estuches"("clave_operacion");
CREATE INDEX "entrega_proveedor_estuches_item_id_registrado_at_idx" ON "deposito"."entrega_proveedor_estuches"("item_id", "registrado_at");
ALTER TABLE "deposito"."pedido_proveedor_estuches" ADD CONSTRAINT "pedido_proveedor_estuches_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "deposito"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deposito"."pedido_proveedor_estuche_items" ADD CONSTRAINT "pedido_proveedor_estuche_items_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "deposito"."pedido_proveedor_estuches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deposito"."pedido_proveedor_estuche_items" ADD CONSTRAINT "pedido_proveedor_estuche_items_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "deposito"."productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deposito"."entrega_proveedor_estuches" ADD CONSTRAINT "entrega_proveedor_estuches_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "deposito"."pedido_proveedor_estuche_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "deposito"."entrega_proveedor_estuches" ADD CONSTRAINT "entrega_proveedor_estuches_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "deposito"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
