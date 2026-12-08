import { canOpenPatient } from "@/lib/scope";
import { notFound } from "next/navigation";
import { FileDown, Printer } from "lucide-react";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { formatDate, formatTime, localParts, weekdayShort } from "@/lib/dates";
import {
  attendancePart, filterChoices, presentSessions, reportPeriod, sessionFilter, sessionKind, type SessionFilter,
} from "@/lib/reports";
import { Card, EmptyState, FilterField, LinkButton, PageHeader, param } from "@/components/ui/primitives";
import { PeriodFilter } from "@/components/filter-fields";
import { SearchSelect, type SearchOption } from "@/components/search-select";
import { DeclarationForm } from "./declaration-form";

export const metadata = { title: "Relatórios do paciente" };

/**
 * Relatórios do paciente, gerados só quando alguém pede: declaração de comparecimento e tabela de atendimentos.
 * `?tipo=declaracao` ou `?tipo=tabela` mostra só o relatório escolhido (o botão "Relatórios" do paciente abre cada um);
 * sem `tipo`, mostra os dois. Cada um sai para impressão (nova aba, com a opção de salvar em PDF) ou em Word.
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
  if (!patient || !(await canOpenPatient(user.id, id))) notFound();

  const tipo = param(sp.tipo);
  const only = tipo === "declaracao" || tipo === "tabela" ? tipo : null;

  const base = `/pacientes/${id}/relatorios`;
  const printUrl = `${base}/imprimir`;
  const wordUrl = `${base}/word`;

  // declaração: período e filtros para listar as sessões (prefixo d_; os da tabela são enviados direto à impressão)
  const decl = reportPeriod(sp, "d_");
  const declFilter = sessionFilter(sp, "d_");
  const [sessions, choices] = await Promise.all([
    only === "tabela" ? Promise.resolve([]) : presentSessions(id, user.id, decl.from, decl.to, declFilter),
    filterChoices(id, user.id),
  ]);
  const table = reportPeriod({});
  const professionalOptions: SearchOption[] = choices.professionals;

  const other = only === "declaracao" ? { label: "Tabela de atendimentos", tipo: "tabela" } : { label: "Declaração de comparecimento", tipo: "declaracao" };

  return (
    <>
      <PageHeader
        title={only === "declaracao" ? "Declaração de comparecimento" : only === "tabela" ? "Tabela de atendimentos" : "Relatórios"}
        description={patient.name}
        back={{ href: `/pacientes/${id}`, label: patient.name }}
        actions={only ? <LinkButton href={`${base}?tipo=${other.tipo}`} variant="outline">{other.label}</LinkButton> : undefined}
      />

      <div className={only ? "max-w-3xl" : "grid gap-6 xl:grid-cols-2"}>
        {only !== "tabela" && (
          <Card
            title={only ? "Sessões da declaração" : "Declaração de comparecimento"}
            description="Sessões com o paciente presente. Filtre por profissional ou sessão e marque na lista as datas que entram na declaração."
          >
            <form action={base} method="get" className="mb-4 flex flex-wrap items-end gap-3">
              {only && <input type="hidden" name="tipo" value="declaracao" />}
              <ProfessionalField name="d_profissionalId" options={professionalOptions} value={declFilter} />
              <KindField name="d_sessao" kinds={choices.kinds} value={declFilter} />
              <PeriodFilter from={decl.from} to={decl.to} fromName="d_from" toName="d_to" />
              <button type="submit" className="btn btn-outline">Buscar sessões</button>
            </form>

            {sessions.length === 0 ? (
              <EmptyState
                title="Nenhuma sessão com o paciente presente"
                description="Troque o período ou os filtros para encontrar as sessões em que o paciente compareceu."
              />
            ) : (
              <DeclarationForm
                key={sessions.map((s) => s.id).join(",")}
                printUrl={printUrl}
                wordUrl={wordUrl}
                items={sessions.map((s) => {
                  const date = localParts(s.startsAt).date;
                  return {
                    id: s.id,
                    day: `${weekdayShort(date)}, ${formatDate(date)}`,
                    time: formatTime(s.startsAt),
                    label: `${sessionKind(s)} · ${s.professional.name}`,
                    part: attendancePart(s),
                  };
                })}
              />
            )}
          </Card>
        )}

        {only !== "declaracao" && (
          <Card
            title={only ? "Período e filtros" : "Tabela de atendimentos"}
            description="Relação das sessões do período, separadas por especialidade, com espaço para as assinaturas. Dá para escolher só um profissional ou uma sessão."
          >
            <form method="get" action={printUrl} target="_blank" className="space-y-4">
              <input type="hidden" name="tipo" value="tabela" />
              <div className="flex flex-wrap items-end gap-3">
                <ProfessionalField name="profissionalId" options={professionalOptions} value={{ professionalId: "", kind: "" }} />
                <KindField name="sessao" kinds={choices.kinds} value={{ professionalId: "", kind: "" }} />
                <PeriodFilter from={table.from} to={table.to} />
                <FilterField label="Situação">
                  <select name="sessoes" defaultValue="todas" className="input">
                    <option value="todas">Agendadas e presentes</option>
                    <option value="presentes">Só com o paciente presente</option>
                  </select>
                </FilterField>
              </div>
              <p className="text-xs text-muted">Sessões canceladas e com o paciente ausente não entram na tabela.</p>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="btn btn-primary">
                  <Printer className="size-4" /> Imprimir / PDF
                </button>
                <button type="submit" formAction={wordUrl} formTarget="_self" className="btn btn-outline">
                  <FileDown className="size-4" /> Baixar Word
                </button>
              </div>
            </form>
          </Card>
        )}
      </div>
    </>
  );
}

/** Profissional: escolhe-se na lista ou digita-se o nome (só aparecem os que já atenderam o paciente). */
function ProfessionalField({ name, options, value }: { name: string; options: SearchOption[]; value: SessionFilter }) {
  return (
    <FilterField label="Profissional" className="min-w-56">
      <SearchSelect name={name} defaultValue={value.professionalId} emptyLabel="Todos" options={options} />
    </FilterField>
  );
}

/** Sessão: o tipo de atendimento (especialidade do profissional ou serviço). */
function KindField({ name, kinds, value }: { name: string; kinds: string[]; value: SessionFilter }) {
  return (
    <FilterField label="Sessão" className="min-w-44">
      <SearchSelect name={name} defaultValue={value.kind} emptyLabel="Todas" options={kinds.map((k) => ({ value: k, label: k }))} />
    </FilterField>
  );
}
