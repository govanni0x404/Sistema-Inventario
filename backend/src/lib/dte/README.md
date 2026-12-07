# Librería DTE (facturación electrónica SII)

Librería pura (sin base de datos, rutas ni UI) para generar, timbrar, firmar, enviar y consultar
Documentos Tributarios Electrónicos del SII de Chile.

Documentos soportados:

| Tipo | Documento | Sobre de envío | Precios por defecto |
|------|-----------|----------------|---------------------|
| 33 | Factura electrónica | EnvioDTE | netos |
| 39 | Boleta electrónica | EnvioBOLETA | brutos (IVA incluido) |
| 41 | Boleta exenta electrónica | EnvioBOLETA | exentos |
| 52 | Guía de despacho electrónica | EnvioDTE | netos (puede ir sin precios) |
| 56 | Nota de débito electrónica | EnvioDTE | netos |
| 61 | Nota de crédito electrónica | EnvioDTE | netos |

```js
const dte = require("./src/lib/dte");
```

## Flujo completo

```js
const fs = require("node:fs");
const {
  cargarCertificado, parseCaf, construirDte, construirEnvioDte, ClienteSii, validarXsd,
} = require("./src/lib/dte");

// 1. Material del emisor
const certificado = cargarCertificado(fs.readFileSync("firma.pfx"), "clave");
const caf = parseCaf(fs.readFileSync("FoliosSII76123456033.xml"));

// 2. Documento (timbrado con el CAF y firmado con el certificado)
const factura = construirDte({
  tipo: 33,
  folio: 15,
  fechaEmision: "2026-03-10",
  emisor: {
    rut: "76123456-0", razonSocial: "Mi Empresa SpA", giro: "Ferretería",
    acteco: [475201], direccion: "Av. Siempre Viva 123", comuna: "Ñuñoa", ciudad: "Santiago",
  },
  receptor: {
    rut: "77777777-7", razonSocial: "Cliente S.A.", giro: "Construcción",
    direccion: "Los Carrera 456", comuna: "Concepción",
  },
  items: [{ nombre: "Taladro", codigo: "TAL-800", cantidad: 2, precio: 45990, descuentoPct: 5 }],
  caf,
  certificado,
});
// factura.xml (string sin declaración), factura.ted (para el PDF417), factura.totales

// 3. Sobre firmado
const envio = construirEnvioDte([factura], {
  rutEmisor: "76123456-0",
  fechaResolucion: "2026-01-20", // FchResol entregada por el SII
  numeroResolucion: 0,           // 0 en certificación
}, certificado);
await validarXsd(envio.buffer);  // { valido, errores }

// 4. Envío y consulta
const sii = new ClienteSii({ ambiente: "certificacion", certificado });
const { trackId } = await sii.enviar(envio.buffer, { rutEmisor: "76123456-0" });
const estado = await sii.consultarEstado(trackId, { rutEmisor: "76123456-0" });
// estado.estado: "recibido" | "pendiente" | "aceptado" | "reparos" | "rechazado"
```

Para boletas: `construirEnvioBoleta(...)` y `sii.enviar(buffer, { rutEmisor, esBoleta: true })`,
`sii.consultarEstado(trackId, { rutEmisor, esBoleta: true })`.

## API

### `caf.js`
- `parseCaf(xml | Buffer)` → `{ rutEmisor, razonSocial, tipoDte, folioDesde, folioHasta,
  fechaAutorizacion, idk, ambiente, modulo, exponente, privateKeyPem, publicKeyPem, cafXml,
  cafXmlPlano }`. `cafXml` es el nodo `<CAF>` exacto del archivo; `cafXmlPlano` es el mismo nodo
  sin blancos entre tags (lo que va dentro del TED). Verifica que RSASK corresponda a RSAPK.
