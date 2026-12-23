import Link from "next/link";
import clsx from "clsx";
import type { DreGroup } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { requireFinanceAccess } from "@/lib/finance-lock";
import { FinanceLockButton } from "@/components/finance-lock-button";
import {
  addDays, addMonths, dateOnly, dateOnlyToString, endOfMonth, formatDate, isDateString, startOfMonth, todayString,
} from "@/lib/dates";
import { balanceBefore } from "@/lib/finance";
import { formatMoney } from "@/lib/money";
import { monthLabel } from "@/lib/payroll";
import { Card, FilterBar, FilterField, PageHeader, Stat, param } from "@/components/ui/primitives";
import { BalanceLine, CHART_IN, CHART_OUT, HBars, InOutBars, Legend } from "@/components/finance-charts";

export const metadata = { title: "Painel financeiro" };
export const dynamic = "force-dynamic";

type Regime = "caixa" | "competencia";

/** Linhas do DRE, na ordem; os subtotais vêm entre elas. */
const DRE_LINES: { group: DreGroup; label: string; subtotal?: string }[] = [
  { group: "REVENUE", label: "Receita bruta (atendimentos e outras receitas)" },
  { group: "DEDUCTION", label: "(−) Deduções e impostos (nota, taxas)", subtotal: "= Receita líquida" },
  { group: "SERVICE_COST", label: "(−) Custo dos atendimentos (profissionais e INSS)", subtotal: "= Lucro bruto" },
  { group: "EXPENSE", label: "(−) Despesas operacionais", subtotal: "= Resultado operacional" },
  { group: "FINANCIAL", label: "(±) Resultado financeiro", subtotal: "= Resultado líquido" },
];

/**
 * Painel financeiro: saldo, recebido × pago por mês, saldo ao fim do mês, receitas e despesas por categoria,
 * DRE (caixa ou competência) e as últimas movimentações.
 */
