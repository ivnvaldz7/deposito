-- Los saldos de apertura son una ayuda transitoria de la migración inicial.
-- Al agotarse no representan inventario operativo; los movimientos históricos
-- continúan preservados en deposito.movimientos.
DELETE FROM deposito.inventario_drogas
WHERE cantidad = 0
  AND lote IN ('APERTURA', 'APERTURA-SIN-LOTE');