- `folioEnRango(caf, folio)`, `fechaVencimientoCaf(caf)` (AAAA-MM-DD o `null`),
  `cafVigente(caf, fecha?)`, `validarCafParaFolio(caf, { tipoDte, folio, rutEmisor, fecha })`
  (lanza `ErrorDte` con códigos `CAF_TIPO`, `CAF_RUT`, `CAF_FOLIO_FUERA_DE_RANGO`, `CAF_VENCIDO`).
- `ambienteCaf(idk)`: 100 → certificación, 300 → producción, 666 → prueba local.
- Vencimiento: tipos 33, 43, 46, 56 y 61 vencen 180 días después de FA; boletas y guías no vencen.

### `certificado.js`
- `cargarCertificado(buffer, password)` → `{ certPem, keyPem, rut, nombre, email, emisor,
  numeroSerie, huella, validoDesde, validoHasta }`. El RUT se lee de subjectAltName (otherName
  OID 1.3.6.1.4.1.8321.1, como los certificados chilenos) o del serialNumber del sujeto.
  Errores: `CERTIFICADO_PASSWORD`, `CERTIFICADO_INVALIDO`.
- `certificadoVigente(certificado, fecha?)`.

### `totales.js`
- `calcularTotales({ tipo, items, descuentosGlobales?, montosBrutos?, tasaIva?, codRef? })` →
  `{ tipo, montosBrutos, lineas, descuentosGlobales, totales: { mntNeto, mntExe, tasaIva, iva, mntTotal } }`.
- Ítem: `{ nombre, descripcion?, codigo? (string o { tipo, valor }), unidad?, cantidad? (1),
  precio, descuentoPct?, descuentoMonto?, recargoPct?, recargoMonto?, exento? }`. Cantidades y
  precios admiten hasta 6 decimales (se calcula con BigInt, sin errores de punto flotante).
- Descuento/recargo global: `{ tipo: "%" | "$", valor, glosa?, exento?, movimiento?: "D" | "R" }`.
- Reglas: `MontoItem = round(cantidad × precio) − descuento + recargo`.
  Precios netos: `IVA = round(neto × 19%)`, `total = neto + IVA + exento`.
  Precios brutos (boletas, o facturas/notas con `montosBrutos: true` → `MntBruto=1`):
  `neto = round(bruto / 1,19)`, `IVA = bruto − neto`, `total = bruto + exento`.
- Montos en cero solo en guías (52) o notas con `codRef: 2` (corrige texto).
- `netoDesdeBruto(bruto, tasa?)`, `ivaDesdeNeto(neto, tasa?)`.

### `documento.js`
- `construirDte(opciones)` → `{ xml, id, tipo, folio, fechaEmision, timestamp, ted, totales,
  lineas, descuentosGlobales, montosBrutos, rutEmisor, rutReceptor }`.
- Opciones: `tipo, folio, fechaEmision, emisor, receptor, items, descuentosGlobales`
  (o `descuentoGlobal`), `referencias, montosBrutos, formaPago` (33: 1 contado por defecto),
  `terminoPago, fechaVencimiento, traslado` (52), `indicadorServicio` (boletas, 3 por defecto),
  `caf` (objeto de `parseCaf` o XML crudo), `certificado` (`{ keyPem, certPem }`),
  `timestamp` (Date para TSTED/TmstFirma), `sinFirma` (solo pruebas), `tasaIva`.
- Emisor: `{ rut, razonSocial, giro, acteco (número o arreglo, máx. 4), direccion, comuna,
  ciudad?, telefono? (hasta 2), correo?, sucursal?, codigoSucursalSii?, codigoVendedor? }`.
  En boletas se emite como `RznSocEmisor`/`GiroEmisor` y no lleva Acteco.
- Receptor: `{ rut, razonSocial, giro, direccion, comuna, ciudad?, contacto?, correo?, codigoInterno? }`.
  En boletas es opcional: por defecto `66666666-6` / "CONSUMIDOR FINAL".
