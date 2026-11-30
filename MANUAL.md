# Manual de uso de Kardexia

Guía rápida para el dueño del negocio y los cajeros.

---

## 1. Primer día: configurar el sistema

La primera vez, escribe tu correo y una clave de al menos ocho caracteres. Pulsa **Crear cuenta e ingresar** para crear la primera cuenta de administrador. Si quien instaló el sistema habilitó una clave de instalación, también deberás ingresarla.

En los siguientes accesos usa tu correo y tu clave. Si olvidas la clave, pulsa **¿Olvidaste tu clave?** para solicitar ayuda. Un administrador puede revisar la solicitud en **Auditoría**, verificar tu identidad y restablecer la clave desde **Usuarios**.

> Esta pantalla aparece **una sola vez**. Después, todos entran por la pantalla de inicio de sesión.

Luego, en este orden:

1. **Herramientas → Configuración**: revisa los datos del negocio, el mensaje del comprobante y las opciones de Caja.
2. **Herramientas → Usuarios**: crea una cuenta para cada cajero (rol **cajero**).
3. **Mantención → Productos**: agrega productos con **Nuevo producto** y haz clic en cualquier fila para editarla.

---

## 2. Vender (Caja)

1. Entra a **Caja**. Elige una caja y un tipo de turno, ingresa el **fondo inicial del turno** y pulsa **Abrir caja**. Escribe **0** si abres sin efectivo. Si en la pantalla de apertura eliges una caja que ya está abierta, verás el tipo y el fondo registrados. Puedes corregirlos y pulsar **Guardar y continuar**. El arqueo usa el fondo corregido.
2. Busca el producto por nombre o código. Usa **↑ / ↓** y **Enter** para elegir un resultado, o escanea el código.
3. Escribe la cantidad o ajústala con **+ / −**. Usa el lápiz al lado del total, debajo de la grilla, para aplicar un descuento global. El máximo inicial es **70 %** y se ajusta en **Herramientas → Configuración**. En Caja puedes seleccionar, crear o editar un cliente según tus permisos.
4. Elige una forma de pago, indica el monto y pulsa **Agregar al pago**. Usa **Pago exacto** para cubrir todo el saldo con el medio seleccionado. Para combinar pagos, elige un medio distinto para cada importe. Si necesitas corregir uno, quítalo y vuelve a ingresarlo. Para registrar una cortesía, selecciona ese medio e indica el motivo.
5. Si el efectivo cubre el saldo, escribe lo que recibiste en **Monto en efectivo** y pulsa directamente **Grabar venta**. Si hay vuelto, aparecerá en la confirmación.
6. Presiona **Grabar venta**. La confirmación muestra el folio interno, las formas de pago y el vuelto si corresponde. Pulsa **Imprimir comprobante** o **Nueva venta**.

> El comprobante del sistema es un documento de uso interno.

**Otras opciones en Caja**

- **Preventa (F6)**. Agrega los productos, selecciona un cliente y elige hasta cuándo se conserva el precio. Desde **Opciones → Recibir preventa**, elige una preventa vigente y pulsa **Recibir** para cargarla en Caja. El stock se descuenta al registrar la venta.
- **Crédito**. Define el **Crédito máximo (CLP)** en **Mantención → Clientes**. El valor inicial es $0. En Caja, selecciona al cliente y elige **Crédito**. La deuda pendiente reduce su cupo y los pagos o devoluciones lo liberan. Para cobrar después, abre **Opciones → Créditos**, elige el cliente, marca las ventas que pagará y registra el medio de pago.
- **Ingreso o retiro**. El diálogo muestra el efectivo disponible del turno. Solo puedes retirar hasta ese monto, que incluye el fondo inicial, las ventas y los ingresos en efectivo, menos los retiros y reembolsos en efectivo.
- **Reimprimir** y **Nota de crédito** abren las ventas de esa caja en un panel lateral. Usa **Anular e imprimir** para devolver las unidades restantes al stock y emitir la nota de crédito interna. Solo la parte reembolsada en efectivo sale del arqueo.
- **Nueva venta**. En **Opciones**, limpia el carrito, los pagos, los descuentos y el cliente de la venta actual y vuelve al buscador de productos.
- **Abrir gaveta**. Configura como predeterminada en Windows una impresora térmica compatible con ESC/POS y conecta la gaveta al puerto de la impresora. Con la API ejecutándose en ese mismo equipo, usa **Opciones → Abrir gaveta**.
- Usa **F2** para buscar productos, **F4** para abrir las ventas en espera y **F8** para enfocar el monto de pago.
- **Herramientas → Control de cajas**: un administrador puede crear cajas, cambiar sus nombres y editar su disponibilidad. Cada caja puede tener un turno abierto.
- **En espera**: guarda una venta a medias (ej. el cliente fue a buscar algo) y recupérala después.
- **Cortesía**: regala productos sin cobrar (pide un motivo). Descuenta stock pero no cuenta como venta.
- **Lista de precios**: si tienes precios especiales (mayorista, promoción), elige la lista antes de cobrar.
- **Retiro / Ingreso**: saca dinero de la caja (ej. pagar a un proveedor) o agrega sencillo. Siempre pide un motivo.

