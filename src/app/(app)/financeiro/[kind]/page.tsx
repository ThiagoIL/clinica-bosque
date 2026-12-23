import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { dateOnly, endOfMonth, formatDate, isDateString, todayString } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { entryDisplayStatus } from "@/lib/status";
import { getFinanceOptions, kindFromSlug } from "@/lib/finance";
import {
  Badge, EmptyState, FilterBar, FilterField, LinkButton, PageHeader, Pagination, Stat, param,
} from "@/components/ui/primitives";
import { AbaFilter, PatientFilter, PeriodFilter, ProfessionalFilter, StatusFilter } from "@/components/filter-fields";
import { PayablesTabs } from "@/components/payables-tabs";
import { monthLabel } from "@/lib/payroll";
import { payrollItemLabels } from "@/lib/labels";
import { getAccess } from "@/lib/auth";
import { levelOf } from "@/lib/access";
import { DeleteButton } from "@/components/ui/form-kit";
import { bulkEntries, deleteEntry } from "../actions";
import { BulkEntries } from "@/components/bulk-entries";

const PAGE_SIZE = 25;

export async function generateMetadata({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  return { title: kind === "receber" ? "Contas a receber" : "Contas a pagar" };
}

export default async function EntriesPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { kind: slug } = await params;
  const kind = kindFromSlug(slug);
  if (!kind) notFound();
  const income = kind === "INCOME";
  const canEdit = levelOf(await getAccess(), "FINANCEIRO") === "EDIT";

  const sp = await searchParams;
  const status = param(sp.status) ?? "open";
  const from = isDateString(param(sp.from)) ? param(sp.from)! : "";
  const to = isDateString(param(sp.to)) ? param(sp.to)! : "";
  const q = param(sp.q)?.trim() ?? "";
  const partyId = param(sp.party) ?? "";
  const aba = income ? (param(sp.aba) ?? "") : "";
  const page = Math.max(1, Number(param(sp.page)) || 1);
  const today = dateOnly(todayString());
  // sem período escolhido, o "em aberto" é o que está vencido mais o mês atual (as cobranças futuras não entram)
  const hasPeriod = !!(from || to);
  const monthEnd = dateOnly(endOfMonth(todayString()));
  const openWhere: Prisma.FinancialEntryWhereInput = hasPeriod ? { status: "PENDING" } : { status: "PENDING", dueDate: { lte: monthEnd } };

  const base: Prisma.FinancialEntryWhereInput = {
    kind,
    ...(from || to ? { dueDate: { ...(from ? { gte: dateOnly(from) } : {}), ...(to ? { lte: dateOnly(to) } : {}) } } : {}),
    ...(q ? { description: { contains: q, mode: "insensitive" } } : {}),
    ...(partyId ? (income ? { patientId: partyId } : { professionalId: partyId }) : {}),
  };
  // ABA: a cobrança vem de um lançamento (contrato) ABA, direto ou pelo atendimento
  const abaWhere: Prisma.FinancialEntryWhereInput = {
    OR: [{ engagement: { aba: true } }, { appointment: { engagement: { aba: true } } }],
  };
  const baseFiltered: Prisma.FinancialEntryWhereInput =
    aba === "1" ? { AND: [base, abaWhere] } : aba === "0" ? { AND: [base, { NOT: abaWhere }] } : base;
  // sem filtro de favorecido ou descrição, Contas a pagar mostra também o resumo da folha em aberto
  const showPayrollSummary = !income && !partyId && !q;

  const statusWhere: Prisma.FinancialEntryWhereInput =
    status === "open"
      ? openWhere
      : status === "open_all"
        ? { status: "PENDING" }
      : status === "overdue"
        ? { status: "PENDING", dueDate: { lt: today } }
        : status === "paid"
          ? { status: "PAID" }
          : status === "canceled"
            ? { status: "CANCELED" }
            : {};
  // quando há filtro de período e de status vencido, o gte/lte do período precisa conviver com lt
  const where: Prisma.FinancialEntryWhereInput = { AND: [baseFiltered, statusWhere] };

  const [entries, total, byStatus, openSum, overdueSum, parties, partyFilter, payrollOpen, options] = await Promise.all([
    db.financialEntry.findMany({
      where,
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { patient: { select: { name: true } }, professional: { select: { name: true } }, category: { select: { name: true } } },
    }),
    db.financialEntry.count({ where }),
    db.financialEntry.groupBy({ by: ["status"], where: baseFiltered, _sum: { amountCents: true, paidAmountCents: true } }),
    db.financialEntry.aggregate({ where: { AND: [baseFiltered, openWhere] }, _sum: { amountCents: true } }),
    db.financialEntry.aggregate({ where: { AND: [baseFiltered, { status: "PENDING", dueDate: { lt: today } }] }, _sum: { amountCents: true } }),
    // pacientes são milhares: o filtro busca ao digitar; só o já escolhido vem agora. Favorecidos (poucos) vêm todos.
    income
      ? Promise.resolve([] as { id: string; name: string }[])
      : db.professional.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    income && partyId ? db.patient.findUnique({ where: { id: partyId }, select: { id: true, name: true } }) : null,
    // resumo da folha em aberto: por mês e item (profissionais, INSS, nota)
    showPayrollSummary
      ? db.financialEntry.groupBy({
          by: ["payrollMonth", "payrollCycle", "payrollItem"],
          where: { kind: "EXPENSE", status: "PENDING", payrollItem: { not: null } },
          _sum: { amountCents: true },
          _count: { _all: true },
          _min: { dueDate: true },
        })
      : Promise.resolve([]),
    getFinanceOptions(kind),
  ]);
  // uma linha por folha (mês + dia 10 ou dia 5)
  const payrollMonths = [...new Set(payrollOpen.map((g) => `${g.payrollMonth!}|${g.payrollCycle}`))].sort();

  const pending = openSum._sum.amountCents ?? 0;
  const monthName = monthLabel(todayString().slice(0, 7));
  const paid = byStatus.find((s) => s.status === "PAID")?._sum.paidAmountCents ?? 0;
  const overdue = overdueSum._sum.amountCents ?? 0;

  return (
    <>
      <PageHeader
        title={income ? "Contas a receber" : "Contas a pagar"}
        actions={
          <LinkButton href={`/financeiro/${slug}/novo`}>
            <Plus className="size-4" /> {income ? "Nova receita" : "Nova despesa"}
          </LinkButton>
        }
      />

      {!income && <PayablesTabs current="contas" />}

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat
          label={hasPeriod ? "Em aberto no período" : income ? "A receber este mês" : "A pagar este mês"}
          value={formatMoney(pending)} tone="warn"
          hint={hasPeriod ? undefined : `Vencidas + ${monthName}`}
        />
        <Stat label="Vencido" value={formatMoney(overdue)} tone={overdue > 0 ? "bad" : "default"} />
        <Stat label={income ? "Recebido" : "Pago"} value={formatMoney(paid)} tone="good" />
      </div>

      {payrollMonths.length > 0 && (
        <div className="card mb-4 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-sm">Folha de pagamento em aberto</h2>
            <Link href="/financeiro/folha" className="text-sm text-brand-700 hover:underline">Abrir a folha</Link>
          </div>
          <div className="table-wrap table-fit">
            <table className="table">
              <thead>
                <tr>
                  <th>Folha</th>
                  <th>Vencimento</th>
                  <th className="text-right">{payrollItemLabels.PAY}</th>
                  <th className="text-right">{payrollItemLabels.INSS}</th>
                  <th className="text-right">{payrollItemLabels.INVOICE_TAX}</th>
                  <th className="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {payrollMonths.map((key) => {
                  const [m, cycle] = key.split("|");
                  const same = (g: (typeof payrollOpen)[number]) => g.payrollMonth === m && g.payrollCycle === cycle;
                  const of = (item: string) => payrollOpen.find((g) => same(g) && g.payrollItem === item);
                  const pay = of("PAY");
                  const inss = of("INSS");
                  const nota = of("INVOICE_TAX");
                  const due = payrollOpen
                    .filter(same)
                    .map((g) => g._min.dueDate!)
                    .sort((a, b) => +a - +b)[0];
                  const sum = [pay, inss, nota].reduce((acc, g) => acc + (g?._sum.amountCents ?? 0), 0);
                  return (
                    <tr key={key}>
                      <td>
                        <Link href={`/financeiro/folha?folha=${cycle === "DAY_5" ? 5 : 10}&month=${m}`} className="font-medium text-brand-800 hover:underline">
                          {monthLabel(m)}{cycle === "DAY_5" ? " · dia 5 (CLT)" : ""}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap">{formatDate(due)}</td>
                      <td className="text-right tabular-nums">
                        {pay ? `${formatMoney(pay._sum.amountCents ?? 0)} (${pay._count._all})` : "—"}
                      </td>
                      <td className="text-right tabular-nums">{inss ? formatMoney(inss._sum.amountCents ?? 0) : "—"}</td>
                      <td className="text-right tabular-nums">{nota ? formatMoney(nota._sum.amountCents ?? 0) : "—"}</td>
                      <td className="text-right font-semibold tabular-nums">{formatMoney(sum)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">
            As contas da folha (profissionais, INSS e nota) aparecem também na lista abaixo.
          </p>
        </div>
      )}

      <FilterBar action={`/financeiro/${slug}`}>
        {income ? (
          <PatientFilter name="party" initial={partyFilter ? { value: partyFilter.id, label: partyFilter.name } : null} />
        ) : (
          <ProfessionalFilter
            name="party" label="Favorecido (profissional ou fornecedor)" defaultValue={partyId}
            options={parties.map((p) => ({ value: p.id, label: p.name }))}
          />
        )}
        <FilterField label="Descrição" className="min-w-48 flex-1">
          <input name="q" defaultValue={q} className="input" placeholder="Buscar…" />
        </FilterField>
        <PeriodFilter from={from} to={to} />
        {income && <AbaFilter value={aba} />}
        <StatusFilter
          value={status}
          options={[
            { value: "open", label: hasPeriod ? "Em aberto" : "Vencidas e do mês" },
            { value: "open_all", label: "Todas em aberto (com as futuras)" },
            { value: "overdue", label: "Vencidas" },
            { value: "paid", label: income ? "Recebidas" : "Pagas" },
            { value: "canceled", label: "Canceladas" },
            { value: "all", label: "Todas" },
          ]}
        />
      </FilterBar>

      {entries.length === 0 ? (
        <EmptyState title="Nenhum lançamento encontrado" description="Ajuste os filtros ou cadastre um novo lançamento." />
      ) : (
        <BulkEntries action={bulkEntries} income={income} accounts={options.accounts} today={todayString()}>
        <div className="table-wrap table-fit">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <label className="inline-flex items-center gap-2">
                    {canEdit && <input type="checkbox" data-all="" aria-label="Selecionar todas" className="size-4 accent-brand-600" />}
                    Vencimento
                  </label>
                </th>
                <th>Descrição</th>
                <th>{income ? "Paciente" : "Favorecido"}</th>
                <th>Categoria</th>
                <th className="text-right">Valor</th>
                <th>Situação</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const st = entryDisplayStatus(e);
                return (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap">
                      <label className="inline-flex items-center gap-2">
                        {canEdit && (
                          <input
                            type="checkbox" name="ids" value={e.id} data-cents={e.amountCents} data-paid={e.status === "PAID" ? "1" : "0"}
                            aria-label={`Selecionar ${e.description}`} className="size-4 accent-brand-600"
                          />
                        )}
                        {formatDate(e.dueDate)}
                      </label>
                    </td>
                    <td className="font-medium">{e.description}</td>
                    <td>{(income ? e.patient?.name : e.professional?.name) ?? "—"}</td>
                    <td>{e.category?.name ?? "—"}</td>
                    <td className="text-right tabular-nums">{formatMoney(e.amountCents)}</td>
                    <td>
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {e.status === "PAID" && e.paidOn && (
                        <span className="ml-1.5 text-xs text-muted">{formatDate(e.paidOn)}</span>
                      )}
                    </td>
                    <td className="text-right">
                      <span className="inline-flex flex-wrap items-center justify-end gap-x-3">
                        {e.status === "PENDING" && (
                          <Link href={`/financeiro/${slug}/${e.id}`} className="text-sm text-brand-700 hover:underline">
                            {income ? "Receber" : "Pagar"}
                          </Link>
                        )}
                        <Link
                          href={`/financeiro/${slug}/${e.id}`} title={canEdit ? "Editar" : "Abrir"} aria-label={canEdit ? "Editar" : "Abrir"}
                          className="text-brand-700 hover:text-brand-800"
                        >
                          <Pencil className="size-4" />
                        </Link>
                        {canEdit && (
                          <DeleteButton
                            action={deleteEntry} id={e.id}
                            message={`Apagar a conta “${e.description}” (${formatMoney(e.amountCents)})?${e.status === "PAID" ? " Ela está paga e sairá do fluxo de caixa e do saldo." : ""} Não dá para desfazer.`}
                          >
                            <span title="Apagar">
                              <Trash2 className="size-4" aria-hidden />
                              <span className="sr-only">Apagar</span>
                            </span>
                          </DeleteButton>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </BulkEntries>
      )}
      <Pagination
        page={page} pageSize={PAGE_SIZE} total={total} basePath={`/financeiro/${slug}`}
        params={{ status, from, to, q, party: partyId, aba }}
      />
    </>
  );
}
