-- Correct the historical AM prefix only for AMINOÁCIDOS lots. Product and lot
-- identifiers remain unchanged, so balances, reservations and movements retain
-- their existing links and audit trail.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "ale_bet"."Lote" AS source_lote
    INNER JOIN "ale_bet"."Producto" AS producto ON producto."id" = source_lote."productoId"
    INNER JOIN "ale_bet"."Lote" AS target_lote
      ON target_lote."productoId" = source_lote."productoId"
      AND target_lote."numero" = 'AO' || substring(source_lote."numero" FROM 3)
      AND target_lote."id" <> source_lote."id"
    WHERE source_lote."numero" LIKE 'AM%'
      AND upper(producto."nombre") LIKE 'AMINO%'
  ) THEN
    RAISE EXCEPTION 'Cannot rename AMINO lot prefixes: an AO lot with the same product and suffix already exists';
  END IF;

  UPDATE "ale_bet"."Lote" AS lote
  SET "numero" = 'AO' || substring(lote."numero" FROM 3)
  FROM "ale_bet"."Producto" AS producto
  WHERE lote."productoId" = producto."id"
    AND lote."numero" LIKE 'AM%'
    AND upper(producto."nombre") LIKE 'AMINO%';
END $$;
