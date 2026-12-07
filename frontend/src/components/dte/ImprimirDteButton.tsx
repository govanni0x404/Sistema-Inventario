import { useState } from "react";
import { ChevronDown, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { abrirVentanaDte, FORMATOS_DTE, formatoPorDefecto, imprimirDte, type FormatoDte } from "@/lib/printDte";
import type { TipoDte } from "@/types/dte";

export default function ImprimirDteButton({ documentoId, tipoDte, label = "Imprimir", size = "sm", variant = "outline", className }: {
  documentoId: string;
  tipoDte: TipoDte;
  label?: string;
  size?: "sm" | "default";
  variant?: "outline" | "default" | "ghost";
  className?: string;
}) {
  const [imprimiendo, setImprimiendo] = useState(false);
  const porDefecto = formatoPorDefecto(tipoDte);
  const otro: FormatoDte = porDefecto === "ticket" ? "carta" : "ticket";

  const imprimir = (formato: FormatoDte) => {
    if (imprimiendo) return;
    // La ventana se abre dentro del clic para que el navegador no la bloquee.
    const ventana = abrirVentanaDte(formato);
    setImprimiendo(true);
    void imprimirDte(documentoId, tipoDte, formato, ventana).finally(() => setImprimiendo(false));
  };

  return (
    <div className={className ?? "inline-flex"}>
      <Button type="button" size={size} variant={variant} className="rounded-r-none" disabled={imprimiendo} onClick={() => imprimir(porDefecto)}
        title={`Imprimir en formato ${FORMATOS_DTE[porDefecto].toLowerCase()}`}>
        <Printer size={14} aria-hidden="true" /> {imprimiendo ? "Preparando…" : label}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size={size} variant={variant} className="-ml-px rounded-l-none px-2" disabled={imprimiendo} aria-label="Elegir formato de impresión">
            <ChevronDown size={14} aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => imprimir(porDefecto)}>{FORMATOS_DTE[porDefecto]} (recomendado)</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => imprimir(otro)}>{FORMATOS_DTE[otro]}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