export default async function FinanceDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireFinanceAccess("/financeiro/painel"); // fluxo de caixa e painel: administrador + senha do financeiro
  const sp = await searchParams;
  const today = todayString();
  const from = isDateString(param(sp.from)) ? param(sp.from)! : startOfMonth(addMonths(today, -5));
  const toRaw = isDateString(param(sp.to)) ? param(sp.to)! : endOfMonth(today);
  const to = toRaw < from ? endOfMonth(from) : toRaw;
  const regime: Regime = param(sp.regime) === "competencia" ? "competencia" : "caixa";
  const accounts = await db.financialAccount.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }], select: { id: true, name: true, active: true },
  });
  const accountId = accounts.some((a) => a.id === param(sp.account)) ? param(sp.account)! : "";
  const byAccount = accountId ? { accountId } : {};

  // meses do período (até 24 colunas)
  const months: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7) && months.length < 24; m = addMonths(`${m}-01`, 1).slice(0, 7)) months.push(m);

  const category = { select: { name: true, dreGroup: true } } as const;
  const [opening, currentBalance, paid, accrued, openSums, recent] = await Promise.all([
    balanceBefore(dateOnly(from), accountId || undefined),
    balanceBefore(dateOnly(addDays(today, 1)), accountId || undefined),
    db.financialEntry.findMany({
      where: { status: "PAID", paidOn: { gte: dateOnly(from), lte: dateOnly(to) }, ...byAccount },
      select: { kind: true, paidOn: true, paidAmountCents: true, amountCents: true, category },
    }),
    regime === "competencia"
      ? db.financialEntry.findMany({
          where: { status: { not: "CANCELED" }, dueDate: { gte: dateOnly(from), lte: dateOnly(to) }, ...byAccount },
          select: { kind: true, dueDate: true, amountCents: true, category },
        })
      : Promise.resolve([]),
    db.financialEntry.groupBy({
      by: ["kind"],
      // só o vencido e o mês atual: as cobranças dos meses seguintes inflariam o número
      where: { status: "PENDING", dueDate: { lte: dateOnly(endOfMonth(today)) }, ...byAccount },
      _sum: { amountCents: true },
    }),
    db.financialEntry.findMany({
      where: { status: "PAID", paidOn: { gte: dateOnly(from), lte: dateOnly(to) }, ...byAccount },
      orderBy: [{ paidOn: "desc" }, { updatedAt: "desc" }],
      take: 15,
      include: {
        account: { select: { name: true } },
        patient: { select: { name: true } },
        professional: { select: { name: true } },
        category: { select: { name: true } },
      },
    }),
  ]);
  const overdue = await db.financialEntry.groupBy({
    by: ["kind"],
    where: { status: "PENDING", dueDate: { lt: dateOnly(today) }, ...byAccount },
    _sum: { amountCents: true },
  });
  const sumOf = (list: { kind: string; _sum: { amountCents: number | null } }[], kind: string) =>
    list.find((g) => g.kind === kind)?._sum.amountCents ?? 0;

  // ── realizado por mês (caixa) ──
  type Move = { kind: "INCOME" | "EXPENSE"; month: string; cents: number; category: string; group: DreGroup };
  const toMove = (kind: "INCOME" | "EXPENSE", date: Date, cents: number, cat: { name: string; dreGroup: DreGroup | null } | null): Move => ({
    kind, month: dateOnlyToString(date).slice(0, 7), cents, category: cat?.name ?? "Sem categoria",
    group: cat?.dreGroup ?? (kind === "INCOME" ? "REVENUE" : "EXPENSE"),
  });
  const cash = paid.map((e) => toMove(e.kind, e.paidOn!, e.paidAmountCents ?? e.amountCents, e.category));
  const dreMoves = regime === "caixa" ? cash : accrued.map((e) => toMove(e.kind, e.dueDate, e.amountCents, e.category));

  const perMonth = months.map((m) => {
    const ms = cash.filter((c) => c.month === m);
    const inCents = ms.filter((c) => c.kind === "INCOME").reduce((s, c) => s + c.cents, 0);
    const outCents = ms.filter((c) => c.kind === "EXPENSE").reduce((s, c) => s + c.cents, 0);
    return { month: m, label: monthLabel(m).replace(/\/\d\d(\d\d)$/, "/$1"), inCents, outCents };
  });
  let running = opening;
  const balances = perMonth.map((p) => ({ label: p.label, cents: (running += p.inCents - p.outCents) }));
  const totalIn = perMonth.reduce((s, p) => s + p.inCents, 0);
  const totalOut = perMonth.reduce((s, p) => s + p.outCents, 0);

  const byCategory = (kind: "INCOME" | "EXPENSE") => {
    const map = new Map<string, number>();
    for (const c of dreMoves) if (c.kind === kind) map.set(c.category, (map.get(c.category) ?? 0) + c.cents);
    const sorted = [...map.entries()].map(([label, cents]) => ({ label, cents })).sort((a, b) => b.cents - a.cents);
    if (sorted.length <= 8) return sorted;
    const rest = sorted.slice(7).reduce((s, d) => s + d.cents, 0);
    return [...sorted.slice(0, 7), { label: "Outras", cents: rest }];
  };

  // ── DRE ── valor de cada grupo por mês: receitas somam, despesas subtraem
  const dreValue = (group: DreGroup, month?: string) =>
    dreMoves
      .filter((c) => c.group === group && (!month || c.month === month))
      .reduce((s, c) => s + (c.kind === "INCOME" ? c.cents : -c.cents), 0);
  const cols = [...months.map((m) => ({ key: m, label: monthLabel(m) })), { key: "", label: "Total" }];
  const dreRows: { label: string; values: number[]; subtotal?: boolean; group?: DreGroup }[] = [];
  const acc = cols.map(() => 0);
  for (const line of DRE_LINES) {
    const values = cols.map((c) => dreValue(line.group, c.key || undefined));
    values.forEach((v, i) => (acc[i] += v));
    dreRows.push({ label: line.label, values, group: line.group });
    if (line.subtotal) dreRows.push({ label: line.subtotal, values: [...acc], subtotal: true });
  }
  const revenueTotal = dreValue("REVENUE");
  const netTotal = acc[acc.length - 1];
  const qs = (extra: Record<string, string>) =>
    new URLSearchParams({ from, to, regime, ...(accountId ? { account: accountId } : {}), ...extra }).toString();

  return (
    <>
      <PageHeader
        title="Painel financeiro"
        actions={<FinanceLockButton />}
      />

      <FilterBar action="/financeiro/painel">
        <FilterField label="Conta">
          <select name="account" defaultValue={accountId} className="input">
            <option value="">Todas as contas</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.active ? a.name : `${a.name} (inativa)`}</option>
            ))}
          </select>
        </FilterField>
        <FilterField label="De">
          <input type="date" name="from" defaultValue={from} className="input" />
        </FilterField>
        <FilterField label="Até">
          <input type="date" name="to" defaultValue={to} className="input" />
        </FilterField>
        <FilterField label="DRE por">
          <select name="regime" defaultValue={regime} className="input">
            <option value="caixa">Caixa (data do pagamento)</option>
            <option value="competencia">Competência (vencimento)</option>
          </select>
        </FilterField>
      </FilterBar>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Stat label="Saldo atual" value={formatMoney(currentBalance)} tone={currentBalance < 0 ? "bad" : "default"} href={`/financeiro/fluxo?${qs({})}`} />
        <Stat label="Recebido no período" value={formatMoney(totalIn)} tone="good" />
        <Stat label="Pago no período" value={formatMoney(totalOut)} />
        <Stat label="Resultado do período" value={formatMoney(totalIn - totalOut)} tone={totalIn - totalOut < 0 ? "bad" : "good"} />
        <Stat
          label="A receber este mês" value={formatMoney(sumOf(openSums, "INCOME"))} href="/financeiro/receber"
          hint={sumOf(overdue, "INCOME") ? `Inclui ${formatMoney(sumOf(overdue, "INCOME"))} vencido` : "Vencidas + mês atual"}
        />
        <Stat
          label="A pagar este mês" value={formatMoney(sumOf(openSums, "EXPENSE"))} tone="warn" href="/financeiro/pagar"
          hint={sumOf(overdue, "EXPENSE") ? `Inclui ${formatMoney(sumOf(overdue, "EXPENSE"))} vencido` : "Vencidas + mês atual"}
        />
      </div>

      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Card title="Recebido × pago por mês" actions={<Legend items={[{ label: "Entradas", color: CHART_IN }, { label: "Saídas", color: CHART_OUT }]} />}>
          <InOutBars data={perMonth} />
        </Card>
        <Card title="Saldo ao fim do mês" description={`Começa com ${formatMoney(opening)} em ${formatDate(from)}`}>
          <BalanceLine data={balances} />
        </Card>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card title="Receitas por categoria" description={regime === "caixa" ? "Recebido no período" : "Por vencimento no período"}>
          <HBars data={byCategory("INCOME")} color={CHART_IN} empty="Nenhuma receita no período." />
        </Card>
        <Card title="Despesas por categoria" description={regime === "caixa" ? "Pago no período" : "Por vencimento no período"}>
          <HBars data={byCategory("EXPENSE")} color={CHART_OUT} empty="Nenhuma despesa no período." />
        </Card>
      </div>

      <Card
        title={`DRE — ${regime === "caixa" ? "regime de caixa" : "regime de competência"}`}
        description={
          regime === "caixa"
            ? "Pelo que foi efetivamente recebido e pago, na data do pagamento."
            : "Pelo vencimento das contas (abertas e pagas, sem as canceladas)."
        }
        className="mb-4"
        padded={false}
        actions={
          <Link href="/financeiro/contas" className="text-sm text-brand-700 hover:underline">Linhas das categorias</Link>
        }
      >
        <div className="table-wrap rounded-none border-0">
          <table className="table">
            <thead>
              <tr>
                <th className="min-w-72">Demonstrativo</th>
                {cols.map((c) => <th key={c.key || "total"} className="text-right">{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {dreRows.map((r) => (
                <tr key={r.label} className={clsx(r.subtotal && "bg-canvas font-semibold")}>
                  <td className={clsx(!r.subtotal && "pl-8")}>{r.label}</td>
                  {r.values.map((v, i) => (
                    <td key={cols[i].key || "total"} className={clsx("text-right tabular-nums", v < 0 && r.subtotal && "text-red-600", i === cols.length - 1 && "font-semibold")}>
                      {v === 0 && !r.subtotal ? <span className="text-muted">—</span> : formatMoney(r.group && r.group !== "REVENUE" && r.group !== "FINANCIAL" ? -v : v)}
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td className="text-muted">Margem líquida</td>
                {cols.map((c, i) => {
                  const rev = dreValue("REVENUE", c.key || undefined);
                  return (
                    <td key={c.key || "total"} className="text-right tabular-nums text-muted">
                      {rev > 0 ? `${Math.round((acc[i] / rev) * 1000) / 10}%`.replace(".", ",") : "—"}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
        {revenueTotal === 0 && netTotal === 0 && (
          <p className="px-5 py-3 text-sm text-muted">Sem lançamentos no período.</p>
        )}
      </Card>

      <Card
        title="Últimas movimentações"
        description="Pagamentos e recebimentos do período (mais recentes primeiro)"
        padded={false}
        actions={<Link href={`/financeiro/fluxo?${qs({ group: "day" })}`} className="text-sm text-brand-700 hover:underline">Fluxo de caixa</Link>}
      >
        {recent.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-muted">Nenhuma movimentação no período.</p>
        ) : (
          <div className="table-wrap rounded-none border-0">
            <table className="table">
              <thead>
                <tr>
                  <th>Data</th><th>Descrição</th><th>Paciente / favorecido</th><th>Categoria</th><th>Conta</th>
                  <th className="text-right">Valor</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((e) => {
                  const v = e.paidAmountCents ?? e.amountCents;
                  return (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap">{formatDate(e.paidOn)}</td>
                      <td>
                        <Link href={`/financeiro/${e.kind === "INCOME" ? "receber" : "pagar"}/${e.id}`} className="font-medium hover:underline">
                          {e.description}
                        </Link>
                      </td>
                      <td>{e.patient?.name ?? e.professional?.name ?? "—"}</td>
                      <td>{e.category?.name ?? "—"}</td>
                      <td>{e.account?.name ?? "—"}</td>
                      <td className={clsx("text-right tabular-nums font-medium", e.kind === "EXPENSE" && "text-red-600")}>
                        {e.kind === "EXPENSE" ? `− ${formatMoney(v)}` : formatMoney(v)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