---

## 3. Cerrar la caja (fin del turno)

1. En **Caja**, presiona **Cerrar turno**.
2. El sistema muestra **cuánto efectivo debería haber**: fondo inicial + ventas en efectivo − devoluciones en efectivo + ingresos − retiros.
3. **Cuenta el dinero** de la caja y escríbelo en *Efectivo contado*.
4. El sistema te dice si hay **faltante** o **sobrante**. Presiona **Cerrar turno**.

Puedes ver todos los turnos cerrados en **Mantención → Turnos**.

---

## 4. Devoluciones

1. Ve a **Consultas → Historial de ventas** y abre la venta. El detalle contiene el botón para reimprimir su comprobante.
2. Presiona **Devolver** e indica cuántas unidades devuelve el cliente.
3. El sistema calcula **cuánto devolver** (lo que el cliente realmente pagó, con descuentos incluidos) y vuelve a sumar el stock.
4. Si la venta se pagó con dos formas de pago, elige **cómo devuelves el dinero**.
5. Imprime la **nota de crédito interna** de la devolución registrada. Puedes volver a abrir la venta para reimprimirla.

> Para devolver **efectivo** debe haber un turno abierto: ese dinero sale de la caja y se descuenta en el cierre.

---

## 5. Inventario

- **Inventario → Stock** muestra cuánto tienes de cada producto. Haz clic en su nombre para ver las existencias por bodega. Filtra por **stock bajo** para revisar qué comprar.
- En **Inventario → Entradas y salidas** puedes registrar movimientos manuales, como mermas o ingresos sin orden de compra.
- En **Inventario → Kárdex** puedes buscar por producto, bodega, período, tipo de movimiento u origen. Abre la orden desde una recepción o devolución si tu rol tiene acceso a Compras. **Exportar CSV** descarga todos los movimientos del filtro.
- En **Inventario → Mermas**, busca el producto y pulsa **Merma**. Elige la bodega, las unidades y la causa. El historial muestra la pérdida valorizada al costo que tenía el producto al registrar la salida.
- **Inventario → Bodegas**: si tienes más de una bodega, mueve stock entre ellas con **Transferir**. La Caja muestra las unidades disponibles para vender en la **Bodega Principal**.
- **Inventario → Toma y ajuste de stock**: elige la bodega, selecciona **Toma de inventario** y anota el conteo físico por producto. Revisa la diferencia, escribe un motivo y guarda. Para corregir un solo producto, selecciona **Ajuste de stock**. El historial conserva quién hizo el cambio, el motivo y las cantidades anteriores y nuevas. Si las existencias cambiaron durante el conteo, actualiza el stock y revisa las cantidades antes de volver a guardar.
- **Lista de precios**. Al entrar verás **Lista Publico**, que contiene los precios de los productos del catálogo. Haz clic en una fila para editarlos. Usa **Nueva lista de precios** si necesitas otros precios de venta, o **Copiar precios** para transferir todos o algunos productos. El selector de arriba abre cada lista en la misma grilla.

