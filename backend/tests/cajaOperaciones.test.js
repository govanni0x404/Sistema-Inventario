const { randomUUID } = require("node:crypto");
const request = require("supertest");
const app = require("../src/app");
const { prisma, resetDb, crearUsuario, crearTipoTurno, crearProducto, crearBodegaPrincipal, stockDeProducto } = require("./helpers");

afterAll(() => prisma.$disconnect());

test("el panel filtra por caja y una anulación mixta devuelve stock y resta solo el efectivo del arqueo", async () => {
  await resetDb();
  await crearBodegaPrincipal();
  const { token } = await crearUsuario();
  const auth = { Authorization: `Bearer ${token}` };
  const tipo = await crearTipoTurno();
  const otro = await prisma.caja.create({ data: { nombre: "Otra caja" } });
  const abrir = (cajaId) => request(app).post("/api/turnos").set(auth).send({ tipoTurnoId: tipo.id, montoInicial: 100, cajaId }).expect(201);
  const { body: turno } = await abrir();
  const { body: segundoTurno } = await abrir(otro.id);
  const producto = await crearProducto({ stock: 5, precioVenta: 300 });
  const vender = (turnoCajaId) => request(app).post("/api/ventas").set(auth).send({ turnoCajaId,
    items: [{ productoId: producto.id, cantidad: 1 }],
    pagos: [{ metodoPago: "efectivo", monto: 100 }, { metodoPago: "debito", monto: 200 }],
  }).expect(201);
  const { body: venta } = await vender(turno.id);
  const { body: segunda } = await vender(segundoTurno.id);
  const { body: listado } = await request(app).get(`/api/ventas/caja/${turno.cajaId}`).set(auth).expect(200);
  expect(listado.filas.map((fila) => fila.id)).toEqual([venta.id]);
  const disponible = () => request(app).get(`/api/movimientos-caja/saldo?turnoCajaId=${turno.id}`).set(auth).expect(200);
  expect((await disponible()).body.disponible).toBe(200);

  const anular = (id, claveIdempotencia = randomUUID()) => request(app).post(`/api/ventas/${id}/anular`).set(auth)
    .send({ turnoCajaId: turno.id, claveIdempotencia });
  await anular(segunda.id).expect(409);
  const clave = randomUUID();
  const { body: nota } = await anular(venta.id, clave).expect(201);
  expect(nota.total).toBe(300);
  expect(nota.reembolsos).toEqual(expect.arrayContaining([{ metodoPago: "efectivo", monto: 100 }, { metodoPago: "debito", monto: 200 }]));
  expect((await anular(venta.id, clave).expect(201)).body.id).toBe(nota.id);
  await anular(venta.id).expect(409);
  expect(await stockDeProducto(producto.id)).toBe(4);
  expect((await disponible()).body.disponible).toBe(100);

  const retirar = (monto) => request(app).post("/api/movimientos-caja").set(auth)
    .send({ turnoCajaId: turno.id, tipo: "retiro", monto, motivo: "Retiro de prueba" });
  await retirar(101).expect(409);
  const simultaneos = await Promise.all([retirar(60), retirar(60)]);
  expect(simultaneos.map((r) => r.status).sort()).toEqual([201, 409]);
  expect((await disponible()).body.disponible).toBe(40);
  const { body: cierre } = await request(app).post(`/api/turnos/${turno.id}/cerrar`).set(auth).send({ montoContado: 40 }).expect(200);
  expect(cierre).toMatchObject({ montoEsperado: 40, diferencia: 0, resumenVentas: { devolucionesPorMetodo: { efectivo: 100, debito: 200 } } });
});
