const { calcularTotales, netoDesdeBruto, ivaDesdeNeto } = require("../../src/lib/dte/totales");

describe("Totales DTE", () => {
  test("factura 33 con precios netos (caso del ejemplo oficial F60T33)", () => {
    const r = calcularTotales({
      tipo: 33,
      items: [
        { nombre: "Parlantes Multimedia 180W.", cantidad: 20, precio: 4500 },
        { nombre: "Mouse Inalambrico PS/2", cantidad: 1, precio: 5000 },
        { nombre: "Caja de Diskettes 10 Unidades", cantidad: 5, precio: 1000 },
      ],
    });
    expect(r.lineas.map((l) => l.montoItem)).toEqual([90000, 5000, 5000]);
    expect(r.totales).toEqual({ mntNeto: 100000, mntExe: null, tasaIva: "19", iva: 19000, mntTotal: 119000 });
    expect(r.montosBrutos).toBe(false);
  });

  test("factura con descuento por línea, ítem exento y descuento global %", () => {
    const r = calcularTotales({
      tipo: 33,
      items: [
        { nombre: "Martillo", cantidad: 3, precio: 1990, descuentoPct: 10 },
        { nombre: "Libro técnico", cantidad: 1, precio: 2500, exento: true },
      ],
      descuentosGlobales: [{ tipo: "%", valor: 10, glosa: "Cliente frecuente" }],
    });
    expect(r.lineas[0]).toMatchObject({ descuentoPct: "10", descuentoMonto: 597, montoItem: 5373, indExe: null });
    expect(r.lineas[1]).toMatchObject({ exento: true, indExe: 1, montoItem: 2500 });
    expect(r.descuentosGlobales[0]).toMatchObject({ movimiento: "D", tipoValor: "%", valor: "10", monto: 537, indExe: null });
    expect(r.totales).toEqual({ mntNeto: 4836, mntExe: 2500, tasaIva: "19", iva: 919, mntTotal: 8255 });
  });

  test("cantidades y precios con decimales se redondean sin errores de punto flotante", () => {
    const r = calcularTotales({
      tipo: 33,
      items: [
        { nombre: "Cable", cantidad: 1.5, precio: 999.99 },
        { nombre: "Tornillo", cantidad: "0.333", precio: "3" },
        { nombre: "Clavo", cantidad: 1, precio: "4500.123456" },
      ],
    });
    expect(r.lineas.map((l) => l.montoItem)).toEqual([1500, 1, 4500]);
    expect(r.lineas[0]).toMatchObject({ cantidad: "1.5", precio: "999.99" });
    expect(r.lineas[2].precio).toBe("4500.123456");
  });

  test("descuento en monto fijo y recargo por línea", () => {
    const r = calcularTotales({
      tipo: 33,
      items: [{ nombre: "Servicio", cantidad: 1, precio: 10000, descuentoMonto: 1500, recargoMonto: 200 }],
    });
    expect(r.lineas[0].montoItem).toBe(8700);
    expect(r.totales.mntTotal).toBe(8700 + 1653);
  });

  test("recargo global en porcentaje", () => {
    const r = calcularTotales({
      tipo: 33,
      items: [{ nombre: "A", precio: 10000 }],
      descuentosGlobales: [{ movimiento: "R", tipo: "%", valor: 5, glosa: "Flete" }],
    });
    expect(r.totales).toEqual({ mntNeto: 10500, mntExe: null, tasaIva: "19", iva: 1995, mntTotal: 12495 });
  });

  test("descuento global aplicado a exentos (IndExeDR=1)", () => {
    const r = calcularTotales({
      tipo: 33,
      items: [{ nombre: "A", precio: 1000 }, { nombre: "B", precio: 2000, exento: true }],
      descuentosGlobales: [{ tipo: "$", valor: 500, exento: true }],
    });
    expect(r.descuentosGlobales[0]).toMatchObject({ indExe: 1, monto: 500 });
    expect(r.totales).toEqual({ mntNeto: 1000, mntExe: 1500, tasaIva: "19", iva: 190, mntTotal: 2690 });
  });

  test("factura con montos brutos (MntBruto=1): el total respeta lo cobrado", () => {
    const r = calcularTotales({ tipo: 33, montosBrutos: true, items: [{ nombre: "A", precio: 1190 }, { nombre: "B", cantidad: 2, precio: 995 }] });
    expect(r.montosBrutos).toBe(true);
    expect(r.totales.mntTotal).toBe(1190 + 1990);
    expect(r.totales.mntNeto).toBe(Math.round(3180 / 1.19));
    expect(r.totales.iva).toBe(3180 - r.totales.mntNeto);
  });

  test("boleta 39 con precios brutos (IVA incluido)", () => {
    const r = calcularTotales({
      tipo: 39,
      items: [{ nombre: "Bebida", cantidad: 3, precio: 1000 }, { nombre: "Pan", cantidad: 0.75, precio: 2490 }],
    });
    expect(r.montosBrutos).toBe(true);
    expect(r.lineas.map((l) => l.montoItem)).toEqual([3000, 1868]);
    expect(r.totales).toEqual({ mntNeto: 4091, mntExe: null, tasaIva: "19", iva: 777, mntTotal: 4868 });
  });

  test("boleta 39 con ítem exento y descuento global en pesos (bruto)", () => {
    const r = calcularTotales({
      tipo: 39,
      items: [{ nombre: "Producto", precio: 1190 }, { nombre: "Exento", precio: 500, exento: true }],
    });
    expect(r.totales).toEqual({ mntNeto: 1000, mntExe: 500, tasaIva: "19", iva: 190, mntTotal: 1690 });
    const d = calcularTotales({ tipo: 39, items: [{ nombre: "A", precio: 1000 }], descuentosGlobales: [{ tipo: "$", valor: 100 }] });
    expect(d.totales).toEqual({ mntNeto: 756, mntExe: null, tasaIva: "19", iva: 144, mntTotal: 900 });
  });

  test("boleta exenta 41: todo exento, sin IVA ni IndExe", () => {
    const r = calcularTotales({ tipo: 41, items: [{ nombre: "Clase particular", cantidad: 2, precio: 1500 }] });
    expect(r.lineas[0]).toMatchObject({ exento: true, indExe: null, montoItem: 3000 });
    expect(r.totales).toEqual({ mntNeto: null, mntExe: 3000, tasaIva: null, iva: null, mntTotal: 3000 });
  });

  test("nota de crédito que corrige texto (CodRef 2) admite montos en cero", () => {
    const r = calcularTotales({ tipo: 61, codRef: 2, items: [{ nombre: "Corrige giro del receptor" }] });
    expect(r.lineas[0]).toMatchObject({ precio: null, montoItem: 0 });
    expect(r.totales).toEqual({ mntNeto: null, mntExe: null, tasaIva: null, iva: null, mntTotal: 0 });
    expect(() => calcularTotales({ tipo: 61, codRef: 3, items: [{ nombre: "Sin precio" }] })).toThrow(/monto cero/);
    expect(() => calcularTotales({ tipo: 33, items: [{ nombre: "Sin precio" }] })).toThrow(/monto cero/);
  });

  test("guía de despacho admite ítems sin precio (traslados que no son venta)", () => {
    const r = calcularTotales({ tipo: 52, items: [{ nombre: "Pallet de cemento", cantidad: 10 }] });
    expect(r.lineas[0]).toMatchObject({ cantidad: "10", precio: null, montoItem: 0 });
    expect(r.totales.mntTotal).toBe(0);
  });

  test("nota de débito 56 con precios netos", () => {
    const r = calcularTotales({ tipo: 56, codRef: 3, items: [{ nombre: "Intereses por mora", precio: 2000 }] });
    expect(r.totales).toEqual({ mntNeto: 2000, mntExe: null, tasaIva: "19", iva: 380, mntTotal: 2380 });
  });

  test("validaciones", () => {
    expect(() => calcularTotales({ tipo: 34, items: [{ nombre: "A", precio: 1 }] })).toThrow(/no soportado/);
    expect(() => calcularTotales({ tipo: 33, items: [] })).toThrow(/al menos un ítem/);
    expect(() => calcularTotales({ tipo: 33, items: [{ nombre: "", precio: 1 }] })).toThrow(/no tiene nombre/);
    expect(() => calcularTotales({ tipo: 33, items: [{ nombre: "A", precio: -5 }] })).toThrow(/número positivo/);
    expect(() => calcularTotales({ tipo: 33, items: [{ nombre: "A", cantidad: 0, precio: 5 }] })).toThrow(/mayor a cero/);
    expect(() => calcularTotales({ tipo: 33, items: [{ nombre: "A", precio: 100, descuentoMonto: 101 }] })).toThrow(/supera su valor/);
    expect(() => calcularTotales({ tipo: 33, items: [{ nombre: "A", precio: 100, descuentoPct: 101 }] })).toThrow(/100%/);
    expect(() => calcularTotales({ tipo: 33, items: [{ nombre: "A", precio: 100 }], descuentosGlobales: [{ tipo: "$", valor: 200 }] })).toThrow(/superan el total/);
    expect(() => calcularTotales({ tipo: 33, items: [{ nombre: "A", precio: 100 }], descuentosGlobales: [{ tipo: "x", valor: 2 }] })).toThrow(/Tipo de descuento/);
    const muchos = Array.from({ length: 61 }, (_, i) => ({ nombre: `I${i}`, precio: 1 }));
    expect(() => calcularTotales({ tipo: 33, items: muchos })).toThrow(/máximo 60/);
    expect(() => calcularTotales({ tipo: 39, items: muchos })).not.toThrow();
  });

  test("separación de IVA", () => {
    expect(netoDesdeBruto(119)).toEqual({ neto: 100, iva: 19 });
    expect(netoDesdeBruto(100)).toEqual({ neto: 84, iva: 16 });
    expect(netoDesdeBruto(1)).toEqual({ neto: 1, iva: 0 });
    expect(ivaDesdeNeto(4836)).toBe(919);
    expect(ivaDesdeNeto(50)).toBe(10); // 9,5 se redondea hacia arriba
  });
});
