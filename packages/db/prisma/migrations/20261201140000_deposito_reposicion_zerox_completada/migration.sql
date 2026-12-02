ALTER TABLE "deposito"."pedidos_reposicion_zerox" ADD COLUMN "completada_at" TIMESTAMP(3);
CREATE INDEX "pedidos_reposicion_zerox_completada_at_created_at_idx" ON "deposito"."pedidos_reposicion_zerox"("completada_at", "created_at");
