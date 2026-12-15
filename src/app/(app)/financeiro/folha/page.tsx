import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatMoney, centsToInput } from "@/lib/money";
import { payTypeLabels } from "@/lib/labels";
import { getAccess } from "@/lib/auth";
import { levelOf } from "@/lib/access";
import {
  computePayroll, cycleFromParam, cycleParam, dueDayOf, formatHours, getFinanceSettings, isMonthString, monthLabel,
  nextPayrollMonth, payrollDueDate, percent, periodRange, shiftMonth, type PayrollRow,
} from "@/lib/payroll";
import { formatDate } from "@/lib/dates";
import { ActionForm, FormActions, FormGrid, SubmitButton, TextField } from "@/components/ui/form-kit";
import { Badge, Card, EmptyState, PageHeader, Stat, param } from "@/components/ui/primitives";
import { PayablesTabs } from "@/components/payables-tabs";
import { MonthPicker } from "@/components/month-picker";
import { generatePayroll, saveFinanceSettings } from "./actions";

export const metadata = { title: "Folha de pagamento" };

/**
 * Folha de pagamento do mês: o que cada profissional tem a receber pelos atendimentos com o paciente presente
 * (ou pelo valor mensal), com nota 5% e INSS 11%, mais as contas avulsas do favorecido no mês.
 */
