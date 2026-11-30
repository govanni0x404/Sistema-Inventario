ALTER TABLE "negocio" ALTER COLUMN "descuentoMaximoCaja" SET DEFAULT 70;

UPDATE "negocio" SET "descuentoMaximoCaja" = 70 WHERE "descuentoMaximoCaja" = 100;
