# API de facturación electrónica (SII) — contrato para el frontend

Todas las rutas van bajo `/api/dte` y exigen `Authorization: Bearer <token>`.
Los errores siguen el formato general de la API:

```ts
type ErrorApi = {
  error: string;                       // mensaje listo para mostrar
  detalles?: {                         // validación (400)
    formErrors: string[];
    fieldErrors: Record<string, string[]>;
  };
  codigo?: string;                     // código de la librería DTE cuando aplica (p. ej. "CAF_VENCIDO")
};
```

Códigos HTTP: `400` datos inválidos · `403` sin permiso · `404` no existe · `409` conflicto de
estado (emisor no listo, sin folios, CAF vencido, modo prueba, etc.) · `422` el SII rechazó la
subida · `502` sin conexión con el SII.

## Conceptos

| Tipo | Documento | `tipo` (en ventas) |
|------|-----------|--------------------|
| 33 | Factura electrónica | `"factura"` |
| 39 | Boleta electrónica | `"boleta"` |
| 52 | Guía de despacho electrónica | `"guia"` |
| 56 | Nota de débito electrónica | `"nota_debito"` |
| 61 | Nota de crédito electrónica | `"nota_credito"` |

- **Precios**: en toda la API los precios son en **pesos enteros con IVA incluido** (igual que en
  Caja). Las facturas, notas y guías se emiten con `MntBruto=1`, así el total del documento
  coincide con lo cobrado. Los documentos tributarios no admiten centavos: una venta con
  boleta/factura y descuentos con decimales responde `400`.
- **Ambiente**: `"certificacion"` (pruebas oficiales del SII, por defecto), `"produccion"`, y
  `"prueba"` (solo documentos del modo prueba; sin validez y nunca se envían al SII).
- **Estado del documento** (`EstadoDocumento`):
  `"generado"` (firmado, pendiente de envío) · `"enviado"` (el SII entregó track ID) ·
  `"aceptado"` · `"reparos"` (aceptado con observaciones) · `"rechazado"` · `"error"` (no
  cumplió el esquema o se agotaron los reintentos de subida) · `"prueba"` (modo prueba) ·
  `"reemplazado"` (rechazado/con error y ya reemitido con otro folio; ver
  `POST /documentos/:id/reemitir`).
- **Envío automático**: el servidor envía los documentos `generado` cada ~2 minutos y consulta
  su estado cada ~5 minutos (no corre en modo prueba ni con `DTE_WORKER=off`). Boletas en
  sobres EnvioBOLETA (hasta 500); facturas, guías y notas **una por sobre** EnvioDTE.

## Permisos

- Sección nueva `facturacion` en `/api/permisos` (desactivada por defecto para roles no admin,
  como `reportes`). El admin siempre tiene acceso.
- **Solo admin**: `PUT /emisor`, `POST/DELETE /certificado`, `POST/DELETE /cafs`,
  `POST /modo-prueba/*`, `POST /envios/pendientes`.
- **`caja`, `historial` o `facturacion`**: `GET /estado`, `GET /documentos/:id/impresion`.
- Emitir boleta/factura **desde Caja** solo requiere la sección `caja` (es parte de `POST /api/ventas`).
- Todo lo demás: sección `facturacion`.

## Tipos comunes

```ts
type TipoDte = 33 | 39 | 52 | 56 | 61;
type EstadoDocumento = "generado" | "enviado" | "aceptado" | "reparos" | "rechazado" | "error" | "prueba" | "reemplazado";

// Resumen que aparece en ventas, devoluciones y listados.
type DocumentoResumen = {
  id: string;
  tipoDte: TipoDte;
  tipo: "boleta" | "factura" | "guia" | "nota_debito" | "nota_credito";
  nombreTipo: string;            // "Boleta electrónica"
  folio: number;
  estado: EstadoDocumento;
  esPrueba: boolean;
  ambiente: "certificacion" | "produccion" | "prueba";
  fechaEmision: string;          // "AAAA-MM-DD"
  montoTotal: number;            // pesos
  glosaSii: string | null;       // motivo de rechazo/reparo o error de envío
  ted?: string;                  // timbre (<TED> aplanado) — solo en respuestas de detalle
};

type Disponibilidad = {
  modoPrueba: boolean;
  ambiente: "certificacion" | "produccion" | "prueba" | null;
  boleta:  { disponible: boolean; motivo: string | null; folios: number };
  factura: { disponible: boolean; motivo: string | null; folios: number };
};
```

