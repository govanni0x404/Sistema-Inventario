-- Reemisión de documentos rechazados por el SII o con error: el documento nuevo (folio nuevo)
-- apunta al que reemplaza, y el anterior queda en estado "reemplazado".
ALTER TABLE "documentos_tributarios" ADD COLUMN "reemplazaAId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "documentos_tributarios_reemplazaAId_key" ON "documentos_tributarios"("reemplazaAId");

-- AddForeignKey
ALTER TABLE "documentos_tributarios" ADD CONSTRAINT "documentos_tributarios_reemplazaAId_fkey" FOREIGN KEY ("reemplazaAId") REFERENCES "documentos_tributarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Nuevo estado "reemplazado".
ALTER TABLE "documentos_tributarios" DROP CONSTRAINT "documentos_tributarios_estado";
ALTER TABLE "documentos_tributarios" ADD CONSTRAINT "documentos_tributarios_estado" CHECK ("estado" IN ('generado', 'enviado', 'aceptado', 'reparos', 'rechazado', 'error', 'prueba', 'reemplazado'));