### Comprar y recibir mercadería

1. Entra a **Inventario → Compras** y pulsa **Nueva orden**. Elige proveedor y bodega, agrega los productos con sus cantidades y costos, y guarda el borrador.
2. Abre la orden y pulsa **Emitir orden**. Puedes imprimirla o elegir **Guardar como PDF** desde el diálogo de impresión.
3. Cuando llegue mercadería, pulsa **Registrar recepción**. Escribe el número de guía o factura e indica las cantidades que llegaron. El sistema suma esas unidades en la bodega elegida. Si queda un saldo, registra otra recepción cuando llegue o usa **Cerrar saldo pendiente** e indica el motivo.
4. Para devolver mercadería, abre la recepción que la registró y pulsa **Devolver al proveedor**. Indica las cantidades y el documento de respaldo. El sistema descuenta las unidades de esa bodega y conserva las dos operaciones en el kárdex.

### Reponer y valorizar existencias

1. Ve a **Inventario → Reposición y valorización**. Filtra por bodega, categoría, proveedor habitual o situación.
2. Pulsa el lápiz de la columna **Mínimo** para ajustarlo en esa bodega. Un campo vacío recupera el mínimo del producto en la bodega principal y cero en las demás.
3. El filtro **Por reponer** muestra dónde las existencias más las unidades pendientes de órdenes emitidas quedan por debajo del mínimo. Pulsa **Crear orden** para empezar un borrador con la cantidad sugerida.
4. La valorización multiplica las existencias por el costo de compra vigente en el catálogo. Usa **Exportar CSV** para descargar el resultado filtrado.

Un administrador puede habilitar **Compras** y **Reposición y valorización** por separado en **Herramientas → Permisos**.

---

## 6. Reportes

- **Dashboard**: ventas de hoy, ticket promedio, productos más vendidos y stock bajo.
- **Consultas → Reportes**: productos más vendidos, ventas por forma de pago, ventas por cajero y **margen por producto**. Todos se pueden **descargar en CSV** (se abre con Excel).
- **Detalle de venta**: busca el folio de un comprobante para revisar la venta, sus pagos y sus devoluciones.
- **Detalle de pagos**: filtra por período, folio o medio de pago. Los cobros aparecen como montos positivos y los reembolsos como montos negativos, en la fecha de cada operación.
- **Detalle de productos**: busca por nombre o código de barras para revisar cantidades vendidas y devueltas por comprobante. Los detalles de pagos y productos se pueden descargar en CSV. Si el filtro supera las 1.000 filas, reduce el período para obtener una exportación completa.
- **Margen por producto**: toma el importe cobrado con descuentos y antes de devoluciones. Usa el costo registrado al vender. Para los tickets antiguos sin ese dato, el sistema indica cuándo usa el costo actual como estimación.

---

## 7. Usuarios y seguridad

- Cada persona debe tener **su propia cuenta**. Así sabes quién vendió qué.
- **Cambiar tu contraseña**: haz clic en tu nombre (abajo a la izquierda) → **Cambiar contraseña**.
- **Si un cajero se va**: en **Administración → Usuarios**, desactiva su cuenta. Pierde el acceso **de inmediato**.
- **Permisos**: en **Administración → Permisos** decides qué secciones ve cada rol.
- Si alguien se equivoca de contraseña **5 veces**, la cuenta se bloquea 15 minutos.
- **Auditoría** registra inicios de sesión, cambios de permisos y de contraseñas.

---

## Preguntas frecuentes

**El cierre de caja me da faltante, ¿qué reviso?**
Revisa en el detalle del turno los retiros, ingresos y devoluciones en efectivo. Un retiro no registrado es la causa más común.

**Escaneo un producto y dice "Producto no encontrado".**
Ese código de barras no está cargado. Edita el producto en **Productos** y agrega el código.

**No me aparece una sección del menú.**
Tu rol no tiene permiso. Pídele al administrador que lo active en **Permisos**.