---

## Estado para Caja

### `GET /api/dte/estado` — caja | historial | facturacion
Respuesta: `Disponibilidad`. Úsalo para habilitar/deshabilitar los botones Boleta/Factura en Caja
y mostrar `motivo` (p. ej. "No quedan folios autorizados para Boleta electrónica").

---

## Emisor

### `GET /api/dte/emisor` — facturacion
Sin configurar:
```ts
{
  configurado: false;
  sugerido: { rut: string | null; razonSocial: string | null; giro: string | null; direccion: string | null }; // desde Negocio
  modoPrueba: false; habilitado: false; ambiente: "certificacion";
  faltantes: string[];
  disponibilidad: Disponibilidad;
}
```
Configurado (`Emisor`):
```ts
type Emisor = {
  configurado: true;
  rut: string;                   // formato SII "76123456-0"
  razonSocial: string;
  giro: string;
  actecos: number[];             // 1 a 4 códigos de actividad económica
  direccion: string;
  comuna: string;
  ciudad: string | null;
  codigoSucursal: number | null; // código de sucursal SII (opcional)
  fechaResolucion: string | null;// "AAAA-MM-DD"
  numeroResolucion: number;      // 0 en certificación
  ambiente: "certificacion" | "produccion";
  rutEnvia: string | null;       // RUT del titular del certificado
  certificadoTitular: string | null;
  certificadoRut: string | null;
  certificadoValidoHasta: string | null;
  certificadoHuella: string | null;
  modoPrueba: boolean;
  habilitado: boolean;
  actualizadoEn: string;
  certificado: {
    cargado: boolean; titular: string | null; rut: string | null; validoHasta: string | null;
    huella: string | null; vencido: boolean; diasRestantes: number | null;
  };
  certificadoPruebaCargado: boolean;
  faltantes: string[];           // lo que falta para habilitar documentos reales
  disponibilidad: Disponibilidad;
};
```
Nunca se devuelve el archivo .pfx ni su contraseña.

### `PUT /api/dte/emisor` — admin
Body:
```ts
{
  rut: string;                   // con o sin puntos; se valida el DV
  razonSocial: string;           // máx. 100
  giro: string;                  // máx. 80
  actecos: number[];             // 1..4
  direccion: string;             // máx. 70
  comuna: string;                // máx. 20
  ciudad?: string | null;        // máx. 20
  codigoSucursal?: number | null;
  fechaResolucion?: string | null; // "AAAA-MM-DD"
  numeroResolucion?: number;     // por defecto 0
  ambiente?: "certificacion" | "produccion"; // por defecto certificacion
  habilitado?: boolean;          // activar emisión real
}
```
Respuesta: `Emisor`. Errores:
- `400` validación (`detalles.fieldErrors`).
- `409` "No se puede habilitar la facturación electrónica: falta certificado digital, fecha de resolución SII…"
- `409` "No puedes cambiar el RUT del emisor: ya hay CAF o documentos emitidos con el RUT actual"
- `409` "Desactiva el modo prueba antes de pasar a producción"

### `POST /api/dte/certificado` — admin
Body: `{ archivo: string /* .pfx/.p12 en base64 (se acepta data URL) */; password: string }`.
Respuesta `201`: `Emisor`. Errores `400`: "La contraseña del certificado es incorrecta",
"Certificado inválido: …", "El certificado no contiene el RUT del titular",
"El certificado está vencido"; `409` "Primero guarda los datos del emisor".

### `DELETE /api/dte/certificado` — admin
Respuesta: `Emisor` (queda `habilitado: false`). `404` si no hay certificado.

---

## CAF y folios

