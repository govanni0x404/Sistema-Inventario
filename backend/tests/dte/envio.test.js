const iconv = require("iconv-lite");
const { construirDte } = require("../../src/lib/dte/documento");
const { construirEnvioDte, construirEnvioBoleta } = require("../../src/lib/dte/envio");
const { verificarFirma } = require("../../src/lib/dte/firma");
const { parsearXml, textoDe } = require("../../src/lib/dte/xml");
const {
  TIMESTAMP, FECHA, EMISOR, RECEPTOR, certificadoPrueba, cafPrueba, verificarConXmlCrypto,
} = require("./helpers");

function dte(tipo, folio, extra = {}) {
  const { cert } = certificadoPrueba();
  return construirDte({
    tipo,
    folio,
    fechaEmision: FECHA,
    timestamp: TIMESTAMP,
    emisor: EMISOR,
    receptor: [39, 41].includes(tipo) ? undefined : RECEPTOR,
    items: [{ nombre: "Producto", precio: 1000 }],
    caf: cafPrueba(tipo).caf,
    certificado: cert,
    ...extra,
  });
}

const CARATULA = { rutEmisor: EMISOR.rut, fechaResolucion: "2026-01-20", numeroResolucion: 0, timestamp: TIMESTAMP };

describe("Sobres de envío", () => {
  const { cert } = certificadoPrueba();

  test("EnvioDTE: raíz, carátula y subtotales por tipo", () => {
    const envio = construirEnvioDte([dte(33, 1), dte(33, 2), dte(52, 3, { traslado: { indicador: 6 } })], CARATULA, cert);
    expect(envio.xml.startsWith('<?xml version="1.0" encoding="ISO-8859-1"?>\n<EnvioDTE xmlns="http://www.sii.cl/SiiDte" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sii.cl/SiiDte EnvioDTE_v10.xsd" version="1.0"><SetDTE ID="SetDoc"><Caratula version="1.0">')).toBe(true);
    const doc = parsearXml(envio.xml);
    expect(textoDe(doc, "RutEmisor")).toBe("76123456-0");
    expect(textoDe(doc, "RutEnvia")).toBe("12345678-5");
    expect(textoDe(doc, "RutReceptor")).toBe("60803000-K");
    expect(textoDe(doc, "FchResol")).toBe("2026-01-20");
    expect(textoDe(doc, "NroResol")).toBe("0");
    expect(textoDe(doc, "TmstFirmaEnv")).toBe("2026-03-10T12:30:00");
    expect(envio.xml).toContain("<SubTotDTE><TpoDTE>33</TpoDTE><NroDTE>2</NroDTE></SubTotDTE><SubTotDTE><TpoDTE>52</TpoDTE><NroDTE>1</NroDTE></SubTotDTE>");
    expect(envio.subtotales).toEqual([{ tipo: 33, cantidad: 2 }, { tipo: 52, cantidad: 1 }]);
    expect(doc.getElementsByTagName("DTE")).toHaveLength(3);
    expect(envio.xml.endsWith("</Signature></EnvioDTE>")).toBe(true);
    // El Buffer es ISO-8859-1 con los caracteres latinos en un byte.
    expect(envio.buffer.includes(iconv.encode("Ñandú", "latin1"))).toBe(true);
  });

  test("firma del sobre: SetDoc verifica con verificador independiente; los DTE en modo SII", () => {
    const envio = construirEnvioDte([dte(33, 1)], CARATULA, cert);
    const propio = verificarFirma(envio.xml);
    expect(propio.firmas.map((f) => [f.referencia, f.modo, f.valido])).toEqual([
      ["#F1T33", "dte-aislado", true],
      ["#SetDoc", "estandar", true],
    ]);
    // xml-crypto (C14N estándar) valida la firma del sobre...
    expect(verificarConXmlCrypto(envio.xml, cert.certPem)[1]).toBe(true);
    // ...y la del DTE si se extrae como documento independiente (como el ejemplo oficial).
    const soloDte = envio.xml.slice(envio.xml.indexOf("<DTE "), envio.xml.indexOf("</DTE>") + 6);
    expect(verificarConXmlCrypto(soloDte, cert.certPem)).toEqual([true]);
  });

  test("EnvioBOLETA solo acepta boletas y máximo 2 subtotales", () => {
    const envio = construirEnvioBoleta([dte(39, 1), dte(41, 2)], CARATULA, cert);
    expect(envio.xml).toContain('<EnvioBOLETA xmlns="http://www.sii.cl/SiiDte"');
    expect(envio.xml).toContain("EnvioBOLETA_v11.xsd");
    expect(envio.subtotales).toEqual([{ tipo: 39, cantidad: 1 }, { tipo: 41, cantidad: 1 }]);
    expect(verificarFirma(envio.xml).valido).toBe(true);
    expect(() => construirEnvioBoleta([dte(33, 1)], CARATULA, cert)).toThrow(/tipo 33 no puede ir en un EnvioBOLETA/);
    expect(() => construirEnvioDte([dte(39, 1)], CARATULA, cert)).toThrow(/tipo 39 no puede ir en un EnvioDTE/);
  });

  test("validaciones de la carátula y del contenido", () => {
    const d = dte(33, 1);
    expect(() => construirEnvioDte([], CARATULA, cert)).toThrow(/al menos un documento/);
    expect(() => construirEnvioDte([d], { ...CARATULA, fechaResolucion: undefined }, cert)).toThrow(/FchResol/);
    expect(() => construirEnvioDte([d], { ...CARATULA, rutEmisor: "11111111-1" }, cert)).toThrow(/distinto a la carátula/);
    expect(() => construirEnvioDte([d], CARATULA, {})).toThrow(/certificado/);
    expect(() => construirEnvioDte([d], { ...CARATULA, numeroResolucion: -1 }, cert)).toThrow(/resolución/);
    expect(() => construirEnvioBoleta(Array(501).fill(dte(39, 1).xml), CARATULA, cert)).toThrow(/máximo 500/);
    // Acepta strings con declaración XML.
    const conDeclaracion = `<?xml version="1.0" encoding="ISO-8859-1"?>\n${d.xml}`;
    expect(construirEnvioDte([conDeclaracion], CARATULA, cert).xml.match(/<\?xml/g)).toHaveLength(1);
  });
});
