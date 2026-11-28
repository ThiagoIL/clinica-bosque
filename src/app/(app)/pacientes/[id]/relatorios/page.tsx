import { notFound } from "next/navigation";
import { FileDown, Printer } from "lucide-react";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { formatDate, formatTime, localParts, weekdayShort } from "@/lib/dates";
import { defaultKindText, presentSessions, reportPeriod, sessionKind } from "@/lib/reports";
import { Card, EmptyState, FilterField, PageHeader } from "@/components/ui/primitives";
import { PeriodFilter } from "@/components/filter-fields";

export const metadata = { title: "Relatórios do paciente" };

/**
 * Relatórios do paciente, gerados só quando alguém pede: declaração de comparecimento e tabela de atendimentos.
 * Cada um sai para impressão (nova aba, com a opção de salvar em PDF) ou em Word, no modelo da clínica.
 */
export default async function PatientReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const patient = await db.patient.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!patient) notFound();

  const base = `/pacientes/${id}/relatorios`;
  const printUrl = `${base}/imprimir`;
  const wordUrl = `${base}/word`;

  // declaração: período para listar as sessões (d_from/d_to; from/to são os da tabela, enviados à impressão)
  const decl = reportPeriod(sp, "d_");
  const sessions = await presentSessions(id, user.id, decl.from, decl.to);
  const table = reportPeriod({});

  return (
    <>
      <PageHeader
        title="Relatórios"
        description={patient.name}
        back={{ href: `/pacientes/${id}`, label: patient.name }}
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <Card
          title="Declaração de comparecimento"
          description="Sessões com o paciente presente. Desmarque na lista as datas que não entram na declaração."
        >
          <form action={base} method="get" className="mb-4 flex flex-wrap items-end gap-3">
            <PeriodFilter from={decl.from} to={decl.to} fromName="d_from" toName="d_to" />
            <button type="submit" className="btn btn-outline">Buscar sessões</button>
          </form>

          {sessions.length === 0 ? (
            <EmptyState
              title="Nenhuma sessão com o paciente presente"
              description="Troque o período para encontrar as sessões em que o paciente compareceu."
            />
          ) : (
            <form method="get" action={printUrl} target="_blank" className="space-y-4">
              <input type="hidden" name="tipo" value="declaracao" />
              <FilterField label="Sessão de (aparece no texto da declaração)">
                <input name="atendimento" defaultValue={defaultKindText(sessions)} maxLength={120} className="input" />
              </FilterField>
              <ReportButtons wordUrl={wordUrl} />
              <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line">
                {sessions.map((s) => {
                  const date = localParts(s.startsAt).date;
                  return (
                    <li key={s.id}>
                      <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-brand-50/50">
                        <input type="checkbox" name="a" value={s.id} defaultChecked className="size-4 accent-brand-600" />
                        <span className="w-28 shrink-0 tabular-nums">
                          {weekdayShort(date)}, {formatDate(date)}
                        </span>
                        <span className="w-12 shrink-0 tabular-nums text-muted">{formatTime(s.startsAt)}</span>
                        <span className="min-w-0 truncate text-muted">
                          {sessionKind(s)} · {s.professional.name}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </form>
          )}
        </Card>

        <Card
          title="Tabela de atendimentos"
          description="Relação das sessões do período, separadas por especialidade, com espaço para as assinaturas."
        >
          <form method="get" action={printUrl} target="_blank" className="space-y-4">
            <input type="hidden" name="tipo" value="tabela" />
            <div className="flex flex-wrap items-end gap-3">
              <PeriodFilter from={table.from} to={table.to} />
              <FilterField label="Sessões">
                <select name="sessoes" defaultValue="todas" className="input">
                  <option value="todas">Agendadas e presentes</option>
                  <option value="presentes">Só com o paciente presente</option>
                </select>
              </FilterField>
            </div>
            <p className="text-xs text-muted">Sessões canceladas e com o paciente ausente não entram na tabela.</p>
            <ReportButtons wordUrl={wordUrl} />
          </form>
        </Card>
      </div>
    </>
  );
}

/** "Imprimir" usa o destino do formulário (nova aba); "Baixar Word" troca o destino para o arquivo. */
function ReportButtons({ wordUrl }: { wordUrl: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <button type="submit" className="btn btn-primary">
        <Printer className="size-4" /> Imprimir / PDF
      </button>
      <button type="submit" formAction={wordUrl} formTarget="_self" className="btn btn-outline">
        <FileDown className="size-4" /> Baixar Word
      </button>
    </div>
  );
}