```ts
type Caf = {
  id: string;
  tipoDte: TipoDte;
  nombreTipo: string;
  folioDesde: number;
  folioHasta: number;
  siguienteFolio: number;
  disponibles: number;
  usados: number;
  fechaAutorizacion: string;     // "AAAA-MM-DD"
  venceEn: string | null;        // 33/56/61 vencen 180 días tras la autorización; 39 y 52 no vencen
  ambiente: "certificacion" | "produccion" | "prueba";
  esPrueba: boolean;
  activo: boolean;               // false cuando se agotó o se desactivó
  creadoPor: string | null;
  creadoEn: string;
};
```

### `GET /api/dte/cafs?tipo=39&ambiente=certificacion` — facturacion
Respuesta: `Caf[]` (por defecto del ambiente actual del emisor; en modo prueba, los de prueba).

### `POST /api/dte/cafs` — admin
Body: `{ xml: string }` (contenido completo del archivo `FoliosSII…xml` descargado del SII).
Respuesta `201`: `Caf`. Errores:
- `400` "CAF inválido: …", "El CAF pertenece al RUT X, no al del emisor (Y)",
  "El CAF es del ambiente de produccion pero el emisor está en certificacion",
  "Ese CAF es de prueba (IDK 666): usa el modo prueba en su lugar", "El CAF venció el AAAA-MM-DD".
- `409` "El rango 50-150 se superpone con un CAF ya cargado (1-100)",
  "Desactiva el modo prueba antes de cargar CAF reales del SII", "Primero guarda los datos del emisor".

### `DELETE /api/dte/cafs/:id` — admin
Respuesta: `{ eliminado: boolean; desactivado: boolean }` — un CAF sin folios usados se elimina;
uno usado solo se desactiva. `409` para CAF de prueba.

### `GET /api/dte/folios` — facturacion
```ts
{
  ambiente: string;
  modoPrueba: boolean;
  tipos: Array<{
    tipoDte: TipoDte;
    nombre: string;
    disponibles: number;
    proximoFolio: number | null;
    cafsActivos: number;
    venceEn: string | null;      // vencimiento más próximo
    alertas: Array<"sin_folios" | "caf_vencido" | "pocos_folios" | "por_vencer">; // pocos < 20, por vencer < 30 días
  }>;
}
```

---

## Modo prueba (sin certificado ni CAF reales)

### `POST /api/dte/modo-prueba/activar` — admin
Sin body. Genera un certificado autofirmado y CAF falsos (1000 folios) para 33, 39, 52, 56 y 61
con el RUT del emisor. Respuesta: `Emisor` (`modoPrueba: true`).
Reglas:
- Requiere emisor guardado, `ambiente: "certificacion"` y que el servidor no esté en producción
  (`403` "El modo prueba no está disponible en producción").
- `409` si ya hay CAF reales activos o si ya está activo.
- Mientras está activo: todo documento se emite con `esPrueba: true`, `ambiente: "prueba"`,
  `estado: "prueba"`, y **nunca** se envía al SII. Se rechaza la carga de CAF reales (`409`).
- El certificado real (si existe) se conserva y no se usa.

### `POST /api/dte/modo-prueba/desactivar` — admin
Elimina los CAF y el certificado de prueba. Los documentos de prueba ya emitidos se conservan
(marcados `esPrueba`). Respuesta: `Emisor`. `409` si no estaba activo.

Muestra en la UI un aviso permanente cuando `modoPrueba` es `true`.

---

## Ventas (`POST /api/ventas`) y devoluciones

### Cambios en el body de la venta
`tipoDocumento?: "interno" | "boleta" | "factura"` (si se omite, se usa
`negocio.documentoVentaDefecto`, que ahora puede ser `"interno"` o `"boleta"`).

- **boleta**: receptor opcional. Si la venta tiene un cliente con RUT, se informa su RUT; si no,
  "consumidor final" (66666666-6).
- **factura**: requiere `clienteId` de un cliente con RUT válido, razón social (si falta se usa el
  nombre), giro, dirección y comuna. Si falta algo → `400`:
  ```json
  { "error": "El cliente no tiene los datos necesarios para emitir factura",
    "detalles": { "formErrors": [], "fieldErrors": {
      "cliente.giro": ["Falta el giro"], "cliente.comuna": ["Falta la comuna"] } } }
  ```
  (`clienteId` en `fieldErrors` cuando no se eligió cliente). Ventas a crédito (`esFiado`) se
  emiten con forma de pago crédito.
