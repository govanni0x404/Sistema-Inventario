// Ítems editables de guías y notas (precios en pesos enteros con IVA incluido).
export type ItemEditable = {
  clave: string;
  productoId?: string;
  nombre: string;
  codigo: string;
  cantidad: string;
  precio: string;
  exento: boolean;
};

let contador = 0;
export const nuevaClave = () => `item-${Date.now()}-${++contador}`;

export const itemVacio = (): ItemEditable => ({ clave: nuevaClave(), nombre: "", codigo: "", cantidad: "1", precio: "", exento: false });

/** Valida los ítems y devuelve el mensaje del primer problema, o null. */
export function errorItems(items: ItemEditable[], { precioObligatorio = false } = {}): string | null {
  if (!items.length) return "Agrega al menos un ítem.";
  if (items.length > 60) return "Máximo 60 ítems por documento.";
  for (const [i, it] of items.entries()) {
    const n = i + 1;
    if (!it.productoId && !it.nombre.trim()) return `Ítem ${n}: indica el nombre.`;
    const cantidad = Number(it.cantidad);
    if (!(cantidad > 0)) return `Ítem ${n}: la cantidad debe ser mayor a 0.`;
    if (it.precio !== "" && (!Number.isInteger(Number(it.precio)) || Number(it.precio) < 0)) return `Ítem ${n}: el precio debe ser en pesos enteros, sin decimales.`;
    if (precioObligatorio && !(Number(it.precio) > 0)) return `Ítem ${n}: indica el precio.`;
  }
  return null;
}

export const totalItems = (items: ItemEditable[]) =>
  items.reduce((s, it) => s + Math.round((Number(it.cantidad) || 0) * (Number(it.precio) || 0)), 0);

/** Convierte los ítems al formato del backend (pesos enteros con IVA incluido). */
export const itemsParaApi = (items: ItemEditable[]) => items.map((it) => ({
  ...(it.productoId ? { productoId: it.productoId } : { nombre: it.nombre.trim() }),
  ...(it.productoId && it.nombre.trim() ? { nombre: it.nombre.trim() } : {}),
  ...(it.codigo.trim() ? { codigo: it.codigo.trim() } : {}),
  cantidad: Number(it.cantidad),
  ...(it.precio !== "" ? { precio: Number(it.precio) } : {}),
  ...(it.exento ? { exento: true } : {}),
}));
