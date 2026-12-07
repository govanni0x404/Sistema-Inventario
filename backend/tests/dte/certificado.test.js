const crypto = require("node:crypto");
const forge = require("node-forge");
const { cargarCertificado, certificadoVigente } = require("../../src/lib/dte/certificado");
const { crearCertificadoPrueba } = require("../../src/lib/dte/testing/generador");

describe("Certificado digital PKCS#12", () => {
  const desde = new Date("2026-01-01T00:00:00Z");
  const generado = crearCertificadoPrueba({
    rut: "9.876.543-3",
    nombre: "María José Ñúñez",
    email: "maria@example.cl",
    password: "s3creta",
    desde,
    diasValidez: 365,
  });

  test("extrae llave, certificado, RUT (subjectAltName OID 1.3.6.1.4.1.8321.1) y vigencia", () => {
    const cert = cargarCertificado(generado.pfx, "s3creta");
    expect(cert.rut).toBe("9876543-3");
    expect(cert.nombre).toBe("María José Ñúñez");
    expect(cert.email).toBe("maria@example.cl");
    expect(cert.emisor).toMatch(/CA de Prueba/);
    expect(cert.validoDesde.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(cert.validoHasta.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(cert.certPem).toMatch(/BEGIN CERTIFICATE/);
    expect(cert.keyPem).toMatch(/PRIVATE KEY/);
    // La llave privada corresponde al certificado.
    const firma = crypto.sign("sha256", Buffer.from("x"), cert.keyPem);
    expect(crypto.verify("sha256", Buffer.from("x"), cert.certPem, firma)).toBe(true);
  });

  test("vigencia del certificado", () => {
    const cert = cargarCertificado(generado.pfx, "s3creta");
    expect(certificadoVigente(cert, new Date("2026-06-01"))).toBe(true);
    expect(certificadoVigente(cert, new Date("2025-12-31"))).toBe(false);
    expect(certificadoVigente(cert, new Date("2027-01-02"))).toBe(false);
  });

  test("contraseña incorrecta", () => {
    expect(() => cargarCertificado(generado.pfx, "otra")).toThrow(expect.objectContaining({ codigo: "CERTIFICADO_PASSWORD" }));
  });

  test("archivo vacío o que no es PKCS#12", () => {
    expect(() => cargarCertificado(Buffer.alloc(0), "x")).toThrow(expect.objectContaining({ codigo: "CERTIFICADO_INVALIDO" }));
    expect(() => cargarCertificado(Buffer.from("no soy un pfx"), "x")).toThrow(/certificado/i);
  });

  test("obtiene el RUT desde serialNumber del sujeto cuando no hay subjectAltName", () => {
    const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 });
    const llave = forge.pki.privateKeyFromPem(privateKey.export({ type: "pkcs1", format: "pem" }));
    const cert = forge.pki.createCertificate();
    cert.publicKey = forge.pki.setRsaPublicKey(llave.n, llave.e);
    cert.serialNumber = "0a";
    cert.validity.notBefore = new Date("2026-01-01T00:00:00Z");
    cert.validity.notAfter = new Date("2027-01-01T00:00:00Z");
    const sujeto = [{ shortName: "CN", value: "Pedro Soto" }, { name: "serialNumber", value: "12.345.678-5" }];
    cert.setSubject(sujeto);
    cert.setIssuer(sujeto);
    cert.sign(llave, forge.md.sha256.create());
    const p12 = forge.pkcs12.toPkcs12Asn1(llave, [cert], "x", { algorithm: "3des" });
    const pfx = Buffer.from(forge.asn1.toDer(p12).getBytes(), "binary");
    const cargado = cargarCertificado(pfx, "x");
    expect(cargado.rut).toBe("12345678-5");
    expect(cargado.nombre).toBe("Pedro Soto");
  });
});
