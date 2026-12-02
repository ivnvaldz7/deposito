-- Partial deliveries retain a consumed reservation for every stock exit.
-- The earlier partial-remito migration removed a different historical name,
-- leaving this actual legacy constraint in place on existing installations.
SET lock_timeout = '5s';

ALTER TABLE "ale_bet"."ReservaStock"
  DROP CONSTRAINT IF EXISTS "ReservaStock_item_lote_ubicacion_key";

CREATE INDEX IF NOT EXISTS "ReservaStock_itemPedidoId_loteId_ubicacionId_idx"
  ON "ale_bet"."ReservaStock"("itemPedidoId", "loteId", "ubicacionId");
