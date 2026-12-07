import { useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { toast } from "sonner";
import { FileText } from "lucide-react";
import { clientesApi } from "@/api/clientes";
import { ApiError } from "@/api/client";
import type { CampoFactura, Cliente, ClienteInput } from "@/types/cliente";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { formatearRut, rutValido } from "@/lib/rut";
import { cn } from "@/lib/utils";

type Campo = "nombre" | "telefono" | "email" | "direccion" | "limiteCredito" | "rut" | "razonSocial" | "giro" | "comuna" | "ciudad";

type Def = { key: Campo; label: string; type?: "text" | "email" | "tel" | "number"; placeholder?: string; maxLength?: number; ayuda?: string };

const CONTACTO: Def[] = [
  { key: "nombre", label: "Nombre" },
  { key: "telefono", label: "Teléfono", type: "tel" },
  { key: "email", label: "Correo", type: "email" },
  { key: "direccion", label: "Dirección", placeholder: "Calle y número", maxLength: 70 },
];

const TRIBUTARIOS: Def[] = [
  { key: "rut", label: "RUT", placeholder: "12.345.678-5" },
  { key: "razonSocial", label: "Razón social", maxLength: 100, ayuda: "Si la dejas vacía, la factura usa el nombre." },
  { key: "giro", label: "Giro", maxLength: 40, placeholder: "Ej. Venta al por menor" },
  { key: "comuna", label: "Comuna", maxLength: 20 },
  { key: "ciudad", label: "Ciudad", maxLength: 20 },
];

const aTexto = (valor: unknown) => (valor === null || valor === undefined ? "" : String(valor));

export default function ClienteDialog({ cliente, cerrar, guardado, requeridosFactura, motivo }: {
  cliente?: Cliente;
  cerrar: () => void;
  guardado: (cliente: Cliente) => void;
  /** Campos que la factura exige completar; se marcan como obligatorios. */
  requeridosFactura?: CampoFactura[];
  /** Explicación que se muestra arriba (p. ej. "Completa los datos para emitir la factura"). */
  motivo?: string;
}) {
  const idForm = useId();
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>();
  const [form, setForm] = useState<Record<Campo, string>>({
    nombre: aTexto(cliente?.nombre),
    telefono: aTexto(cliente?.telefono),
    email: aTexto(cliente?.email),
    direccion: aTexto(cliente?.direccion),
    limiteCredito: aTexto(cliente?.limiteCredito ?? 0),
    rut: aTexto(cliente?.rut),
    razonSocial: aTexto(cliente?.razonSocial),
    giro: aTexto(cliente?.giro),
    comuna: aTexto(cliente?.comuna),
    ciudad: aTexto(cliente?.ciudad),
  });
  const requeridos = new Set<string>(requeridosFactura ?? []);
  // La factura exige razón social, pero el backend usa el nombre si está vacía.
  requeridos.delete("razonSocial");
  const rutInvalido = form.rut.trim() !== "" && !rutValido(form.rut);

  const errorDe = (key: Campo) => (key === "rut" && rutInvalido ? "RUT inválido (revisa el dígito verificador)" : fieldErrors?.[key]?.[0]);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (rutInvalido) {
      toast.error("El RUT no es válido: revisa el dígito verificador");
      return;
    }
    setSaving(true);
    setFieldErrors(undefined);
    const texto = (k: Campo) => form[k].trim() || null;
    const input: ClienteInput = {
      nombre: form.nombre.trim(),
      telefono: texto("telefono"),
      email: texto("email"),
      direccion: texto("direccion"),
      limiteCredito: Number(form.limiteCredito),
      rut: form.rut.trim() ? formatearRut(form.rut.trim()) : null,
      razonSocial: texto("razonSocial"),
      giro: texto("giro"),
      comuna: texto("comuna"),
      ciudad: texto("ciudad"),
    };
    try {
      const resultado = cliente ? await clientesApi.actualizar(cliente.id, input) : await clientesApi.crear(input);
      guardado(resultado);
      toast.success(cliente ? "Cliente actualizado" : "Cliente creado");
    } catch (error) {
      if (error instanceof ApiError) {
        setFieldErrors((error.detalles as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors);
      }
      toast.error(error instanceof ApiError ? error.message : "Error al guardar el cliente");
    } finally {
      setSaving(false);
    }
  }

  const campo = (def: Def): ReactNode => {
    const id = `${idForm}-${def.key}`;
    const error = errorDe(def.key);
    const obligatorio = def.key === "nombre" || requeridos.has(def.key);
    const falta = requeridos.has(def.key) && !form[def.key].trim();
    return (
      <div key={def.key} className="space-y-1.5">
        <Label htmlFor={id}>
          {def.label}
          {obligatorio && def.key !== "nombre" && <span className="text-xs font-normal text-warning">(requerido para factura)</span>}
        </Label>
        <Input
          id={id}
          type={def.type ?? "text"}
          value={form[def.key]}
          maxLength={def.maxLength}
          placeholder={def.placeholder}
          required={obligatorio}
          className={cn(falta && "border-warning ring-2 ring-warning/25")}
          aria-invalid={!!error}
          aria-describedby={error || def.ayuda ? `${id}-ayuda` : undefined}
          onChange={(e) => setForm((f) => ({ ...f, [def.key]: e.target.value }))}
          onBlur={def.key === "rut" ? () => setForm((f) => ({ ...f, rut: formatearRut(f.rut.trim()) })) : undefined}
        />
        {(error || def.ayuda) && (
          <p id={`${id}-ayuda`} className={cn("text-xs", error ? "text-destructive" : "text-muted-foreground")}>{error ?? def.ayuda}</p>
        )}
      </div>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) cerrar(); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{cliente ? "Editar cliente" : "Nuevo cliente"}</DialogTitle>
          <DialogDescription className={motivo ? undefined : "sr-only"}>
            {motivo ?? "Datos de contacto y datos tributarios del cliente."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-5">
          <fieldset disabled={saving} className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold sm:col-span-2">Contacto</legend>
            {CONTACTO.map(campo)}
            <div className="space-y-1.5">
              <Label htmlFor={`${idForm}-limiteCredito`}>Crédito máximo (CLP)</Label>
              <Input id={`${idForm}-limiteCredito`} type="number" min={0} max={99_999_999.99} step={0.01} required value={form.limiteCredito}
                aria-invalid={!!fieldErrors?.limiteCredito}
                onChange={(e) => setForm((f) => ({ ...f, limiteCredito: e.target.value }))} />
              {fieldErrors?.limiteCredito?.[0] && <p className="text-xs text-destructive">{fieldErrors.limiteCredito[0]}</p>}
            </div>
          </fieldset>
          <fieldset disabled={saving} className="grid gap-4 rounded-xl border bg-muted/30 p-4 sm:grid-cols-2">
            <legend className="flex items-center gap-2 px-1 text-sm font-semibold">
              <FileText size={15} aria-hidden="true" className="text-primary" /> Datos tributarios
            </legend>
            <p className="-mt-1 text-xs text-muted-foreground sm:col-span-2">
              Opcionales. Para emitir <strong>factura electrónica</strong> se necesitan RUT, giro, dirección y comuna (la dirección está en Contacto).
            </p>
            {TRIBUTARIOS.map(campo)}
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cerrar} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving}>{saving ? "Guardando..." : "Guardar"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
