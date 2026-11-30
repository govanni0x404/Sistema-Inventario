BEGIN;

ALTER TABLE "clientes" ADD COLUMN "limiteCredito" DECIMAL(10, 2) NOT NULL DEFAULT 0;
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_limite_credito_valido" CHECK ("limiteCredito" >= 0);

CREATE TABLE "reembolsos_devolucion" (
  "devolucionId" TEXT NOT NULL REFERENCES "devoluciones"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "metodoPago" TEXT NOT NULL,
  monto DECIMAL(10, 2) NOT NULL CHECK (monto > 0),
  PRIMARY KEY ("devolucionId", "metodoPago")
);

COMMIT;