- Referencia (33/52/56/61): `{ tipoDocumento, folio, fecha, codigo? (CodRef 1/2/3), razon?, global?, rutOtro? }`.
  Las notas 56/61 exigen al menos una referencia con `codigo`. En boletas:
  `{ tipoDocumento?, folio?, codigo? (texto), razon?, codigoVendedor?, codigoCaja? }`.
- Traslado (52): `{ indicador (IndTraslado 1-9, obligatorio), tipoDespacho?, patente?,
  rutTransportista?, chofer?: { rut, nombre }, direccionDestino?, comunaDestino?, ciudadDestino? }`.
- Los textos se sanean a ISO-8859-1 (comillas tipográficas, guiones largos, emojis), se
  escapan las 5 entidades XML y se truncan a los largos del esquema (RznSoc 100, GiroEmis 80,
  GiroRecep 40, NmbItem 80, DirRecep 70, RSR/IT1 40, etc.).
- El ID del documento es `F{folio}T{tipo}` (formato del ejemplo oficial del SII).

### `timbre.js`
- `construirTed({ caf, tipo, folio, fechaEmision, rutEmisor, rutReceptor, razonSocialReceptor,
  montoTotal, item1, timestamp })` → `{ xml, ddPlano, firma }`. FRMT = RSA-SHA1 con RSASK sobre
  `<DD>` aplanado en bytes ISO-8859-1.
- `verificarTimbres(xml)` → `[{ tipo, folio, valido }]` (verifica con RSAPK del CAF incluido).

### `firma.js`
- `firmarXml(xml, referenciaId, { keyPem, certPem })`: firma enveloped como último hijo de la
  raíz. `referenciaId` = ID de un hijo directo de la raíz, o `""` para firmar el documento
  completo (getToken). C14N inclusivo, RSA-SHA1, SHA1, KeyValue + X509Certificate.
- `verificarFirma(xml, { modo = "sii" | "estricto", certPem? })` → `{ valido, firmas: [...] }`.

### `envio.js`
- `construirEnvioDte(dtes, caratula, certificado)` y `construirEnvioBoleta(dtes, caratula, certificado)`
  → `{ xml, buffer (ISO-8859-1), id: "SetDoc", timestamp, rutEmisor, rutEnvia, subtotales }`.
- `caratula`: `{ rutEmisor, fechaResolucion, numeroResolucion, rutEnvia? (RUT del certificado),
  rutReceptor? (60803000-K), timestamp? }`. `dtes`: strings XML u objetos `{ xml }`.

### `sii-cliente.js`
- `new ClienteSii({ ambiente: "certificacion" | "produccion", certificado, fetchImpl?, duracionTokenMs?, ahora? })`.
- `obtenerSemilla({ esBoleta })`, `obtenerToken({ esBoleta, forzar })` (caché de 30 min por
  servicio; DTE y boletas tienen tokens distintos), `invalidarToken({ esBoleta })`.
- `enviar(xml | Buffer, { rutEmisor, rutEnvia?, esBoleta?, nombreArchivo? })` → `{ trackId, estado, fechaRecepcion, raw }`.
  Si el SII responde "no autenticado" (STATUS 5 / HTTP 401) renueva el token y reintenta una vez.
  No reintenta por errores de red (evita envíos duplicados).
- `consultarEstado(trackId, { rutEmisor, esBoleta? })` → `{ trackId, estado, parcial?, codigoSii,
  glosa, estadisticas: [{ tipo, informados, aceptados, rechazados, reparos }], documentos, raw }`.
  `documentos` solo viene en boletas (detalle_rep_rech).
- Errores: `ErrorSii` con `codigo` (`SII_SIN_CONEXION`, `SII_SEMILLA`, `SII_TOKEN`,
  `SII_ENVIO_RECHAZADO`, `SII_NO_AUTORIZADO`, `SII_CONSULTA_ESTADO`, `SII_RESPUESTA_INVALIDA`,
  `SII_SOAP_FAULT`), `estado`, `detalle`, `respuesta`, `http`.

