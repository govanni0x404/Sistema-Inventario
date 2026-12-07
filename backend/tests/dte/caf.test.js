const crypto = require("node:crypto");
const {
  parseCaf, folioEnRango, cafVigente, fechaVencimientoCaf, validarCafParaFolio, ambienteCaf,
} = require("../../src/lib/dte/caf");
const { crearCafPrueba } = require("../../src/lib/dte/testing/generador");
const { aplanar } = require("../../src/lib/dte/xml");

describe("CAF", () => {
  const generado = crearCafPrueba({
    rutEmisor: "76.123.456-0",
    razonSocial: "Comercial Ñandú & Cía",
    tipoDte: 33,
    folioDesde: 10,
    folioHasta: 20,
    fechaAutorizacion: "2026-01-15",
  });

  test("lee los datos del CAF desde un Buffer ISO-8859-1", () => {
    const caf = parseCaf(generado.buffer);
    expect(caf).toMatchObject({
      rutEmisor: "76123456-0",
      razonSocial: "Comercial Ñandú & Cía",
      tipoDte: 33,
      folioDesde: 10,
      folioHasta: 20,
      fechaAutorizacion: "2026-01-15",
      idk: 666,
      ambiente: "prueba",
    });
    expect(caf.privateKeyPem).toMatch(/BEGIN RSA PRIVATE KEY/);
    expect(caf.publicKeyPem).toMatch(/BEGIN PUBLIC KEY/);
  });

  test("conserva el nodo <CAF> exacto y su versión aplanada", () => {
    const caf = parseCaf(generado.xml);
    expect(caf.cafXml.startsWith('<CAF version="1.0">')).toBe(true);
    expect(caf.cafXml.endsWith("</CAF>")).toBe(true);
    expect(generado.xml).toContain(caf.cafXml);
    expect(caf.cafXmlPlano).toBe(aplanar(caf.cafXml));
    expect(caf.cafXmlPlano).not.toMatch(/>\s+</);
    expect(caf.cafXmlPlano).toContain("<RS>Comercial Ñandú &amp; Cía</RS>");
  });

  test("la llave RSA del CAF es de 512 bits con exponente 3, como las del SII", () => {
    const caf = parseCaf(generado.xml);
    expect(Buffer.from(caf.modulo, "base64").length * 8).toBe(512);
    expect(caf.exponente).toBe("Aw==");
    const firma = crypto.sign("sha1", Buffer.from("hola"), caf.privateKeyPem);
    expect(crypto.verify("sha1", Buffer.from("hola"), caf.publicKeyPem, firma)).toBe(true);
  });

  test("valida rango de folios", () => {
    const caf = parseCaf(generado.xml);
    expect(folioEnRango(caf, 10)).toBe(true);
    expect(folioEnRango(caf, 20)).toBe(true);
    expect(folioEnRango(caf, 9)).toBe(false);
    expect(folioEnRango(caf, 21)).toBe(false);
    expect(folioEnRango(caf, 10.5)).toBe(false);
  });

  test("CAF de facturas vence a los 180 días; boletas y guías no vencen", () => {
    const caf33 = parseCaf(generado.xml);
    expect(fechaVencimientoCaf(caf33)).toBe("2026-07-14");
    expect(cafVigente(caf33, "2026-07-13")).toBe(true);
    expect(cafVigente(caf33, "2026-07-14")).toBe(false);
    const caf39 = parseCaf(crearCafPrueba({ tipoDte: 39, fechaAutorizacion: "2020-01-01" }).xml);
    const caf52 = parseCaf(crearCafPrueba({ tipoDte: 52, fechaAutorizacion: "2020-01-01" }).xml);
    expect(fechaVencimientoCaf(caf39)).toBeNull();
    expect(cafVigente(caf39, "2030-01-01")).toBe(true);
    expect(cafVigente(caf52, "2030-01-01")).toBe(true);
    for (const tipo of [56, 61]) {
      expect(fechaVencimientoCaf(parseCaf(crearCafPrueba({ tipoDte: tipo, fechaAutorizacion: "2026-01-15" }).xml))).toBe("2026-07-14");
    }
  });

  test("validarCafParaFolio entrega errores claros", () => {
    const caf = parseCaf(generado.xml);
    expect(validarCafParaFolio(caf, { tipoDte: 33, folio: 15, rutEmisor: "76123456-0", fecha: "2026-02-01" })).toBe(true);
    expect(() => validarCafParaFolio(caf, { tipoDte: 39, folio: 15 })).toThrow(expect.objectContaining({ codigo: "CAF_TIPO" }));
    expect(() => validarCafParaFolio(caf, { folio: 15, rutEmisor: "11111111-1" })).toThrow(expect.objectContaining({ codigo: "CAF_RUT" }));
    expect(() => validarCafParaFolio(caf, { folio: 99 })).toThrow(expect.objectContaining({ codigo: "CAF_FOLIO_FUERA_DE_RANGO" }));
    expect(() => validarCafParaFolio(caf, { folio: 15, fecha: "2026-08-01" })).toThrow(expect.objectContaining({ codigo: "CAF_VENCIDO" }));
  });

  test("ambiente según IDK", () => {
    expect(ambienteCaf(100)).toBe("certificacion");
    expect(ambienteCaf(300)).toBe("produccion");
    expect(ambienteCaf(666)).toBe("prueba");
    expect(ambienteCaf(5)).toBeNull();
  });

  test("rechaza archivos que no son CAF o con llave que no corresponde", () => {
    expect(() => parseCaf("<otro/>")).toThrow(expect.objectContaining({ codigo: "CAF_INVALIDO" }));
    expect(() => parseCaf("no es xml")).toThrow(expect.objectContaining({ codigo: "XML_INVALIDO" }));
    const otro = crearCafPrueba({ tipoDte: 33 });
    const mezclado = generado.xml.replace(/<RSASK>[\s\S]*<\/RSASK>/, otro.xml.match(/<RSASK>[\s\S]*<\/RSASK>/)[0]);
    expect(() => parseCaf(mezclado)).toThrow(/no corresponde/);
    const sinRango = generado.xml.replace("<D>10</D>", "<D>30</D>");
    expect(() => parseCaf(sinRango)).toThrow(/Rango de folios/);
  });
});