export default async function PayrollPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const raw = param(sp.month);
  const cycle = cycleFromParam(param(sp.folha));
  const clt = cycle === "DAY_5";
  const folha = cycleParam(cycle);
  const month = isMonthString(raw) ? raw : nextPayrollMonth(dueDayOf(await getFinanceSettings(), cycle));
  const access = await getAccess();
  const canEdit = levelOf(access, "FINANCEIRO") === "EDIT";

  const payroll = await computePayroll(month, undefined, cycle);
  const { rows, totals, settings, entries } = payroll;
  const { first, last } = periodRange(month, settings.periodStartDay);
  const due = payrollDueDate(month, dueDayOf(settings, cycle));
  const inssEntry = entries.find((e) => e.item === "INSS");
  const invoiceEntry = entries.find((e) => e.item === "INVOICE_TAX");
  const pending = rows.filter((r) => {
    const entry = r.netCents > 0 ? r.payEntry : r.balanceEntry;
    return r.netCents !== 0 && entry?.status !== "PAID" && entry?.amountCents !== Math.abs(r.netCents);
  }).length;

  return (
    <>
      <PageHeader
        title="Contas a pagar"
      />
      <PayablesTabs current="folha" />

      <div className="mb-4 inline-flex rounded-lg border border-line bg-white p-0.5 text-sm">
        {([["DAY_10", "Folha do dia 10"], ["DAY_5", "Folha do dia 5 (CLT)"]] as const).map(([c, label]) => (
          <Link
            key={c}
            href={`/financeiro/folha?folha=${cycleParam(c)}`}
            className={c === cycle ? "rounded-md bg-brand-700 px-3 py-1.5 font-medium text-white" : "rounded-md px-3 py-1.5 text-ink/80 hover:bg-black/5"}
          >
            {label}
          </Link>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/financeiro/folha?folha=${folha}&month=${shiftMonth(month, -1)}`} className="btn btn-outline btn-sm" aria-label="Mês anterior">
          <ChevronLeft className="size-4" />
        </Link>
        <MonthPicker month={month} basePath="/financeiro/folha" extra={`folha=${folha}`} label="Mês da folha" />
        <Link href={`/financeiro/folha?folha=${folha}&month=${shiftMonth(month, 1)}`} className="btn btn-outline btn-sm" aria-label="Próximo mês">
          <ChevronRight className="size-4" />
        </Link>
        <span className="ml-2 text-sm text-muted">
          <strong>Pagamento em {formatDate(due)}</strong>
          {clt
            ? " · CLT: valor fixo mensal"
            : <> · atendimentos com o paciente presente de {formatDate(first)} a {formatDate(last)}</>}
        </span>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Bruto dos profissionais" value={formatMoney(totals.grossCents)} />
        <Stat
          label="Nota e INSS" value={formatMoney(totals.invoiceCents + totals.inssCents)}
          hint="descontados dos profissionais"
        />
        <Stat label="Taxa dos atendimentos próprios" value={formatMoney(totals.ownFeeCents)} hint="descontada dos profissionais" />
        <Stat label="Outros pagamentos" value={formatMoney(totals.otherCents)} hint="contas avulsas no período" />
        <Stat
          label="Total a pagar" value={formatMoney(totals.totalCents)} tone="warn"
          hint={totals.owedCents ? `a receber de profissionais: ${formatMoney(totals.owedCents)}` : undefined}
        />
      </div>

      {canEdit && rows.length > 0 && (
        <Card className="mb-4">
          <ActionForm action={generatePayroll} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="month" value={month} />
            <input type="hidden" name="cycle" value={cycle} />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">
                {entries.length === 0
                  ? `As contas da folha ${monthLabel(month)} ainda não foram geradas.`
                  : pending > 0
                    ? `${pending} profissional(is) com valor diferente da conta gerada (ou sem conta).`
                    : `Contas da folha ${monthLabel(month)} em dia.`}
              </p>
              <p className="text-xs text-muted">
                Gera uma conta a pagar por profissional (valor líquido), uma de INSS e uma de nota do mês. Se os descontos
                passarem do valor, gera a conta a receber do profissional. Pode gerar de
                novo quando entrar algum atendimento: as contas em aberto são atualizadas e as pagas não mudam.
              </p>
            </div>
            <select key={month} name="professionalId" defaultValue="" className="input w-full sm:w-64" aria-label="Profissional">
              <option value="">Todos os profissionais</option>
              {rows
                .filter((r) => r.netCents !== 0 || r.payEntry || r.balanceEntry)
                .map((r) => (
                  <option key={r.professional.id} value={r.professional.id}>{r.professional.name}</option>
                ))}
            </select>
            <SubmitButton>Gerar contas a pagar</SubmitButton>
          </ActionForm>
        </Card>
      )}

      {rows.length === 0 ? (
        <EmptyState
          title="Nada na folha deste mês"
          description={clt
            ? "Entram os profissionais marcados como folha do dia 5 (CLT) em Profissionais › Financeiro, com o valor fixo mensal."
            : "Entram os profissionais da folha do dia 10 com forma de pagamento configurada (Profissionais › Financeiro) e atendimentos com o paciente presente, além das contas avulsas dos favorecidos."}
        />
      ) : (
        <div className="table-wrap table-fit">
          <table className="table">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Pagamento</th>
                <th className="text-right">Bruto</th>
                <th className="text-right">Nota ({percent(settings.invoiceRateBp)})</th>
                <th className="text-right">INSS</th>
                <th className="text-right">Taxa própria</th>
                <th className="text-right">Outros</th>
                <th className="text-right">Total a pagar</th>
                <th>Conta</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Row key={r.professional.id} r={r} first={first} last={last} />
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={2}>Total</td>
                <td className="text-right tabular-nums">{formatMoney(totals.grossCents)}</td>
                <td className="text-right tabular-nums">{formatMoney(totals.invoiceCents)}</td>
                <td className="text-right tabular-nums">{formatMoney(totals.inssCents)}</td>
                <td className="text-right tabular-nums">{formatMoney(totals.ownFeeCents)}</td>
                <td className="text-right tabular-nums">{formatMoney(totals.otherCents)}</td>
                <td className="text-right tabular-nums">{formatMoney(totals.totalCents)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {(inssEntry || invoiceEntry) && (
        <p className="mt-3 text-sm text-muted">
          Contas do mês em Contas a pagar:{" "}
          {inssEntry && (
            <Link href={`/financeiro/pagar/${inssEntry.id}`} className="text-brand-700 hover:underline">
              INSS {formatMoney(inssEntry.amountCents)} ({inssEntry.status === "PAID" ? "paga" : "em aberto"})
            </Link>
          )}
          {inssEntry && invoiceEntry && " · "}
          {invoiceEntry && (
            <Link href={`/financeiro/pagar/${invoiceEntry.id}`} className="text-brand-700 hover:underline">
              Nota {formatMoney(invoiceEntry.amountCents)} ({invoiceEntry.status === "PAID" ? "paga" : "em aberto"})
            </Link>
          )}
        </p>
      )}

      <details className="card mt-6 p-5">
        <summary className="cursor-pointer text-sm font-medium">Parâmetros da folha</summary>
        <p className="mb-4 mt-2 text-xs text-muted">
          INSS fixo de {formatMoney(settings.inssCents)} na folha do dia 10 e de {formatMoney(settings.cltInssCents)} na folha do
          dia 5 (CLT, salário mínimo), e nota de {percent(settings.invoiceRateBp)} do bruto, descontados do valor do
          profissional (quem desconta é marcado no cadastro dele). A folha de um mês junta os
          atendimentos do dia {settings.periodStartDay} do mês anterior até a véspera desse dia no mês do pagamento.
        </p>
        <ActionForm action={saveFinanceSettings}>
          <FormGrid cols={4}>
            <TextField name="inss" label="INSS da folha do dia 10 (R$)" inputMode="decimal" required defaultValue={centsToInput(settings.inssCents)} />
            <TextField name="cltInss" label="INSS da folha do dia 5 (R$)" inputMode="decimal" required defaultValue={centsToInput(settings.cltInssCents)} />
            <TextField name="invoiceRate" label="Nota (%)" type="number" min={0} max={100} required defaultValue={settings.invoiceRateBp / 100} />
            <TextField name="periodStartDay" label="Período começa no dia" type="number" min={1} max={28} required defaultValue={settings.periodStartDay} />
            <TextField name="payrollDueDay" label="Pagamento da folha do dia 10" type="number" min={1} max={31} required defaultValue={settings.payrollDueDay} />
            <TextField name="cltDueDay" label="Pagamento da folha CLT" type="number" min={1} max={31} required defaultValue={settings.cltDueDay} />
          </FormGrid>
          {canEdit && (
            <FormActions>
              <SubmitButton>Salvar parâmetros</SubmitButton>
            </FormActions>
          )}
        </ActionForm>
      </details>
    </>
  );
}

function Row({ r, first, last }: { r: PayrollRow; first: string; last: string }) {
  const p = r.professional;
  const hourly = r.payType === "HOURLY";
  const rates = r.lines.map((l) => formatMoney(l.rateCents)).join(" / ");
  const quantity = r.payType === "MONTHLY"
    ? ""
    : hourly
      ? r.lines.map((l) => formatHours(l.quantity)).join(" + ")
      : r.lines.map((l) => `${l.quantity} atend.`).join(" + ");
  const sessionsHref = `/atendimento?professionalId=${p.id}&from=${first}&to=${last}&status=COMPLETED`;
  const entry = r.payEntry ?? r.balanceEntry;
  const money = (cents: number) => (cents ? formatMoney(cents) : "—");
  return (
    <tr>
      <td>
        <Link href={`/profissionais?edit=${p.id}&aba=financeiro`} className="font-medium text-brand-800 hover:underline">
          {p.name}
        </Link>
        {(p.role ?? p.specialty) && <p className="text-xs text-muted">{p.role ?? p.specialty}</p>}
        {r.unpriced > 0 && <p className="text-xs text-amber-700">{r.unpriced} atendimento(s) sem valor definido</p>}
        {r.ownUnpriced > 0 && <p className="text-xs text-amber-700">{r.ownUnpriced} atendimento(s) próprio(s) sem taxa definida</p>}
      </td>
      <td>
        {r.payType ? payTypeLabels[r.payType] : <span className="text-muted">—</span>}
        {rates && <p className="text-xs tabular-nums text-muted">{rates}</p>}
        {r.sessions + r.ownSessions > 0 && (
          <Link href={sessionsHref} className="block text-xs text-brand-700 hover:underline">
            {[quantity || (r.sessions ? `${r.sessions} atend.` : ""), r.ownSessions ? `${r.ownSessions} próprio(s)` : ""]
              .filter(Boolean)
              .join(" · ")}
          </Link>
        )}
      </td>
      <td className="text-right tabular-nums">{money(r.grossCents)}</td>
      <td className="text-right tabular-nums">{money(r.invoiceCents)}</td>
      <td className="text-right tabular-nums">{money(r.inssCents)}</td>
      <td className="text-right tabular-nums">{money(r.ownFeeCents)}</td>
      <td className="text-right tabular-nums">
        {r.otherCents ? (
          <Link
            href={`/financeiro/pagar?party=${p.id}&from=${first}&to=${last}&status=all`}
            className="text-brand-700 hover:underline"
          >
            {formatMoney(r.otherCents)}
          </Link>
        ) : (
          "—"
        )}
      </td>
      <td className={`text-right font-semibold tabular-nums ${r.totalCents < 0 ? "text-red-600" : ""}`}>
        {formatMoney(r.totalCents)}
        {r.netCents < 0 && <p className="text-xs font-normal">a receber</p>}
      </td>
      <td>
        {entry ? (
          <Link href={`/financeiro/${r.payEntry ? "pagar" : "receber"}/${entry.id}`} className="hover:underline">
            {entry.status === "PAID" ? (
              <Badge tone="green">{r.payEntry ? "Paga" : "Recebida"}</Badge>
            ) : entry.amountCents !== Math.abs(r.netCents) ? (
              <Badge tone="amber">Desatualizada</Badge>
            ) : (
              <Badge tone="blue">{r.payEntry ? "Em aberto" : "A receber"}</Badge>
            )}
          </Link>
        ) : r.netCents !== 0 ? (
          <span className="text-xs text-muted">não gerada</span>
        ) : (
          <span className="text-muted">—</span>
        )}
      </td>
    </tr>
  );
}

export const dynamic = "force-dynamic";
