ALTER TABLE deposito.movimientos_cajas_embalaje
ADD CONSTRAINT movimientos_cajas_embalaje_tipo_check
CHECK (tipo IN ('ingreso', 'ajuste', 'egreso_orden'));