| Servicio | Certificación | Producción |
|----------|---------------|------------|
| Semilla / token DTE (SOAP) | `https://maullin.sii.cl/DTEWS/CrSeed.jws`, `GetTokenFromSeed.jws` | `https://palena.sii.cl/...` |
| Envío DTE | `https://maullin.sii.cl/cgi_dte/UPL/DTEUpload` | `https://palena.sii.cl/cgi_dte/UPL/DTEUpload` |
| Estado DTE | `https://maullin.sii.cl/DTEWS/QueryEstUp.jws` (getEstUp) | `https://palena.sii.cl/...` |
| Semilla / token boletas | `https://apicert.sii.cl/recursos/v1/boleta.electronica.semilla` / `.token` | `https://api.sii.cl/recursos/v1/...` |
| Envío boletas | `https://pangal.sii.cl/recursos/v1/boleta.electronica.envio` | `https://rahue.sii.cl/recursos/v1/...` |
| Estado boletas | `https://apicert.sii.cl/recursos/v1/boleta.electronica.envio/{rut}-{dv}-{trackid}` | `https://api.sii.cl/...` |

### `pdf417.js`
- `tedParaPdf417(xml)` → string del `<TED>` aplanado; `bytesPdf417(xml)` → Buffer ISO-8859-1.
- `PARAMETROS_PDF417`: ECL 5, compactación binaria, X ≥ 6,7 mils, relación 3:1, zona de silencio 0,25".
- El dibujo se deja al frontend/PDF. Librería recomendada: **bwip-js** (`bcid: "pdf417"`,
  `eclevel: 5`, datos binarios).

### `validador-xsd.js`
- `validarXsd(xml | Buffer, esquema?)` → `Promise<{ valido, errores }>`; esquema `"EnvioDTE"`,
  `"EnvioBOLETA"` o `"DTE"` (se deduce de la raíz). Usa los XSD oficiales en `./xsd`
  (DTE_v10 actualizado 06/02/2026 y EnvioBOLETA_v11 de 2024) mediante `xmllint-wasm`.
  Un DTE suelto (sin namespace) no valida solo: valide el sobre completo.

### `testing/generador.js` (solo pruebas / modo prueba)
- `crearCertificadoPrueba({ rut, nombre, email, password, diasValidez, desde, bits })` →
  `{ pfx, password, certPem, keyPem, rut }` (autofirmado, con el RUT en subjectAltName).
- `crearCafPrueba({ rutEmisor, razonSocial, tipoDte, folioDesde, folioHasta, fechaAutorizacion, idk, bits })`
  → `{ xml, buffer, privateKeyPem, publicKeyPem }` (llave RSA 512 bits exponente 3, IDK 666).
- Nada de esto es válido ante el SII.

## Particularidades del SII implementadas

1. **Firma del DTE "aislada"**: cada `<DTE version="1.0">` se genera sin `xmlns` y se firma como
   documento independiente. Dentro del `EnvioDTE` (que declara `xmlns` y `xmlns:xsi`) el SII sigue
   validando esa firma sin los namespaces heredados. Verificado contra el ejemplo oficial F60T33
   del SII: su firma de DTE solo verifica así; la firma del sobre (`SetDoc`) sí usa C14N estándar
   con los namespaces heredados. `verificarFirma` (modo `"sii"`) reproduce ese comportamiento.
2. **Timbre**: el `<DD>` se firma aplanado (sin blancos entre tags), sin namespaces, en
   ISO-8859-1 y con las entidades XML escapadas (`A&amp;B`), según el Instructivo de emisión A.2.4.
3. **Codificación**: todo el XML se serializa en ISO-8859-1 (`aIso88591`); el digest XMLDSig se
   calcula sobre la forma canónica (UTF-8), como define el estándar C14N.
4. **getToken**: `<getToken><item><Semilla/></item></getToken>` firmado con `Reference URI=""` y
   transformación enveloped-signature; el digest coincide con el publicado por el SII en la
   documentación del API de boletas.
