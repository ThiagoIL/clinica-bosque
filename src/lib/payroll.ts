import "server-only";
import type { PayrollItem, PayType, Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { addDays, dateOnly, endOfMonth, todayString, zoned } from "@/lib/dates";

/**
 * Folha de pagamento dos profissionais, calculada a partir dos atendimentos com o paciente presente:
 *  - por hora: duração de cada atendimento × valor da hora;
 *  - por atendimento: quantidade × valor por atendimento;
 *  - mensal: valor fixo.
 * O valor vem do serviço do atendimento (ProfessionalRate) ou, sem ele, do valor padrão do profissional.
 * INSS (quem tem marcado) = % sobre o salário-base, limitado ao bruto, e sai do valor do profissional.
 * Nota (quem emite) = % do bruto, custo da clínica: não sai do valor do profissional.
 */

export type FinanceSettingsValues = { inssBaseCents: number; inssRateBp: number; invoiceRateBp: number; payrollDueDay: number };

export const DEFAULT_FINANCE_SETTINGS: FinanceSettingsValues = {
  inssBaseCents: 162100, inssRateBp: 1100, invoiceRateBp: 500, payrollDueDay: 5,
};

export async function getFinanceSettings(): Promise<FinanceSettingsValues> {
  const s = await db.financeSettings.findUnique({ where: { id: "singleton" } });
  return s ?? DEFAULT_FINANCE_SETTINGS;
}

export const percent = (bp: number) => `${(bp / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

/** "2026-11" do mês atual; aceita só o formato AAAA-MM. */
export const currentMonth = () => todayString().slice(0, 7);
export const isMonthString = (v: string | undefined | null): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
export const monthLabel = (month: string) => `${month.slice(5)}/${month.slice(0, 4)}`;
export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Vencimento das contas da folha: o dia configurado do mês seguinte (ou o último dia, se o mês for menor). */
export function payrollDueDate(month: string, dueDay: number) {
  const next = `${shiftMonth(month, 1)}-01`;
  const last = Number(endOfMonth(next).slice(8));
  return dateOnly(`${next.slice(0, 8)}${String(Math.min(dueDay, last)).padStart(2, "0")}`);
}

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
  /** bruto - INSS */
  netCents: number;
  /** contas avulsas do favorecido com vencimento no mês (fora da folha) */
  otherCents: number;
  totalCents: number;
  /** atendimentos sem valor definido (profissional sem forma de pagamento) */
  unpriced: number;
  payEntry: { id: string; status: string; amountCents: number } | null;
};

export type Payroll = {
  month: string;
  settings: FinanceSettingsValues;
  rows: PayrollRow[];
  totals: { grossCents: number; inssCents: number; invoiceCents: number; netCents: number; otherCents: number; totalCents: number };
  /** contas da folha já geradas (INSS e nota são uma só para o mês) */
  entries: { id: string; item: PayrollItem; status: string; amountCents: number; professionalId: string | null }[];
};

export function monthRange(month: string) {
  const first = `${month}-01`;
  const last = endOfMonth(first);
  return { first, last, start: zoned(first, "00:00"), end: zoned(addDays(last, 1), "00:00") };
}

export async function computePayroll(month: string, onlyProfessionalId?: string): Promise<Payroll> {
  const settings = await getFinanceSettings();
  const { first, last, start, end } = monthRange(month);
  const byProfessional = onlyProfessionalId ? { professionalId: onlyProfessionalId } : {};

  const [appointments, professionals, others, entries] = await Promise.all([
    db.appointment.findMany({
      where: { status: "COMPLETED", startsAt: { gte: start, lt: end }, ...byProfessional },
      select: { professionalId: true, serviceId: true, startsAt: true, endsAt: true, service: { select: { name: true } } },
    }),
    db.professional.findMany({
      where: onlyProfessionalId ? { id: onlyProfessionalId } : {},
      select: {
        id: true, name: true, role: true, active: true, payType: true, payRateCents: true,
        withholdsInss: true, issuesInvoice: true, specialty: { select: { name: true } },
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
      where: { kind: "EXPENSE", payrollMonth: month, payrollItem: { not: null }, status: { not: "CANCELED" } },
      select: { id: true, payrollItem: true, status: true, amountCents: true, professionalId: true },
    }),
  ]);

  const otherOf = new Map(others.map((o) => [o.professionalId!, o._sum.amountCents ?? 0]));
  const appsOf = new Map<string, typeof appointments>();
  for (const a of appointments) appsOf.set(a.professionalId, [...(appsOf.get(a.professionalId) ?? []), a]);

  const rows: PayrollRow[] = [];
  for (const p of professionals) {
    const apps = appsOf.get(p.id) ?? [];
    const other = otherOf.get(p.id) ?? 0;
    const payEntry = entries.find((e) => e.payrollItem === "PAY" && e.professionalId === p.id) ?? null;
    const monthly = p.payType === "MONTHLY" && p.active && (p.payRateCents ?? 0) > 0;
    if (apps.length === 0 && other === 0 && !monthly && !payEntry) continue;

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

    const inss = p.withholdsInss && gross > 0
      ? Math.round((Math.min(gross, settings.inssBaseCents) * settings.inssRateBp) / 10_000)
      : 0;
    const invoice = p.issuesInvoice && gross > 0 ? Math.round((gross * settings.invoiceRateBp) / 10_000) : 0;
    const net = gross - inss;
    rows.push({
      professional: { id: p.id, name: p.name, role: p.role, specialty: p.specialty?.name ?? null, active: p.active },
      payType: p.payType,
      lines: [...lines.values()].sort((x, y) => y.rateCents - x.rateCents),
      sessions: apps.length,
      minutes,
      grossCents: gross,
      inssCents: inss,
      invoiceCents: invoice,
      netCents: net,
      otherCents: other,
      totalCents: net + other,
      unpriced,
      payEntry: payEntry ? { id: payEntry.id, status: payEntry.status, amountCents: payEntry.amountCents } : null,
    });
  }
  rows.sort((a, b) => a.professional.name.localeCompare(b.professional.name, "pt-BR"));

  type MoneyKey = "grossCents" | "inssCents" | "invoiceCents" | "netCents" | "otherCents" | "totalCents";
  const sum = (k: MoneyKey) => rows.reduce((s, r) => s + r[k], 0);
  return {
    month,
    settings,
    rows,
    totals: {
      grossCents: sum("grossCents"), inssCents: sum("inssCents"), invoiceCents: sum("invoiceCents"),
      netCents: sum("netCents"), otherCents: sum("otherCents"), totalCents: sum("totalCents"),
    },
    entries: entries.map((e) => ({ id: e.id, item: e.payrollItem!, status: e.status, amountCents: e.amountCents, professionalId: e.professionalId })),
  };
}

/** Categoria da folha (criada na primeira vez, já no grupo certo do DRE). */
export async function payrollCategory(tx: Prisma.TransactionClient, item: PayrollItem) {
  const def =
    item === "PAY"
      ? { name: "Salários e repasses", dreGroup: "SERVICE_COST" as const }
      : item === "INSS"
        ? { name: "INSS dos profissionais", dreGroup: "SERVICE_COST" as const }
        : { name: "Nota fiscal dos profissionais", dreGroup: "DEDUCTION" as const };
  const found = await tx.financialCategory.findUnique({ where: { name_kind: { name: def.name, kind: "EXPENSE" } } });
  return found ?? tx.financialCategory.create({ data: { ...def, kind: "EXPENSE" } });
}
