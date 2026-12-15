import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { addMonths, dateOnly, dateOnlyToString, localParts } from "@/lib/dates";

type Tx = Prisma.TransactionClient;

const monthLabel = (month: string) => `${month.slice(5)}/${month.slice(0, 4)}`;

/** Meses de calendário entre dois "AAAA-MM" (b - a). */
const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5)) - Number(a.slice(5)));

function joinNames(names: string[]) {
  const list = [...new Set(names)];
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} e ${list[list.length - 1]}`;
}

export type MonthlySyncResult = { created: number; updated: number; removed: number };

/**
 * Mensalidade do paciente: UMA conta a receber por mês, não importa quantos lançamentos em mensalidade ele tenha
 * (serviços diferentes, profissionais diferentes). Refaz as contas em aberto do paciente a partir dos lançamentos
 * em mensalidade (da clínica, não cancelados) e das sessões que eles têm em cada mês:
 *  - valor do mês: a maior mensalidade entre os lançamentos que têm sessão naquele mês (a mensalidade é do paciente;
 *    cada lançamento repete o mesmo valor, então não soma em dobro);
 *  - vencimento: a partir do primeiro vencimento informado, um mês depois do outro;
 *  - o que já foi pago nunca é mexido nem cobrado de novo: mensalidades pagas (inclusive as antigas, uma por
 *    lançamento) e o que foi pago nas cobranças por sessão de antes da mensalidade (abatido dos primeiros meses);
 *  - contas em aberto que sobrarem (mês sem sessão, valor mudou, lançamento cancelado ou apagado) são removidas.
 * Seguro de repetir: sem nada para mudar, não muda nada. Chamar dentro da transação que alterou o lançamento.
 */
export async function syncPatientMonthly(tx: Tx, patientId: string): Promise<MonthlySyncResult> {
  const result: MonthlySyncResult = { created: 0, updated: 0, removed: 0 };

  const engagements = await tx.engagement.findMany({
    where: { patientId, billingMode: "MONTHLY", ownership: "CLINIC", status: { not: "CANCELED" } },
    orderBy: { createdAt: "asc" },
    include: {
      service: { select: { name: true } },
      patient: { select: { name: true } },
      appointments: { where: { status: { not: "CANCELED" } }, select: { startsAt: true }, orderBy: { startsAt: "asc" } },
    },
  });
  const consolidated = await tx.financialEntry.findMany({
    where: { patientId, kind: "INCOME", monthlyMonth: { not: null }, status: { not: "CANCELED" } },
    orderBy: { createdAt: "asc" },
  });
  if (engagements.length === 0 && consolidated.length === 0) return result;

  // ── meses, valor e serviços de cada mês
  const monthsOf = (e: (typeof engagements)[number]) => [...new Set(e.appointments.map((a) => localParts(a.startsAt).date.slice(0, 7)))];
  const amount = new Map<string, number>();
  const services = new Map<string, string[]>();
  for (const e of engagements) {
    for (const m of monthsOf(e)) {
      amount.set(m, Math.max(amount.get(m) ?? 0, e.unitPriceCents));
      services.set(m, [...(services.get(m) ?? []), e.service.name]);
    }
  }
  const months = [...amount.keys()].sort();

  // ── vencimento: ancorado no primeiro vencimento informado (o mais antigo) e no 1º mês de sessões desse lançamento
  const anchorEngagement = [...engagements]
    .filter((e) => e.firstDueDate && e.appointments.length > 0)
    .sort((x, y) => x.firstDueDate!.getTime() - y.firstDueDate!.getTime())[0];
  const anchorDue = anchorEngagement ? dateOnlyToString(anchorEngagement.firstDueDate!) : null;
  const anchorMonth = anchorEngagement ? monthsOf(anchorEngagement)[0] : null;
  const dueOf = (month: string) => {
    if (anchorDue && anchorMonth) return addMonths(anchorDue, monthsBetween(anchorMonth, month));
    return `${month}-10`;
  };

  // ── o que já foi pago
  const engagementIds = engagements.map((e) => e.id);
  const legacy = engagementIds.length
    ? await tx.financialEntry.findMany({
        where: { patientId, kind: "INCOME", engagementId: { in: engagementIds }, status: { not: "CANCELED" } },
      })
    : [];
  const paidAmount = (e: { paidAmountCents: number | null; amountCents: number }) => e.paidAmountCents ?? e.amountCents;
  const paidInMonth = new Map<string, number>();
  const addPaid = (month: string | undefined, value: number) => {
    if (month) paidInMonth.set(month, (paidInMonth.get(month) ?? 0) + value);
  };
  for (const e of consolidated.filter((x) => x.status === "PAID")) addPaid(e.monthlyMonth ?? undefined, paidAmount(e));
  let credit = 0;
  for (const entry of legacy) {
    if (entry.status !== "PAID") continue;
    if (entry.appointmentId) {
      credit += paidAmount(entry); // cobrança por sessão de antes da mensalidade
    } else if (entry.installmentNumber && /mensalidade/i.test(entry.description)) {
      const owner = engagements.find((x) => x.id === entry.engagementId);
      addPaid(owner ? monthsOf(owner)[entry.installmentNumber - 1] : undefined, paidAmount(entry));
    }
  }

  // ── as mensalidades em aberto antigas (uma por lançamento) saem; a conta única do mês as substitui
  const legacyOpen = legacy.filter((x) => x.status === "PENDING" && !x.appointmentId && x.installmentNumber && /mensalidade/i.test(x.description));
  if (legacyOpen.length) {
    await tx.financialEntry.deleteMany({ where: { id: { in: legacyOpen.map((x) => x.id) } } });
    result.removed += legacyOpen.length;
  }

  const category = await tx.financialCategory.findFirst({ where: { name: "Atendimentos", kind: "INCOME" } });
  const patientName = engagements[0]?.patient.name ?? (await tx.patient.findUnique({ where: { id: patientId }, select: { name: true } }))?.name ?? "";
  const open = consolidated.filter((x) => x.status === "PENDING");

  for (const month of months) {
    const total = amount.get(month)!;
    const need = Math.max(0, total - (paidInMonth.get(month) ?? 0));
    const used = Math.min(credit, need);
    credit -= used;
    const remaining = need - used;
    const mine = open.filter((x) => x.monthlyMonth === month);
    const [keep, ...extra] = mine;
    if (extra.length) {
      await tx.financialEntry.deleteMany({ where: { id: { in: extra.map((x) => x.id) } } });
      result.removed += extra.length;
    }
    if (remaining <= 0) {
      if (keep) {
        await tx.financialEntry.delete({ where: { id: keep.id } });
        result.removed += 1;
      }
      continue;
    }
    const names = joinNames(services.get(month) ?? []);
    const description = `Mensalidade ${monthLabel(month)} — ${patientName}${names ? ` (${names})` : ""}`;
    const dueDate = dateOnly(dueOf(month));
    if (keep) {
      if (keep.amountCents !== remaining || keep.description !== description || keep.dueDate.getTime() !== dueDate.getTime()) {
        await tx.financialEntry.update({ where: { id: keep.id }, data: { amountCents: remaining, description, dueDate } });
        result.updated += 1;
      }
    } else {
      await tx.financialEntry.create({
        data: { kind: "INCOME", patientId, categoryId: category?.id ?? null, description, amountCents: remaining, dueDate, monthlyMonth: month },
      });
      result.created += 1;
    }
  }

  // meses que não têm mais mensalidade (sem sessão, lançamento cancelado ou apagado): sai a conta em aberto
  const gone = open.filter((x) => !months.includes(x.monthlyMonth!));
  if (gone.length) {
    await tx.financialEntry.deleteMany({ where: { id: { in: gone.map((x) => x.id) } } });
    result.removed += gone.length;
  }
  return result;
}

/**
 * Ao iniciar o sistema: junta, para todos os pacientes com mensalidade, as contas em aberto que antes eram uma por
 * lançamento em uma só por mês. Repetir não muda nada.
 */
export async function consolidateAllMonthly() {
  const patients = await db.engagement.findMany({
    where: { billingMode: "MONTHLY", ownership: "CLINIC", status: { not: "CANCELED" } },
    distinct: ["patientId"],
    select: { patientId: true },
  });
  let touched = 0;
  for (const { patientId } of patients) {
    const r = await db.$transaction((tx) => syncPatientMonthly(tx, patientId));
    if (r.created || r.updated || r.removed) touched += 1;
  }
  if (touched) console.log(`[mensalidades] ${touched} paciente(s) com as contas do mês reorganizadas (uma por mês).`);
}
