import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import {
  CLINIC_CITY, CLINIC_CNPJ, CLINIC_FOOTER, CLINIC_LEGAL_NAME, bearer, loadReport,
  type DeclarationData, type TableData,
} from "@/lib/reports";
import { PrintToolbar } from "./print-toolbar";

export const metadata = { title: "Relatório do paciente" };

/**
 * Versão para imprimir (ou salvar em PDF pelo navegador) dos relatórios do paciente, no layout dos modelos da clínica.
 * Fica fora do layout do sistema (sem menu). O proxy já exige login e acesso ao módulo Pacientes neste caminho.
 */
export default async function PrintReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { id } = await params;
  const result = await loadReport(id, user.id, await searchParams);

  if (!result.ok) {
    return <p className="p-10 text-center text-sm text-muted">{result.message}</p>;
  }
  const data = result.data;
  const landscape = data.kind === "tabela";

  return (
    <div className="min-h-screen bg-canvas print:bg-white">
      <style>{`@page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 10mm 14mm; }`}</style>
      <PrintToolbar autoPrint />
      <div
        className="mx-auto my-6 bg-white px-[14mm] py-[10mm] text-black shadow-md print:m-0 print:w-auto print:p-0 print:shadow-none"
        style={{ width: landscape ? "297mm" : "210mm" }}
      >
        <Sheet landscape={landscape}>
          {data.kind === "declaracao" ? <Declaration data={data} /> : <Table data={data} />}
        </Sheet>
      </div>
    </div>
  );
}

/** Logo no alto e rodapé da clínica; numa tabela, o navegador repete os dois em cada página impressa. */
function Sheet({ children, landscape }: { children: ReactNode; landscape: boolean }) {
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr>
          <td className="pb-4 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/relatorios/logo.png" alt="Bosque do Cuidar" className="mx-auto" style={{ width: landscape ? "60mm" : "75mm" }} />
          </td>
        </tr>
      </thead>
      <tfoot>
        <tr>
          <td className="pt-6 text-center font-['Times_New_Roman',Times,serif] text-[9.5pt] leading-tight">
            <p>{CLINIC_FOOTER.contact}</p>
            <p className="font-bold italic">{CLINIC_FOOTER.name}</p>
            {CLINIC_FOOTER.address.map((line) => <p key={line}>{line}</p>)}
          </td>
        </tr>
      </tfoot>
      <tbody>
        <tr>
          <td className="align-top">{children}</td>
        </tr>
      </tbody>
    </table>
  );
}

function Declaration({ data }: { data: DeclarationData }) {
  const { patient } = data;
  const plural = data.dates.length > 1;
  return (
    <div className="flex flex-col font-[Arial,Helvetica,sans-serif] text-[12pt] leading-normal" style={{ minHeight: "200mm" }}>
      <h1 className="mb-8 mt-10 text-center text-[12pt] font-bold">DECLARAÇÃO DE COMPARECIMENTO</h1>
      <p className="mb-3 text-justify indent-8">
        Declaramos, para os devidos fins, que{" "}
        <strong>
          {patient.name}
          {patient.cpf && ` ${bearer(patient.sex)} do CPF nº ${patient.cpf}`}
        </strong>{" "}
        esteve em atendimento para sessão de {data.sessionKind} {plural ? "nas seguintes datas:" : "na seguinte data."}
      </p>
      <p className="mb-3">{data.dates.join(", ")}</p>
      <p className="text-justify">Por ser verdade, firmamos a presente declaração para os fins que se fizerem necessários.</p>
      <p className="mt-auto pt-24 text-center font-bold">
        {CLINIC_LEGAL_NAME}
        <br />
        {CLINIC_CNPJ}
      </p>
    </div>
  );
}

const COLUMNS = [
  { label: "Profissional", width: "15.5%" },
  { label: "Data", width: "8%" },
  { label: "Hora Entrada/Saída", width: "15.5%" },
  { label: "Assinatura Responsável", width: "30.5%" },
  { label: "Assinatura Profissional", width: "30.5%" },
];

function Table({ data }: { data: TableData }) {
  const { patient } = data;
  return (
    <div className="font-['Times_New_Roman',Times,serif] text-[11pt]">
      <h1 className="mb-4 text-center text-[12pt] font-bold">Relação de atendimento</h1>
      <div className="mb-4 font-bold leading-snug">
        <p>PACIENTE: {patient.name}</p>
        <p>DATA DE NASCIMENTO: {patient.birthDate}</p>
        <p>CPF: {patient.cpf}</p>
        <p>ENDEREÇO: {patient.address}</p>
        <p>TELEFONE DO RESPONSÁVEL: {patient.guardianPhone}</p>
      </div>
      {data.groups.length === 0 && <p className="mb-4">Nenhuma sessão no período escolhido.</p>}
      {data.groups.map((g) => (
        <table key={g.label} className="mb-5 w-full table-fixed border-collapse border border-black">
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th key={c.label} style={{ width: c.width }} className="border border-black px-2 py-1.5 text-[11pt]">{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {g.rows.map((r, i) => (
              <tr key={i} className="break-inside-avoid">
                <td className="border border-black px-1.5 py-2 text-[8.5pt] font-bold">{g.label}</td>
                <td className="border border-black px-1.5 py-2 text-center text-[10pt]">{r.date}</td>
                <td className="border border-black px-1.5 py-2 text-center text-[10pt]">{r.time}</td>
                <td className="border border-black" />
                <td className="border border-black" />
              </tr>
            ))}
          </tbody>
        </table>
      ))}
      <p className="mt-6 text-right">{CLINIC_CITY} ____________________ {data.year}</p>
    </div>
  );
}