- **cortesía** (`esCortesia: true`): nunca emite DTE; queda como documento interno. Enviar
  `tipoDocumento: "boleta" | "factura"` junto a una cortesía → `400`.
- Productos con `tipoImpuesto: "exento"` van como líneas exentas; descuentos de línea y de
  ticket se respetan (el de ticket se reparte entre la parte afecta y exenta).
- El documento se genera y firma **en la misma transacción** que la venta: si falla (sin folios,
  emisor no listo, firma), la venta no se crea y el folio no se consume.
  - `409` "Emisor no configurado: …", "La facturación electrónica no está habilitada",
    "No quedan folios autorizados para Boleta electrónica", "CAF vencido: …",
    "El certificado digital está vencido".
  - `400` "Los documentos tributarios se emiten en pesos enteros: …".

### Cambios en las respuestas
`POST /api/ventas`, `GET /api/ventas/:id`, `GET /api/ventas`, `GET /api/ventas/caja/:cajaId`:

```ts
type Venta = {
  /* …campos existentes… */
  tipoDocumento: "interno" | "boleta" | "factura";
  documento: DocumentoResumen | null; // null si es interno
};
```
`POST /api/ventas` y `GET /api/ventas/:id` incluyen `documento.ted`; los listados no.
Un reintento con la misma `claveIdempotencia` devuelve la misma venta con el mismo documento.

### Devoluciones (`POST /api/ventas/:id/devolucion` y `/anular`)
Si la venta tiene boleta o factura, se emite automáticamente una **nota de crédito (61)** en la
misma transacción:
- `CodRef 1` (anula) cuando esa devolución cubre la venta completa (incluida la anulación).
- `CodRef 3` (corrige montos) en devoluciones parciales.
- Referencia `TpoDocRef/FolioRef/FchRef` del documento original. Para boletas a consumidor final
  el receptor va como 66666666-6 "CONSUMIDOR FINAL", giro "PARTICULAR" y la dirección del emisor.
- Si no quedan folios de nota de crédito, la devolución completa responde `409`.
- **Montos**: en ventas con boleta/factura el reembolso se calcula en **pesos enteros**, con el
  mismo reparto que usa la nota (descuentos de línea + descuento de ticket prorrateado por
  línea según su subtotal). Así `devolucion.total` y cada `items[i].subtotal` son enteros y
  `devolucion.total === documento.montoTotal` (la nota parcial lleva una línea por producto
  devuelto con su importe exacto). Ventas sin DTE siguen en centavos como antes.
  `GET /api/ventas/:id` devuelve `items[i].importeCobrado` con la misma escala (pesos enteros
  en ventas con DTE), útil para mostrar cuánto se devolvería por línea.

Respuesta de la devolución: `{ /* …campos existentes… */ documento: DocumentoResumen | null }`
(con `ted`). En `GET /api/ventas/:id`, cada `devoluciones[i].documento` trae lo mismo.

### Clientes
`POST/PUT /api/clientes` aceptan además: `rut` (se valida y se guarda como "12.345.678-5"),
`razonSocial` (≤100), `giro` (≤40), `comuna` (≤20), `ciudad` (≤20). Todos opcionales, vacío = null.

---

## Documentos

