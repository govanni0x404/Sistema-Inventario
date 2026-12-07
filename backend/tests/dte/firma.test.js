const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { firmarXml, verificarFirma } = require("../../src/lib/dte/firma");
const { verificarTimbres } = require("../../src/lib/dte/timbre");
const { decodificarXml } = require("../../src/lib/dte/xml");
const { validarXsd } = require("../../src/lib/dte/validador-xsd");
const { certificadoPrueba, verificarConXmlCrypto } = require("./helpers");

// Ejemplo oficial publicado por el SII (EnvioDTE con la factura F60T33 firmada y timbrada).
const EJEMPLO_SII = fs.readFileSync(path.join(__dirname, "fixtures", "F60T33-ejemplo-oficial-SII.xml"));

describe("Firma XMLDSig", () => {
  const { cert } = certificadoPrueba();

  describe("ejemplo oficial del SII", () => {
    const xml = decodificarXml(EJEMPLO_SII);

    test("ambas firmas verifican en modo SII (DTE aislado + sobre con C14N estándar)", () => {
      const r = verificarFirma(xml);
      expect(r.valido).toBe(true);
      expect(r.firmas.map((f) => [f.referencia, f.modo, f.valido])).toEqual([
        ["#F60T33", "dte-aislado", true],
        ["#SetDoc", "estandar", true],
      ]);
    });

    test("con C14N estricto la firma del DTE no verifica: el SII firma el DTE sin namespaces heredados", () => {
      expect(verificarFirma(xml, { modo: "estricto" }).firmas.map((f) => f.valido)).toEqual([false, true]);
      // Verificador independiente (xml-crypto) llega a la misma conclusión. Se usa la llave del
      // RSAKeyValue porque en el ejemplo el X509Certificate no corresponde a esa llave.
      const modulo = /<Modulus>([\s\S]*?)<\/Modulus>/.exec(xml)[1].replace(/\s+/g, "");
      const exponente = /<Exponent>([\s\S]*?)<\/Exponent>/.exec(xml)[1].replace(/\s+/g, "");
      const llavePem = crypto.createPublicKey({
        key: { kty: "RSA", n: Buffer.from(modulo, "base64").toString("base64url"), e: Buffer.from(exponente, "base64").toString("base64url") },
        format: "jwk",
      }).export({ type: "spki", format: "pem" });
      expect(verificarConXmlCrypto(xml, llavePem)).toEqual([false, true]);
      // Extraído como documento independiente (como lo valida el SII), el DTE sí verifica.
      const dte = xml.slice(xml.indexOf("<DTE"), xml.indexOf("</DTE>") + 6);
      expect(verificarConXmlCrypto(dte, llavePem)).toEqual([true]);
    });

    test("el timbre (TED) del ejemplo verifica con la llave pública del CAF", () => {
      expect(verificarTimbres(xml)).toEqual([{ tipo: 33, folio: 60, valido: true }]);
    });

    test("valida contra EnvioDTE_v10.xsd oficial", async () => {
      const r = await validarXsd(EJEMPLO_SII);
      expect(r).toEqual({ valido: true, errores: [] });
    });
  });

  test("firma un elemento por ID y la firma verifica con xml-crypto", () => {
    const xml = '<Raiz version="1.0"><Datos ID="D1"><Nombre>Peñalolén &amp; Cía</Nombre><Monto>100</Monto></Datos></Raiz>';
    const firmado = firmarXml(xml, "D1", cert);
    expect(firmado).toMatch(/<Reference URI="#D1">/);
    expect(firmado).toMatch(/<X509Certificate>/);
    expect(firmado).toMatch(/<Modulus>/);
    expect(firmado.indexOf("<Signature")).toBeGreaterThan(firmado.indexOf("</Datos>"));
    expect(verificarFirma(firmado).valido).toBe(true);
    expect(verificarConXmlCrypto(firmado, cert.certPem)).toEqual([true]);
  });

  test("firma del documento completo (URI vacía + enveloped-signature), como el getToken", () => {
    const xml = '<?xml version="1.0"?>\n<getToken><item><Semilla>030530912644</Semilla></item></getToken>';
    const firmado = firmarXml(xml, "", cert);
    expect(firmado.startsWith('<?xml version="1.0"?>\n<getToken><item><Semilla>030530912644</Semilla></item><Signature')).toBe(true);
    expect(firmado.endsWith("</Signature></getToken>")).toBe(true);
    // Digest publicado por el SII en la documentación del API de boletas para esta semilla.
    expect(firmado).toContain("<DigestValue>l2s9BqLppHaWo+w1Al1J5SsYScs=</DigestValue>");
    expect(firmado).toContain("http://www.w3.org/2000/09/xmldsig#enveloped-signature");
    expect(verificarFirma(firmado).valido).toBe(true);
    expect(verificarConXmlCrypto(firmado, cert.certPem)).toEqual([true]);
  });

  test("detecta alteraciones del contenido y de la firma", () => {
    const firmado = firmarXml('<Raiz><Datos ID="D1"><Monto>100</Monto></Datos></Raiz>', "D1", cert);
    const alterado = firmado.replace("<Monto>100</Monto>", "<Monto>999</Monto>");
    const r = verificarFirma(alterado);
    expect(r.valido).toBe(false);
    expect(r.firmas[0]).toMatchObject({ digestValido: false });
    expect(verificarConXmlCrypto(alterado, cert.certPem)).toEqual([false]);
    const firmaAlterada = firmado.replace(/<SignatureValue>([A-Za-z0-9+/])/, (m, c) => `<SignatureValue>${c === "A" ? "B" : "A"}`);
    expect(verificarFirma(firmaAlterada).firmas[0]).toMatchObject({ digestValido: true, firmaValida: false });
  });

  test("errores de uso", () => {
    expect(() => firmarXml("<a/>", "X", cert)).toThrow(/No existe un elemento con ID/);
    expect(() => firmarXml('<a><b><c ID="X"/></b></a>', "X", cert)).toThrow(/hijo directo/);
    expect(() => firmarXml('<a><b ID="X"/></a>', "X", {})).toThrow(/llave privada/);
  });
});
