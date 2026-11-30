BEGIN;

ALTER TABLE "ventas" ADD COLUMN "esFiado" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_fiado_valido"
  CHECK (NOT "esFiado" OR ("clienteId" IS NOT NULL AND NOT "esCortesia" AND "total" > 0));

CREATE TABLE "cobros_credito" (
  "id" TEXT PRIMARY KEY,
  "clienteId" TEXT NOT NULL REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "turnoCajaId" TEXT NOT NULL REFERENCES "turnos_caja"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "usuarioId" TEXT REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "metodoPago" TEXT NOT NULL,
  "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "cobro_credito_items" (
  "ventaId" TEXT PRIMARY KEY REFERENCES "ventas"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "cobroId" TEXT NOT NULL REFERENCES "cobros_credito"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "monto" DECIMAL(10, 2) NOT NULL CHECK ("monto" > 0)
);
CREATE INDEX "cobro_credito_items_cobroId_idx" ON "cobro_credito_items"("cobroId");

COMMIT;
