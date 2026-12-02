ALTER TABLE "deposito"."pedidos_reposicion_zerox"
  ADD COLUMN "clave_cancelacion" TEXT,
  ADD COLUMN "hash_cancelacion" TEXT,
  ADD COLUMN "cancelada_por_id" TEXT;

CREATE UNIQUE INDEX "pedidos_reposicion_zerox_clave_cancelacion_key" ON "deposito"."pedidos_reposicion_zerox"("clave_cancelacion");
ALTER TABLE "deposito"."pedidos_reposicion_zerox" ADD CONSTRAINT "pedidos_reposicion_zerox_cancelada_por_id_fkey" FOREIGN KEY ("cancelada_por_id") REFERENCES "deposito"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
