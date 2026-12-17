import "server-only";
import type { PayrollCycle, PayrollItem, PayType, Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { addDays, dateOnly, endOfMonth, todayString, zoned } from "@/lib/dates";

/**
 * Folha de pagamento dos profissionais, identificada pelo mês do pagamento: a folha do mês M junta os atendimentos
 * com o paciente presente do dia 4 de M-1 ao dia 3 de M, e vence no dia 10 de M (dias configuráveis).
 *
 * Atendimentos DA CLÍNICA geram o bruto do profissional:
 *  - por hora: duração × valor da hora;  - por atendimento: quantidade × valor;  - mensal: valor fixo.
 *  O valor vem do serviço do atendimento (ProfessionalRate) ou, sem ele, do valor padrão do profissional.
 * Descontos do bruto: nota (% do bruto, de quem emite) e INSS (valor fixo, de quem tem marcado; a folha do dia 5 tem
 * o seu próprio INSS, do salário mínimo).
 * Atendimentos DO PROFISSIONAL: ele deve à clínica um valor fixo por atendimento ou um percentual do valor do
 * paciente, também descontado. Se os descontos passarem do bruto, o saldo vira conta a receber.
 */

export type FinanceSettingsValues = {
  /** INSS da folha do dia 10 */
  inssCents: number;
  /** INSS da folha do dia 5 (CLT, base no salário mínimo) */
  cltInssCents: number;
  invoiceRateBp: number; periodStartDay: number; payrollDueDay: number; cltDueDay: number;
};

export const DEFAULT_FINANCE_SETTINGS: FinanceSettingsValues = {
  inssCents: 17831, cltInssCents: 12158, invoiceRateBp: 500, periodStartDay: 4, payrollDueDay: 10, cltDueDay: 5,
};

/** As duas folhas: a do dia 10 (atendimentos) e a do dia 5 (CLT, valor fixo mensal). */
export const PAYROLL_CYCLES: PayrollCycle[] = ["DAY_10", "DAY_5"];
export const isPayrollCycle = (v: string | undefined | null): v is PayrollCycle => v === "DAY_10" || v === "DAY_5";
/** Valor do parâmetro `folha` na URL: 10 ou 5. */
export const cycleParam = (c: PayrollCycle) => (c === "DAY_5" ? "5" : "10");
export const cycleFromParam = (v: string | undefined | null): PayrollCycle => (v === "5" ? "DAY_5" : "DAY_10");
export const dueDayOf = (s: FinanceSettingsValues, c: PayrollCycle) => (c === "DAY_5" ? s.cltDueDay : s.payrollDueDay);

export async function getFinanceSettings(): Promise<FinanceSettingsValues> {
  const s = await db.financeSettings.findUnique({ where: { id: "singleton" } });
  return s ?? DEFAULT_FINANCE_SETTINGS;
}

export const percent = (bp: number) => `${(bp / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

/** Aceita só o formato AAAA-MM. */
export const isMonthString = (v: string | undefined | null): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
export const monthLabel = (month: string) => `${month.slice(5)}/${month.slice(0, 4)}`;
export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Folha que será paga a seguir: a deste mês até o dia do pagamento, depois a do mês que vem. */
export function nextPayrollMonth(dueDay: number) {
  const today = todayString();
  return Number(today.slice(8)) <= dueDay ? today.slice(0, 7) : shiftMonth(today.slice(0, 7), 1);
}

/** Folha que está acumulando os atendimentos de hoje. */
export function openPayrollMonth(startDay: number) {
  const today = todayString();
  return Number(today.slice(8)) >= startDay ? shiftMonth(today.slice(0, 7), 1) : today.slice(0, 7);
}

const dayOf = (month: string, day: number) => {
  const last = Number(endOfMonth(`${month}-01`).slice(8));
  return `${month}-${String(Math.min(day, last)).padStart(2, "0")}`;
};

/** Período dos atendimentos da folha do mês (padrão: 04 do mês anterior a 03 do mês). */
export function periodRange(month: string, startDay: number) {
  const first = dayOf(shiftMonth(month, -1), startDay);
  const last = addDays(dayOf(month, startDay), -1);
  return { first, last, start: zoned(first, "00:00"), end: zoned(addDays(last, 1), "00:00") };
}

/** Vencimento das contas da folha: o dia configurado do mês dela. */
export const payrollDueDate = (month: string, dueDay: number) => dateOnly(dayOf(month, dueDay));

/** "38h30" / "43h" a partir de minutos. */
export function formatHours(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes - h * 60);
  return m ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
}

export type PayLine = { rateCents: number; quantity: number; amountCents: number; serviceName: string | null };

export type PayrollRow = {
  professional: { id: string; name: string; role: string | null; specialty: string | null; active: boolean };
  payType: PayType | null;
  /** quantidade × valor (minutos, para hora; atendimentos, para por atendimento) agrupada por valor */
  lines: PayLine[];
  sessions: number;
  minutes: number;
  grossCents: number;
  inssCents: number;
  invoiceCents: number;
  /** atendimentos próprios do período e a taxa devida à clínica por eles */
  ownSessions: number;
  ownFeeCents: number;
  /** atendimentos próprios sem taxa definida no cadastro */
  ownUnpriced: number;
  /** bruto - nota - INSS - taxa dos próprios (negativo: o profissional deve à clínica) */
  netCents: number;
  /** contas avulsas do favorecido com vencimento no período (fora da folha) */
  otherCents: number;
  totalCents: number;
  /** atendimentos sem valor definido (profissional sem forma de pagamento) */
  unpriced: number;
  payEntry: { id: string; status: string; amountCents: number } | null;
  /** conta a receber do saldo negativo */
  balanceEntry: { id: string; status: string; amountCents: number } | null;
};

export type Payroll = {
  month: string;
  cycle: PayrollCycle;
  settings: FinanceSettingsValues;
  rows: PayrollRow[];
  /** totalCents soma o que a clínica paga; owedCents, o que os profissionais devem a ela */
  totals: {
    grossCents: number; inssCents: number; invoiceCents: number; ownFeeCents: number; otherCents: number;
    totalCents: number; owedCents: number;
  };
  /** contas da folha já geradas (INSS e nota são uma só para o mês) */
  entries: { id: string; item: PayrollItem; status: string; amountCents: number; professionalId: string | null }[];
};

export async function computePayroll(month: string, onlyProfessionalId?: string, cycle: PayrollCycle = "DAY_10"): Promise<Payroll> {
  const settings = await getFinanceSettings();
  const { first, last, start, end } = periodRange(month, settings.periodStartDay);
  const byProfessional = onlyProfessionalId ? { professionalId: onlyProfessionalId } : {};

  const [appointments, professionals, others, entries] = await Promise.all([
    db.appointment.findMany({
      where: { status: "COMPLETED", startsAt: { gte: start, lt: end }, ...byProfessional },
      select: {
        professionalId: true, serviceId: true, startsAt: true, endsAt: true, priceCents: true,
        service: { select: { name: true } }, engagement: { select: { ownership: true } },
      },
    }),
    db.professional.findMany({
      where: { payrollCycle: cycle, ...(onlyProfessionalId ? { id: onlyProfessionalId } : {}) },
      select: {
        id: true, name: true, role: true, active: true, payType: true, payRateCents: true,
        withholdsInss: true, issuesInvoice: true, ownFeeType: true, ownFeeCents: true, ownFeeBp: true,
        specialty: { select: { name: true } },
        rates: { select: { serviceId: true, rateCents: true } },
      },
    }),
    db.financialEntry.groupBy({
      by: ["professionalId"],
      where: {
        kind: "EXPENSE", payrollItem: null, status: { not: "CANCELED" }, professionalId: { not: null },
        dueDate: { gte: dateOnly(first), lte: dateOnly(last) }, ...byProfessional,
      },
      _sum: { amountCents: true },
    }),
    db.financialEntry.findMany({
      where: { payrollMonth: month, payrollCycle: cycle, payrollItem: { not: null }, status: { not: "CANCELED" } },
      select: { id: true, payrollItem: true, status: true, amountCents: true, professionalId: true },
    }),
  ]);

  const otherOf = new Map(others.map((o) => [o.professionalId!, o._sum.amountCents ?? 0]));
  const appsOf = new Map<string, typeof appointments>();
  for (const a of appointments) appsOf.set(a.professionalId, [...(appsOf.get(a.professionalId) ?? []), a]);

  const rows: PayrollRow[] = [];
  for (const p of professionals) {
    const all = appsOf.get(p.id) ?? [];
    const apps = all.filter((a) => a.engagement?.ownership !== "PROFESSIONAL");
    const ownApps = all.filter((a) => a.engagement?.ownership === "PROFESSIONAL");
    const other = otherOf.get(p.id) ?? 0;
    const entryOf = (item: PayrollItem) => {
      const e = entries.find((x) => x.payrollItem === item && x.professionalId === p.id);
      return e ? { id: e.id, status: e.status, amountCents: e.amountCents } : null;
    };
    const payEntry = entryOf("PAY");
    const balanceEntry = entryOf("OWN_FEE");
    const monthly = p.payType === "MONTHLY" && p.active && (p.payRateCents ?? 0) > 0;
    if (all.length === 0 && other === 0 && !monthly && !payEntry && !balanceEntry) continue;

    const rateOf = new Map(p.rates.map((r) => [r.serviceId, r.rateCents]));
    const lines = new Map<string, PayLine>();
    let minutes = 0;
    let unpriced = 0;
    let gross = 0;
    for (const a of apps) {
      const duration = Math.round((a.endsAt.getTime() - a.startsAt.getTime()) / 60_000);
      minutes += duration;
      if (!p.payType || p.payType === "MONTHLY") continue;
      const rate = (a.serviceId ? rateOf.get(a.serviceId) : undefined) ?? p.payRateCents ?? 0;
      if (!rate) {
        unpriced += 1;
        continue;
      }
      const amount = p.payType === "HOURLY" ? Math.round((duration * rate) / 60) : rate;
      const fromService = a.serviceId && rateOf.has(a.serviceId);
      const key = `${rate}|${fromService ? a.service?.name : ""}`;
      const line = lines.get(key) ?? { rateCents: rate, quantity: 0, amountCents: 0, serviceName: fromService ? (a.service?.name ?? null) : null };
      line.quantity += p.payType === "HOURLY" ? duration : 1;
      line.amountCents += amount;
      lines.set(key, line);
      gross += amount;
    }
    if (monthly) {
      gross = p.payRateCents!;
      lines.set("monthly", { rateCents: gross, quantity: 1, amountCents: gross, serviceName: null });
    }
    if (!p.payType && apps.length > 0) unpriced = apps.length;

    // a folha do dia 5 (CLT) tem o seu próprio INSS, sobre o salário mínimo
    const inss = p.withholdsInss && gross > 0 ? (cycle === "DAY_5" ? settings.cltInssCents : settings.inssCents) : 0;
    // nota só existe na folha do dia 10 (o CLT do dia 5 não emite)
    const invoice = cycle !== "DAY_5" && p.issuesInvoice && gross > 0 ? Math.round((gross * settings.invoiceRateBp) / 10_000) : 0;

    const hasOwnFee = p.ownFeeType === "FIXED" ? !!p.ownFeeCents : p.ownFeeType === "PERCENT" ? !!p.ownFeeBp : false;
    const ownFee = !hasOwnFee
      ? 0
      : ownApps.reduce(
          (sum, a) => sum + (p.ownFeeType === "FIXED" ? p.ownFeeCents! : Math.round((a.priceCents * p.ownFeeBp!) / 10_000)),
          0,
        );
    const net = gross - invoice - inss - ownFee;
    rows.push({
      professional: { id: p.id, name: p.name, role: p.role, specialty: p.specialty?.name ?? null, active: p.active },
      payType: p.payType,
      lines: [...lines.values()].sort((x, y) => y.rateCents - x.rateCents),
      sessions: apps.length,
      minutes,
      grossCents: gross,
      inssCents: inss,
      invoiceCents: invoice,
      ownSessions: ownApps.length,
      ownFeeCents: ownFee,
      ownUnpriced: hasOwnFee ? 0 : ownApps.length,
      netCents: net,
      otherCents: other,
      totalCents: net + other,
      balanceEntry,
      unpriced,
      payEntry,
    });
  }
  rows.sort((a, b) => a.professional.name.localeCompare(b.professional.name, "pt-BR"));

  type MoneyKey = "grossCents" | "inssCents" | "invoiceCents" | "ownFeeCents" | "otherCents";
  const sum = (k: MoneyKey) => rows.reduce((s, r) => s + r[k], 0);
  return {
    month,
    cycle,
    settings,
    rows,
    totals: {
      grossCents: sum("grossCents"), inssCents: sum("inssCents"), invoiceCents: sum("invoiceCents"),
      ownFeeCents: sum("ownFeeCents"), otherCents: sum("otherCents"),
      totalCents: rows.reduce((s, r) => s + Math.max(0, r.netCents) + r.otherCents, 0),
      owedCents: rows.reduce((s, r) => s + Math.max(0, -r.netCents), 0),
    },
    entries: entries.map((e) => ({ id: e.id, item: e.payrollItem!, status: e.status, amountCents: e.amountCents, professionalId: e.professionalId })),
  };
}

/** Categoria da folha (criada na primeira vez, já no grupo certo do DRE). */
export async function payrollCategory(tx: Prisma.TransactionClient, item: PayrollItem) {
  if (item === "OWN_FEE") {
    const name = "Taxa de atendimentos próprios";
    const found = await tx.financialCategory.findUnique({ where: { name_kind: { name, kind: "INCOME" } } });
    return found ?? tx.financialCategory.create({ data: { name, kind: "INCOME", dreGroup: "REVENUE" } });
  }
  const def =
    item === "PAY"
      ? { name: "Salários e repasses", dreGroup: "SERVICE_COST" as const }
      : item === "INSS"
        ? { name: "INSS dos profissionais", dreGroup: "SERVICE_COST" as const }
        : { name: "Nota fiscal dos profissionais", dreGroup: "DEDUCTION" as const };
  const found = await tx.financialCategory.findUnique({ where: { name_kind: { name: def.name, kind: "EXPENSE" } } });
  return found ?? tx.financialCategory.create({ data: { ...def, kind: "EXPENSE" } });
}
