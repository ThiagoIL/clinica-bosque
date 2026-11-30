import Link from "next/link";
import { ChevronDown, ClipboardList, FileText } from "lucide-react";

/**
 * Botão "Relatórios" do paciente: ao passar o mouse (ou tocar/focar com o teclado) abre as duas opções,
 * e cada uma leva direto à página do relatório escolhido.
 */
export function ReportsMenu({ patientId }: { patientId: string }) {
  const base = `/pacientes/${patientId}/relatorios`;
  return (
    <div className="group relative">
      <button type="button" aria-haspopup="menu" className="btn btn-outline">
        Relatórios <ChevronDown className="size-4 transition-transform group-hover:rotate-180 group-focus-within:rotate-180" />
      </button>
      {/* o pt-1 liga o botão ao menu, para ele não fechar ao atravessar o espaço entre os dois */}
      <div className="invisible absolute right-0 top-full z-30 min-w-64 pt-1 opacity-0 transition group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">
        <div role="menu" className="rounded-lg border border-line bg-surface py-1 text-sm shadow-lg">
          <Link role="menuitem" href={`${base}?tipo=declaracao`} className="flex items-center gap-2 px-3 py-2 hover:bg-brand-50">
            <FileText className="size-4 text-brand-700" /> Declaração de comparecimento
          </Link>
          <Link role="menuitem" href={`${base}?tipo=tabela`} className="flex items-center gap-2 px-3 py-2 hover:bg-brand-50">
            <ClipboardList className="size-4 text-brand-700" /> Tabela de atendimentos
          </Link>
        </div>
      </div>
    </div>
  );
}
