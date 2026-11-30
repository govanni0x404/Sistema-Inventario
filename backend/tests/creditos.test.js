const { randomUUID } = require("node:crypto");
const request = require("supertest");
const app = require("../src/app");
const { prisma, resetDb, crearUsuario, crearTipoTurno, crearProducto, crearBodegaPrincipal } = require("./helpers");

test("el fiado exige cliente, cobra las ventas seleccionadas una vez y contabiliza devoluciones y arqueo", async () => {
  await resetDb();
  await crearBodegaPrincipal();
  const { token } = await crearUsuario();
  const auth = { Authorization: `Bearer ${token}` };
  const tipo = await crearTipoTurno();
  const { body: turno } = await request(app).post("/api/turnos").set(auth).send({ tipoTurnoId: tipo.id, montoInicial: 100 }).expect(201);
  const { body: cliente } = await request(app).post("/api/clientes").set(auth).send({ nombre: "Camila", limiteCredito: 5000 }).expect(201);
  const otro = await prisma.cliente.create({ data: { nombre: "Pedro", limiteCredito: 2000 } });
  expect(cliente.limiteCredito).toBe(5000);
  const producto = await crearProducto({ stock: 20, precioVenta: 1000 });
  const ticket = { esFiado: true, turnoCajaId: turno.id, items: [{ productoId: producto.id, cantidad: 2 }] };
  await request(app).post("/api/ventas").set(auth).send(ticket).expect(400);
  await request(app).post("/api/ventas").set(auth)
    .send({ ...ticket, clienteId: cliente.id, pagos: [{ metodoPago: "efectivo", monto: 2000 }] }).expect(400);
  const vender = (clienteId) => request(app).post("/api/ventas").set(auth).send({ ...ticket, clienteId }).expect(201);
  const { body: venta } = await vender(cliente.id);
  const { body: segunda } = await vender(cliente.id);
  await request(app).post("/api/ventas").set(auth).send({ ...ticket, clienteId: cliente.id }).expect(409);
  const { body: ajena } = await vender(otro.id);
  expect(venta).toMatchObject({ esFiado: true, total: 2000, pagos: [] });

  const devolver = () => request(app).post(`/api/ventas/${venta.id}/devolucion`).set(auth)
    .send({ turnoCajaId: turno.id, items: [{ ventaItemId: venta.items[0].id, cantidad: 1 }] }).expect(201);
  const { body: ajuste } = await devolver();
  expect(ajuste).toMatchObject({ total: 1000, metodoReembolso: null });
  const { body: tercera } = await vender(cliente.id);
  const url = `/api/creditos/${cliente.id}`;
  const { body: resumen } = await request(app).get(`${url}/resumen`).set(auth).expect(200);
  expect(resumen).toEqual({ limite: 5000, pendiente: 5000, disponible: 0 });
  const { body: pendientes } = await request(app).get(url).set(auth).expect(200);
  expect(pendientes.map(({ id, saldo }) => [id, saldo])).toEqual(expect.arrayContaining([
    [venta.id, 1000], [segunda.id, 2000], [tercera.id, 2000],
  ]));
  expect(pendientes).toHaveLength(3);

  const cobrar = (items, id = randomUUID(), metodoPago = "efectivo") => request(app).post(url).set(auth)
    .send({ turnoCajaId: turno.id, id, metodoPago, items });
  await cobrar([{ ventaId: ajena.id, saldo: 2000 }]).expect(409);
  await cobrar([{ ventaId: venta.id, saldo: 2000 }]).expect(409);
  const seleccion = [{ ventaId: venta.id, saldo: 1000 }];
  const clave = randomUUID();
  const resultado = await Promise.all([cobrar(seleccion, clave), cobrar(seleccion, clave)]);
  expect(resultado.map((r) => r.status)).toEqual([201, 201]);
  expect(resultado[0].body).toEqual({ id: clave, total: 1000 });
  expect(resultado[0].body).toEqual(resultado[1].body);
  await cobrar(seleccion).expect(409);
  const { body: reembolso } = await devolver();
  expect(reembolso).toMatchObject({ total: 1000, metodoReembolso: "efectivo" });

  const restantes = [{ ventaId: segunda.id, saldo: 2000 }, { ventaId: tercera.id, saldo: 2000 }];
  const { body: pago } = await cobrar(restantes, randomUUID(), "transferencia").expect(201);
  expect(pago.total).toBe(4000);
  const { body: historial } = await request(app).get(url).set(auth).expect(200);
  expect(historial.every((registro) => registro.saldo === 0 && registro.pago)).toBe(true);
  const { body: liberado } = await request(app).get(`${url}/resumen`).set(auth).expect(200);
  expect(liberado.disponible).toBe(5000);
  const { body: detalle } = await request(app).get(`/api/consultas/detalle-pagos?dias=7&folio=${venta.id}`).set(auth).expect(200);
  expect(detalle.filas.map(({ operacion, monto }) => [operacion, monto])).toEqual(expect.arrayContaining([["cobro", 1000], ["reembolso", -1000]]));
  expect(detalle.filas).toHaveLength(2);
  const { body: cierre } = await request(app).post(`/api/turnos/${turno.id}/cerrar`).set(auth).send({ montoContado: 100 }).expect(200);
  expect(cierre).toMatchObject({ montoEsperado: 100, diferencia: 0, movimientosCaja: { ingresos: 1000 } });
});

afterAll(() => prisma.$disconnect());
