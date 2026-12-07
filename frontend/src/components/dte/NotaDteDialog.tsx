import { useId, useState } from "react";
import type { FormEvent } from "react";
import { toast } from "sonner";
import { dteApi } from "@/api/dte";
import { ApiError } from "@/api/client";
import type { DocumentoDetalle } from "@/types/dte";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { errorItems, itemsParaApi, totalItems, type ItemEditable } from "@/lib/itemsDte";
import { imprimirDte } from "@/lib/printDte";
import ItemsDteEditor from "./ItemsDteEditor";
import DocumentoDteResumen from "./DocumentoDteResumen";

type Codigo = 1 | 2 | 3;

const OPCIONES: { tipoDte: 61 | 56; codRef: Codigo; titulo: string; explicacion: string }[] = [
  { tipoDte: 61, codRef: 1, titulo: "Anular la factura", explicacion: "Nota de crédito por el total. Deja sin efecto la factura completa (p. ej. venta anulada o emitida por error)." },
  { tipoDte: 61, codRef: 3, titulo: "Rebajar montos", explicacion: "Nota de crédito por una parte: devolución parcial, descuento posterior o precio cobrado de más." },
  { tipoDte: 61, codRef: 2, titulo: "Corregir texto", explicacion: "Nota de crédito sin montos: corrige datos escritos (p. ej. giro o dirección del cliente mal escritos)." },
  { tipoDte: 56, codRef: 3, titulo: "Aumentar montos", explicacion: "Nota de débito: cobra una diferencia (precio cobrado de menos, intereses o cargos adicionales)." },
  { tipoDte: 56, codRef: 2, titulo: "Corregir texto (débito)", explicacion: "Nota de débito sin montos, para corregir texto de la factura." },
];

/** Emite una nota de crédito (61) o débito (56) manual sobre una factura (POST /api/dte/notas). */
export default function NotaDteDialog({ factura, cerrar, emitida }: {
  factura: DocumentoDetalle;
  cerrar: () => void;
  emitida: (nota: DocumentoDetalle) => void;
}) {
  const id = useId();
  const [opcion, setOpcion] = useState(0);
  const [razon, setRazon] = useState("");
  const [items, setItems] = useState<ItemEditable[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [errores, setErrores] = useState<Record<string, string[]>>();
  const elegida = OPCIONES[opcion];
  const conMontos = elegida.codRef === 3;
  const problemaItems = conMontos ? errorItems(items, { precioObligatorio: true }) : null;

  async function emitir(e: FormEvent) {
    e.preventDefault();
    if (!razon.trim()) {
      toast.error("Indica la razón de la nota");
      return;
    }
    if (problemaItems) {
      toast.error(problemaItems);
      return;
    }
    setGuardando(true);
    setErrores(undefined);
    try {
      const nota = await dteApi.crearNota({
        tipoDte: elegida.tipoDte,
        documentoId: factura.id,
        codRef: elegida.codRef,
        razon: razon.trim(),
        ...(conMontos ? { items: itemsParaApi(items).map(({ codigo: _codigo, ...resto }) => resto) } : {}),
      });
      toast.success(`${nota.nombreTipo} N° ${nota.folio} emitida${nota.esPrueba ? " (prueba)" : ""}`, {
        action: { label: "Imprimir", onClick: () => { void imprimirDte(nota.id, nota.tipoDte); } },
      });
      emitida(nota);
    } catch (error) {
      if (error instanceof ApiError) setErrores((error.detalles as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors);
      toast.error(error instanceof ApiError ? error.message : "No se pudo emitir la nota");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !guardando) cerrar(); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Nota de crédito o débito</DialogTitle>
          <DialogDescription>Corrige la factura con un documento electrónico que la referencia. La factura original no se modifica.</DialogDescription>
        </DialogHeader>
        <DocumentoDteResumen documento={factura} titulo={`Factura a corregir · ${factura.receptor.razonSocial}`} imprimir={false} />
        <form onSubmit={emitir} className="space-y-4">
          <fieldset disabled={guardando} className="space-y-2">
            <legend className="mb-1 text-sm font-semibold">¿Qué necesitas hacer?</legend>
            <div role="radiogroup" aria-label="Tipo de corrección" className="grid gap-2 sm:grid-cols-2">
              {OPCIONES.map((o, i) => (
                <label key={`${o.tipoDte}-${o.codRef}`} className={cn(
                  "flex cursor-pointer gap-3 rounded-xl border bg-card p-3 text-sm transition-colors hover:border-primary/40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                  opcion === i && "border-primary bg-primary/5 ring-1 ring-primary/30",
                )}>
                  <input type="radio" name={`${id}-opcion`} className="mt-1 accent-[var(--primary)]" checked={opcion === i} onChange={() => setOpcion(i)} />
                  <span>
                    <span className="block font-semibold">{o.titulo}</span>
                    <span className="block text-xs text-muted-foreground">
                      {o.tipoDte === 61 ? "Nota de crédito" : "Nota de débito"} · código {o.codRef}. {o.explicacion}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-razon`}>Razón {elegida.codRef === 2 ? "(texto corregido, aparece como detalle)" : ""}</Label>
            <Input id={`${id}-razon`} value={razon} maxLength={90} required disabled={guardando} onChange={(e) => setRazon(e.target.value)}
              placeholder={elegida.codRef === 1 ? "Ej. Anula factura por venta cancelada" : elegida.codRef === 2 ? "Ej. Donde dice giro Comercio debe decir Construcción" : "Ej. Devolución de 2 unidades"}
              aria-invalid={!!errores?.razon} aria-describedby={`${id}-razon-ayuda`} />
            <p id={`${id}-razon-ayuda`} className={cn("text-xs", errores?.razon ? "text-destructive" : "text-muted-foreground")}>
              {errores?.razon?.[0] ?? `Máximo 90 caracteres (${razon.length}/90).`}
            </p>
          </div>

          {elegida.codRef === 1 && (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm">Se copiarán todas las líneas de la factura: la nota será por <strong className="money">{money(factura.montoTotal)}</strong>.</p>
          )}
          {elegida.codRef === 2 && (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm">La nota va con montos en $0 y la razón como única línea de detalle.</p>
          )}
          {conMontos && (
            <fieldset disabled={guardando} className="space-y-2">
              <legend className="text-sm font-semibold">Ítems y montos a {elegida.tipoDte === 61 ? "rebajar" : "cobrar"}</legend>
              <ItemsDteEditor items={items} cambiar={setItems} sinCodigo ayudaPrecio="Precios en pesos enteros con IVA incluido, igual que en Caja." />
              {errores?.items?.[0] && <p className="text-xs text-destructive">{errores.items[0]}</p>}
              <p className="text-right text-sm">Total de la nota: <strong className="money font-mono">{money(totalItems(items))}</strong></p>
            </fieldset>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={cerrar} disabled={guardando}>Cancelar</Button>
            <Button type="submit" disabled={guardando || !razon.trim() || !!problemaItems}>
              {guardando ? "Emitiendo…" : `Emitir ${elegida.tipoDte === 61 ? "nota de crédito" : "nota de débito"}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