```ts
type DocumentoListado = DocumentoResumen & {
  receptor: { rut: string; razonSocial: string };
  montoNeto: number; montoExento: number; iva: number;
  ventaId: string | null;
  devolucionId: string | null;
  documentoReferenciaId: string | null;
  reemplazaAId: string | null;      // documento rechazado/con error que este reemplaza (reemisión)
  reemplazadoPorId: string | null;  // documento que reemplazó a este (estado "reemplazado")
  intentos: number;
  envio: { id: string; trackId: string | null; estado: string } | null;
  emitidoPor: string | null;
  creadoEn: string;
};

type Linea = {
  numero: number; nombre: string; descripcion: string | null;
  codigo: { tipo: string; valor: string } | null;
  unidad: string | null; cantidad: string; precio: string | null;
  descuentoPct: string | null; descuentoMonto: number | null;
  recargoPct: string | null; recargoMonto: number | null;
  exento: boolean; montoItem: number;
};

type DocumentoDetalle = DocumentoListado & {
  receptor: { rut: string; razonSocial: string; giro: string | null; direccion: string | null; comuna: string | null; ciudad: string | null };
  lineas: Linea[];
  descuentosGlobales: Array<{ numero: number; movimiento: "D" | "R"; glosa: string | null; tipoValor: "%" | "$"; valor: string; exento: boolean; monto: number }>;
  montosBrutos: boolean;
  formaPago: 1 | 2 | null;
  referencias: Array<{ tipoDocumento: number; nombreTipo: string | null; folio: number | string; fecha: string; codigo?: 1 | 2 | 3; razon?: string }>;
  traslado: Traslado | null;      // solo guías
  ted: string;
  documentoReferencia: DocumentoResumen | null;   // documento que corrige (notas)
  documentosRelacionados: DocumentoResumen[];     // notas que lo referencian
  reemplazaA: DocumentoResumen | null;            // reemisión: documento anterior
  reemplazadoPor: DocumentoResumen | null;        // reemisión: documento nuevo
};
```

### `GET /api/dte/documentos` — facturacion
Query: `tipo?` (33|39|52|56|61), `estado?`, `desde?`/`hasta?` (`AAAA-MM-DD`, fecha de emisión),
`folio?`, `esPrueba?` (`true|false`), `pagina?` (1), `porPagina?` (25, máx. 100).
Respuesta: `{ total: number; pagina: number; porPagina: number; filas: DocumentoListado[] }`
(más recientes primero).

### `GET /api/dte/documentos/:id` — facturacion
Respuesta: `DocumentoDetalle`.

### `GET /api/dte/documentos/:id/xml` — facturacion
Descarga el DTE firmado. `Content-Type: application/xml; charset=ISO-8859-1`,
`Content-Disposition: attachment; filename="DTE_T33_F15.xml"` (`_PRUEBA` en documentos de prueba).
Pedir como blob (los bytes van en ISO-8859-1).

### `GET /api/dte/documentos/:id/impresion` — caja | historial | facturacion
Datos para la representación impresa (ticket térmico o PDF):
```ts
{
  documento: { id: string; tipoDte: TipoDte; nombreTipo: string /* "BOLETA ELECTRÓNICA" */; folio: number;
               fechaEmision: string; estado: EstadoDocumento; esPrueba: boolean; ambiente: string };
  emisor: { rut: string; razonSocial: string; giro: string; actecos: number[]; direccion: string;
            comuna: string; ciudad: string | null; sucursalSii: number | null };
  receptor: { rut: string; razonSocial: string; giro: string | null; direccion: string | null; comuna: string | null; ciudad: string | null };
  lineas: Array<{ numero: number; codigo: string | null; nombre: string; descripcion: string | null; cantidad: number;
                  unidad: string | null; precio: number | null; descuentoMonto: number | null;
                  recargoMonto: number | null; exento: boolean; montoItem: number }>;
  descuentosGlobales: Array<{ glosa: string | null; tipo: "descuento" | "recargo"; monto: number; exento: boolean }>;
  totales: { neto: number; exento: number; iva: number; tasaIva: number | null; total: number; montosBrutos: boolean };
  formaPago: { codigo: 1 | 2; glosa: "Contado" | "Crédito" } | null;
  referencias: Array<{ tipoDocumento: number; nombreTipo: string; folio: number | string; fecha: string; codigo: number | null; razon: string | null }>;
  traslado: (Traslado & { glosaIndicador: string | null }) | null;
  timbre: {
    ted: string;          // <TED> aplanado (texto)
    tedBase64: string;    // los mismos datos en bytes ISO-8859-1, base64 — ESTO es lo que se codifica
    pdf417: { eclevel: 5; compactacion: "byte"; columnasSugeridas: 12; xDimMinMils: 6.7; relacionFila: 3; zonaSilencioPulgadas: 0.25 };
    leyenda: "Timbre Electrónico SII";
    resolucion: string | null;    // "Res. Ex. SII N° 0 de 2026"
    verificacion: "Verifique documento: www.sii.cl";
  };
  leyendaPrueba: string | null;   // "DOCUMENTO DE PRUEBA - SIN VALIDEZ TRIBUTARIA" en modo prueba
}
```

