const { cifrar, descifrar, cifrarTexto, descifrarTexto, verificarClaveCifrado } = require("../src/lib/cifrado");
const { iniciarWorkerDte } = require("../src/services/dte.service");

describe("Cifrado de secretos (AES-256-GCM)", () => {
  const original = { ...process.env };
  afterEach(() => {
    process.env.NODE_ENV = original.NODE_ENV;
    if (original.DTE_CLAVE_CIFRADO === undefined) delete process.env.DTE_CLAVE_CIFRADO;
    else process.env.DTE_CLAVE_CIFRADO = original.DTE_CLAVE_CIFRADO;
  });

  test("cifra y descifra; cada cifrado usa un IV distinto y detecta manipulación", () => {
    process.env.DTE_CLAVE_CIFRADO = "a".repeat(64);
    const datos = Buffer.from("contenido del pfx");
    const a = cifrar(datos);
    const b = cifrar(datos);
    expect(a.equals(b)).toBe(false);
    expect(descifrar(a).equals(datos)).toBe(true);
    expect(descifrarTexto(cifrarTexto("clave ñandú"))).toBe("clave ñandú");
    const alterado = Buffer.from(a);
    alterado[alterado.length - 1] ^= 1;
    expect(() => descifrar(alterado)).toThrow(/descifrar/);
    process.env.DTE_CLAVE_CIFRADO = "b".repeat(64);
    expect(() => descifrar(a)).toThrow(/DTE_CLAVE_CIFRADO/);
  });

  test("acepta clave en base64 y rechaza claves de largo incorrecto", () => {
    process.env.DTE_CLAVE_CIFRADO = Buffer.alloc(32, 7).toString("base64");
    expect(() => verificarClaveCifrado()).not.toThrow();
    process.env.DTE_CLAVE_CIFRADO = "corta";
    expect(() => verificarClaveCifrado()).toThrow(/32 bytes/);
  });

  test("en producción la clave es obligatoria; en desarrollo se deriva de JWT_SECRET", () => {
    delete process.env.DTE_CLAVE_CIFRADO;
    process.env.NODE_ENV = "production";
    expect(() => verificarClaveCifrado()).toThrow(/obligatoria en producción/);
    expect(() => cifrar(Buffer.from("x"))).toThrow(/obligatoria/);
    process.env.NODE_ENV = "test";
    expect(descifrarTexto(cifrarTexto("ok"))).toBe("ok");
  });

  test("el worker de envío no arranca en pruebas", () => {
    expect(iniciarWorkerDte()).toBeNull();
  });
});
