-- AlterTable
ALTER TABLE "clientes" ADD COLUMN     "ciudad" TEXT,
ADD COLUMN     "comuna" TEXT,
ADD COLUMN     "giro" TEXT,
ADD COLUMN     "razonSocial" TEXT,
ADD COLUMN     "rut" TEXT;

-- CreateTable
CREATE TABLE "emisor_dte" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "rut" TEXT NOT NULL,
    "razonSocial" TEXT NOT NULL,
    "giro" TEXT NOT NULL,
    "actecos" INTEGER[],
    "direccion" TEXT NOT NULL,
    "comuna" TEXT NOT NULL,
    "ciudad" TEXT,
    "codigoSucursal" INTEGER,
    "fechaResolucion" DATE,
    "numeroResolucion" INTEGER NOT NULL DEFAULT 0,
    "ambiente" TEXT NOT NULL DEFAULT 'certificacion',
    "rutEnvia" TEXT,
    "certificado" BYTEA,
    "certificadoPassword" BYTEA,
    "certificadoTitular" TEXT,
    "certificadoRut" TEXT,
    "certificadoValidoHasta" TIMESTAMP(3),
    "certificadoHuella" TEXT,
    "certificadoPrueba" BYTEA,
    "certificadoPruebaPassword" BYTEA,
    "modoPrueba" BOOLEAN NOT NULL DEFAULT false,
    "habilitado" BOOLEAN NOT NULL DEFAULT false,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "emisor_dte_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cafs" (
    "id" TEXT NOT NULL,
    "tipoDte" INTEGER NOT NULL,
    "folioDesde" INTEGER NOT NULL,
    "folioHasta" INTEGER NOT NULL,
    "siguienteFolio" INTEGER NOT NULL,
    "xml" TEXT NOT NULL,
    "fechaAutorizacion" DATE NOT NULL,
    "venceEn" DATE,
    "ambiente" TEXT NOT NULL,
    "esPrueba" BOOLEAN NOT NULL DEFAULT false,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creadoPor" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cafs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documentos_tributarios" (
    "id" TEXT NOT NULL,
    "tipoDte" INTEGER NOT NULL,
    "folio" INTEGER NOT NULL,
    "ambiente" TEXT NOT NULL,
    "esPrueba" BOOLEAN NOT NULL DEFAULT false,
    "fechaEmision" DATE NOT NULL,
    "ventaId" TEXT,
    "devolucionId" TEXT,
    "documentoReferenciaId" TEXT,
    "cafId" TEXT,
    "receptorRut" TEXT NOT NULL,
    "receptorRazonSocial" TEXT NOT NULL,
    "receptorGiro" TEXT,
    "receptorDireccion" TEXT,
    "receptorComuna" TEXT,
    "receptorCiudad" TEXT,
    "montoNeto" INTEGER NOT NULL DEFAULT 0,
    "montoExento" INTEGER NOT NULL DEFAULT 0,
    "iva" INTEGER NOT NULL DEFAULT 0,
    "montoTotal" INTEGER NOT NULL DEFAULT 0,
    "detalle" JSONB NOT NULL,
    "referencias" JSONB,
    "traslado" JSONB,
    "xml" TEXT NOT NULL,
    "ted" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'generado',
    "envioId" TEXT,
    "glosaSii" TEXT,
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "emitidoPorId" TEXT,
    "emitidoPor" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "documentos_tributarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "envios_sii" (
    "id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "ambiente" TEXT NOT NULL,
    "trackId" TEXT,
    "estado" TEXT NOT NULL DEFAULT 'enviado',
    "xml" TEXT NOT NULL,
    "respuestaRaw" TEXT,
    "glosa" TEXT,
    "intentosConsulta" INTEGER NOT NULL DEFAULT 0,
    "proximaConsulta" TIMESTAMP(3),
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "envios_sii_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cafs_tipoDte_ambiente_activo_idx" ON "cafs"("tipoDte", "ambiente", "activo");

-- CreateIndex
CREATE UNIQUE INDEX "cafs_tipoDte_folioDesde_ambiente_key" ON "cafs"("tipoDte", "folioDesde", "ambiente");

-- CreateIndex
CREATE UNIQUE INDEX "documentos_tributarios_ventaId_key" ON "documentos_tributarios"("ventaId");

-- CreateIndex
CREATE UNIQUE INDEX "documentos_tributarios_devolucionId_key" ON "documentos_tributarios"("devolucionId");

-- CreateIndex
CREATE INDEX "documentos_tributarios_estado_esPrueba_idx" ON "documentos_tributarios"("estado", "esPrueba");

-- CreateIndex
CREATE INDEX "documentos_tributarios_fechaEmision_idx" ON "documentos_tributarios"("fechaEmision");

-- CreateIndex
CREATE INDEX "documentos_tributarios_envioId_idx" ON "documentos_tributarios"("envioId");

-- CreateIndex
CREATE INDEX "documentos_tributarios_documentoReferenciaId_idx" ON "documentos_tributarios"("documentoReferenciaId");

-- CreateIndex
CREATE UNIQUE INDEX "documentos_tributarios_tipoDte_folio_ambiente_key" ON "documentos_tributarios"("tipoDte", "folio", "ambiente");

-- CreateIndex
CREATE INDEX "envios_sii_estado_idx" ON "envios_sii"("estado");

-- AddForeignKey
ALTER TABLE "documentos_tributarios" ADD CONSTRAINT "documentos_tributarios_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "ventas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_tributarios" ADD CONSTRAINT "documentos_tributarios_devolucionId_fkey" FOREIGN KEY ("devolucionId") REFERENCES "devoluciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_tributarios" ADD CONSTRAINT "documentos_tributarios_documentoReferenciaId_fkey" FOREIGN KEY ("documentoReferenciaId") REFERENCES "documentos_tributarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_tributarios" ADD CONSTRAINT "documentos_tributarios_cafId_fkey" FOREIGN KEY ("cafId") REFERENCES "cafs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documentos_tributarios" ADD CONSTRAINT "documentos_tributarios_envioId_fkey" FOREIGN KEY ("envioId") REFERENCES "envios_sii"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Reglas de integridad que Prisma no expresa.
ALTER TABLE "emisor_dte" ADD CONSTRAINT "emisor_dte_singleton" CHECK ("id" = 1);
ALTER TABLE "emisor_dte" ADD CONSTRAINT "emisor_dte_actecos" CHECK (cardinality("actecos") BETWEEN 1 AND 4);
ALTER TABLE "emisor_dte" ADD CONSTRAINT "emisor_dte_ambiente" CHECK ("ambiente" IN ('certificacion', 'produccion'));
ALTER TABLE "cafs" ADD CONSTRAINT "cafs_rango" CHECK ("folioDesde" >= 1 AND "folioHasta" >= "folioDesde" AND "siguienteFolio" BETWEEN "folioDesde" AND "folioHasta" + 1);
ALTER TABLE "documentos_tributarios" ADD CONSTRAINT "documentos_tributarios_estado" CHECK ("estado" IN ('generado', 'enviado', 'aceptado', 'reparos', 'rechazado', 'error', 'prueba'));