**Formato impreso recomendado** (Instructivo de emisión del SII):
- Recuadro superior derecho (en rojo en PDF): `R.U.T.: 76.123.456-0`, nombre del documento
  (`BOLETA ELECTRÓNICA`), `N° {folio}` y debajo `S.I.I. - {comuna}`.
- Emisor (razón social, giro, dirección, comuna), fecha de emisión, receptor (en facturas, guías
  y notas), líneas, totales (Neto, Exento, IVA 19 %, Total) y referencias.
- Timbre: **PDF417** con los bytes de `tedBase64`, usando **bwip-js**:
  ```ts
  import bwipjs from "bwip-js";
  const bytes = Uint8Array.from(atob(timbre.tedBase64), (c) => c.charCodeAt(0));
  bwipjs.toCanvas(canvas, {
    bcid: "pdf417", text: String.fromCharCode(...bytes), binarytext: true,
    eclevel: 5, columns: 12, rowmult: 3, scale: 2, paddingwidth: 4, paddingheight: 4,
  });
  ```
  Nivel de corrección de errores **5**, compactación binaria, sin "truncated". Tamaño impreso
  recomendado máx. 3 cm × 9 cm.
- Bajo el código: `Timbre Electrónico SII`, `Res. Ex. SII N° X de AAAA` y
  `Verifique documento: www.sii.cl`.
- Si `leyendaPrueba` no es null, imprimirla destacada.

---

## Guías de despacho (52)

```ts
type Traslado = {
  indicador: 1|2|3|4|5|6|7|8|9;  // IndTraslado (ver tabla)
  tipoDespacho?: 1|2|3;          // 1 por cuenta del receptor, 2 emisor a instalaciones del cliente, 3 emisor a otras instalaciones
  patente?: string;
  rutTransportista?: string;
  chofer?: { rut: string; nombre: string };
  direccionDestino?: string; comunaDestino?: string; ciudadDestino?: string;
};
```
IndTraslado: 1 operación constituye venta · 2 ventas por efectuar · 3 consignaciones ·
4 entrega gratuita · 5 traslados internos · 6 otros traslados no venta · 7 guía de devolución ·
8 traslado para exportación (no venta) · 9 venta para exportación.

### `POST /api/dte/guias` — facturacion
```ts
{
  clienteId?: string;            // o bien receptor explícito
  receptor?: { rut: string; razonSocial: string; giro?: string; direccion: string; comuna: string; ciudad?: string };
  indTraslado: 1..9;
  tipoDespacho?: 1..3;
  items: Array<{                 // 1..60
    productoId?: string;         // toma nombre, SKU e indicador exento del producto
    nombre?: string;             // obligatorio si no hay productoId
    codigo?: string;
    cantidad: number;
    precio?: number;             // pesos enteros IVA incluido; 0 o vacío = guía sin valores
    exento?: boolean;
  }>;
  transporte?: { patente?: string; rutTransportista?: string; rutChofer?: string; nombreChofer?: string;
                 direccionDestino?: string; comunaDestino?: string; ciudadDestino?: string };
}
```
- Con `indTraslado: 5` (traslado interno) y sin receptor, el receptor es el propio emisor.
- Sin receptor ni cliente en otros casos → `400`. El giro del receptor es obligatorio salvo
  traslado al mismo RUT.
- **La guía NO mueve stock**: es solo el documento tributario del traslado. Las transferencias
  entre bodegas siguen registrándose en Bodegas.
Respuesta `201`: `DocumentoDetalle`.

## Notas manuales sobre una factura

### `POST /api/dte/notas` — facturacion
```ts
{
  tipoDte: 61 | 56;              // nota de crédito | nota de débito
  documentoId: string;           // factura (33) a corregir
  codRef: 1 | 2 | 3;             // 1 anula (solo 61) · 2 corrige texto (montos en 0) · 3 corrige montos
  razon: string;                 // máx. 90 (RazonRef); en codRef 2 es también la línea de detalle
  items?: Array<{ productoId?: string; nombre?: string; cantidad: number; precio?: number; exento?: boolean }>; // obligatorio en codRef 3
}
```
Respuesta `201`: `DocumentoDetalle`. Errores: `400` si el documento no es factura,
`409` si la factura fue rechazada o si mezcla real/prueba con el modo actual.

