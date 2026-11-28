"use client";

import { useEffect } from "react";
import { Printer, X } from "lucide-react";

/** Barra da página de impressão (some no papel). Abre a janela de impressão assim que a página carrega. */
export function PrintToolbar({ autoPrint }: { autoPrint: boolean }) {
  useEffect(() => {
    if (!autoPrint) return;
    const t = window.setTimeout(() => window.print(), 400); // dá tempo de a logo carregar
    return () => window.clearTimeout(t);
  }, [autoPrint]);

  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-center gap-2 border-b border-line bg-surface/95 p-3 print:hidden">
      <button type="button" onClick={() => window.print()} className="btn btn-primary">
        <Printer className="size-4" /> Imprimir ou salvar em PDF
      </button>
      <button type="button" onClick={() => window.close()} className="btn btn-outline">
        <X className="size-4" /> Fechar
      </button>
    </div>
  );
}