---

## Envíos al SII

```ts
type EnvioSii = {
  id: string;
  tipo: "dte" | "boleta";
  ambiente: string;
  trackId: string | null;
  estado: "enviado" | "recibido" | "pendiente" | "aceptado" | "reparos" | "rechazado" | "error";
  glosa: string | null;
  intentosConsulta: number;
  proximaConsulta: string | null;
  creadoEn: string; actualizadoEn: string;
  documentos: DocumentoResumen[];
};
```

### `GET /api/dte/envios?estado=&pagina=&porPagina=` — facturacion
Respuesta: `{ total, pagina, porPagina, filas: EnvioSii[] }`.

### `POST /api/dte/documentos/:id/enviar` — facturacion
Envía ahora un documento `generado` o `error` que no tenga envío.
Respuesta `200` `{ enviado: true, envioId, trackId, documentos: 1, documento: DocumentoListado }`
o `422` `{ enviado: false, error: string, documentos: 1, documento }` si el SII rechazó la subida
o el XML no cumplió el esquema. `409`: "Los documentos de prueba no se envían al SII",
"El documento ya fue enviado al SII (track ID …)", emisor no habilitado. `502`: sin conexión.

### `POST /api/dte/documentos/:id/reemitir` — facturacion (admin siempre)
Reemite un documento **rechazado** por el SII o en **error** (no cumplió el esquema, se agotaron
los reintentos): genera un documento **nuevo, con folio nuevo y fecha de hoy**, con el mismo
contenido (receptor, líneas, descuentos, referencias, traslado, forma de pago). Sin body.
- El documento nuevo trae `reemplazaAId` = id del anterior y queda `generado` (el worker lo envía).
- El anterior pasa a `estado: "reemplazado"` con `reemplazadoPorId`, y deja de estar vinculado a
  la venta/devolución: **la venta (o devolución) pasa a apuntar al documento nuevo**
  (`venta.documento` en `GET /api/ventas/:id`).
- Todo en una transacción: si falla (sin folios, emisor no listo), no se consume folio.

Respuesta `201`: `DocumentoDetalle` del documento nuevo. Errores:
- `404` documento no existe.
- `409` "Solo se reemiten documentos rechazados o con error (estado actual: aceptado)",
  "El documento ya fue reemplazado", "Los documentos de prueba no se reemiten",
  "El SII aún está procesando el documento (track ID …): consulta su estado antes de reemitirlo"
  (estado `error` con un envío con track ID aún abierto),
  "El documento tiene notas que lo referencian: no se puede reemitir",
  "Desactiva el modo prueba para reemitir documentos reales", ambiente distinto al del emisor,
  y los mismos `409` de emisión (sin folios, CAF vencido, emisor no habilitado…).

Mostrar el botón "Reemitir" solo en documentos con `estado` `"rechazado"` o `"error"` y
`esPrueba: false`. `GET /api/dte/documentos?estado=reemplazado` lista los reemplazados.

### `POST /api/dte/envios/:id/consultar` — facturacion
Consulta el estado en el SII y actualiza el envío y sus documentos.
Respuesta: `{ envioId, trackId, estado, codigoSii, glosa, envio: EnvioSii }`.

### `POST /api/dte/envios/pendientes` — admin
Fuerza un ciclo de envío (lo mismo que hace el worker). Respuesta:
`{ omitido: string | null; envios: Array<{ enviado: boolean; envioId?: string; trackId?: string; error?: string; documentos: number }> }`.

---

## Configuración del negocio
`PUT /api/negocio` acepta `documentoVentaDefecto: "interno" | "boleta"`. Elegir `"boleta"`
cuando la boleta no está disponible responde `409` "No puedes usar la boleta electrónica por
defecto: …". `"factura"` no se acepta como valor por defecto (`400`). La configuración inicial
(`POST /api/setup`, campo `negocio.documentoVentaDefecto`) aplica la misma regla: en una
instalación nueva la facturación nunca está lista, así que solo `"interno"` (o vacío) es válido.
