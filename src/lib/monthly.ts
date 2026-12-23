import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { addMonths, dateOnly, dateOnlyToString, localParts } from "@/lib/dates";

type Tx = Prisma.TransactionClient;

/** Observação das cobranças canceladas por estarem na mensalidade fixa: é por ela que voltam quando deixam de estar. */
const INCLUDED_NOTE = "Incluída na mensalidade fixa do paciente (todos os serviços).";

const monthLabel = (month: string) => `${month.slice(5)}/${month.slice(0, 4)}`;

/** Meses de calendário entre dois "AAAA-MM" (b - a). */
const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5)) - Number(a.slice(5)));

function joinNames(names: string[]) {
  const list = [...new Set(names)];
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} e ${list[list.length - 1]}`;
}

/**
 * Mensalidade fixa do paciente: lançamento em mensalidade que vale para TODOS os serviços dele (da clínica, em andamento).
 * Quando existe, os outros lançamentos do paciente estão incluídos nela e não geram cobrança própria, a não ser os
 * marcados como "cobrado à parte" (`separateFromMonthly`).
 * `excludeEngagementId` é para perguntar "e além deste lançamento?".
 */
export async function patientFixedMonthly(client: Pick<typeof db, "engagement">, patientId: string, excludeEngagementId?: string) {
  return client.engagement.findFirst({
    where: {
      patientId, billingMode: "MONTHLY", monthlyScope: "PATIENT", ownership: "CLINIC", status: "ACTIVE", unitPriceCents: { gt: 0 },
      ...(excludeEngagementId ? { id: { not: excludeEngagementId } } : {}),
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, number: true, unitPriceCents: true },
  });
}

export type MonthlySyncResult = { created: number; updated: number; removed: number };

/**
 * Mensalidade do paciente: UMA conta a receber por mês por mensalidade, não importa quantos lançamentos ele tenha nela.
 * Cada lançamento em mensalidade (da clínica, não cancelado) diz o alcance dela:
 *  - **do paciente**: uma só para todos os serviços (serviços e profissionais diferentes não cobram em dobro);
 *  - **de um serviço**: uma por serviço (dois lançamentos do mesmo serviço, ex. com profissionais diferentes, são uma só).
 * Para cada uma, refaz as contas em aberto a partir dos lançamentos e das sessões que eles têm em cada mês:
 *  - valor do mês: a maior mensalidade entre os lançamentos dela que têm sessão naquele mês;
 *  - vencimento: a partir do primeiro vencimento informado, um mês depois do outro;
 *  - o que já foi pago nunca é mexido nem cobrado de novo: mensalidades pagas (inclusive as antigas, uma por
 *    lançamento) e o que foi pago nas cobranças por sessão de antes da mensalidade (abatido dos primeiros meses);
 *  - contas em aberto que sobrarem (mês sem sessão, valor mudou, lançamento cancelado ou apagado) são removidas;
 *  - cobrança cancelada por estar incluída na mensalidade fixa volta a valer quando deixa de estar.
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
  // canceladas antes por estarem na mensalidade fixa: podem ter de voltar
  const included = await tx.financialEntry.findMany({
    where: { patientId, kind: "INCOME", status: "CANCELED", notes: INCLUDED_NOTE },
    include: {
      engagement: { select: { status: true, separateFromMonthly: true } },
      appointment: { select: { status: true, startsAt: true } },
    },
  });
  if (engagements.length === 0 && consolidated.length === 0 && included.length === 0) return result;

  const monthsOf = (e: (typeof engagements)[number]) => [...new Set(e.appointments.map((a) => localParts(a.startsAt).date.slice(0, 7)))];
  const paidAmount = (e: { paidAmountCents: number | null; amountCents: number }) => e.paidAmountCents ?? e.amountCents;
  // chave da mensalidade: "" = do paciente; o código do serviço = só daquele serviço
  const keyOf = (e: (typeof engagements)[number]) => (e.monthlyScope === "SERVICE" ? e.serviceId : "");
  const keyOfEntry = (e: { monthlyServiceId: string | null }) => e.monthlyServiceId ?? "";

  const engagementIds = engagements.map((e) => e.id);
  const legacy = engagementIds.length
    ? await tx.financialEntry.findMany({
        where: { patientId, kind: "INCOME", engagementId: { in: engagementIds }, status: { not: "CANCELED" } },
      })
    : [];
  const category = await tx.financialCategory.findFirst({ where: { name: "Atendimentos", kind: "INCOME" } });
  const patientName = engagements[0]?.patient.name ?? (await tx.patient.findUnique({ where: { id: patientId }, select: { name: true } }))?.name ?? "";

  // as mensalidades em aberto antigas (uma por lançamento) saem; a conta única do mês as substitui
  const legacyOpen = legacy.filter((x) => x.status === "PENDING" && !x.appointmentId && x.installmentNumber && /mensalidade/i.test(x.description));
  if (legacyOpen.length) {
    await tx.financialEntry.deleteMany({ where: { id: { in: legacyOpen.map((x) => x.id) } } });
    result.removed += legacyOpen.length;
  }

  // com mensalidade de todos os serviços, as mensalidades "só de um serviço" já estão incluídas nela (não geram conta),
  // a não ser as marcadas como cobradas à parte
  const charging = engagements.some((e) => keyOf(e) === "")
    ? engagements.filter((e) => keyOf(e) === "" || e.separateFromMonthly)
    : engagements;
  const keys = [...new Set(charging.map(keyOf))];
  const coveredMonths = new Set<string>();
  for (const key of keys) {
    const group = charging.filter((e) => keyOf(e) === key);

    // meses, valor e serviços de cada mês
    const amount = new Map<string, number>();
    const services = new Map<string, string[]>();
    for (const e of group) {
      for (const m of monthsOf(e)) {
        amount.set(m, Math.max(amount.get(m) ?? 0, e.unitPriceCents));
        services.set(m, [...(services.get(m) ?? []), e.service.name]);
      }
    }
    const months = [...amount.keys()].sort();
    if (key === "") months.forEach((m) => coveredMonths.add(m));

    // vencimento: ancorado no primeiro vencimento informado (o mais antigo) e no 1º mês de sessões desse lançamento
    const anchor = [...group]
      .filter((e) => e.firstDueDate && e.appointments.length > 0)
      .sort((x, y) => x.firstDueDate!.getTime() - y.firstDueDate!.getTime())[0];
    const anchorDue = anchor ? dateOnlyToString(anchor.firstDueDate!) : null;
    const anchorMonth = anchor ? monthsOf(anchor)[0] : null;
    const dueOf = (month: string) => (anchorDue && anchorMonth ? addMonths(anchorDue, monthsBetween(anchorMonth, month)) : `${month}-10`);

    // o que já foi pago
    const mine = consolidated.filter((x) => keyOfEntry(x) === key);
    const paidInMonth = new Map<string, number>();
    const addPaid = (month: string | undefined, value: number) => {
      if (month) paidInMonth.set(month, (paidInMonth.get(month) ?? 0) + value);
    };
    for (const e of mine.filter((x) => x.status === "PAID")) addPaid(e.monthlyMonth ?? undefined, paidAmount(e));
    let credit = 0;
    for (const entry of legacy) {
      const owner = group.find((x) => x.id === entry.engagementId);
      if (!owner || entry.status !== "PAID") continue;
      if (entry.appointmentId) credit += paidAmount(entry); // cobrança por sessão de antes da mensalidade
      else if (entry.installmentNumber && /mensalidade/i.test(entry.description)) addPaid(monthsOf(owner)[entry.installmentNumber - 1], paidAmount(entry));
    }

    const open = mine.filter((x) => x.status === "PENDING");
    for (const month of months) {
      const need = Math.max(0, amount.get(month)! - (paidInMonth.get(month) ?? 0));
      const used = Math.min(credit, need);
      credit -= used;
      const remaining = need - used;
      const [keep, ...extra] = open.filter((x) => x.monthlyMonth === month);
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
          data: {
            kind: "INCOME", patientId, categoryId: category?.id ?? null, description, amountCents: remaining, dueDate,
            monthlyMonth: month, monthlyServiceId: key || null,
          },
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
  }

  // os outros lançamentos do paciente estão incluídos na mensalidade dele: as contas em aberto que eles têm nos meses
  // cobrados pela mensalidade ficam canceladas (nada é apagado; o que já foi pago não muda)
  if (coveredMonths.size > 0) {
    const others = await tx.engagement.findMany({
      where: {
        patientId, ownership: "CLINIC", status: { not: "CANCELED" }, separateFromMonthly: false,
        NOT: { billingMode: "MONTHLY", monthlyScope: "PATIENT" },
      },
      select: { id: true },
    });
    if (others.length) {
      const pending = await tx.financialEntry.findMany({
        where: { patientId, kind: "INCOME", status: "PENDING", monthlyMonth: null, engagementId: { in: others.map((o) => o.id) } },
        select: { id: true, dueDate: true },
      });
      const ids = pending.filter((x) => coveredMonths.has(dateOnlyToString(x.dueDate).slice(0, 7))).map((x) => x.id);
      if (ids.length) {
        await tx.financialEntry.updateMany({
          where: { id: { in: ids } },
          data: { status: "CANCELED", notes: INCLUDED_NOTE },
        });
        result.removed += ids.length;
      }
    }
  }

  // deixou de estar incluída (cobrado à parte, ou o mês não tem mais mensalidade fixa): a cobrança volta como estava.
  // Sessão cancelada continua sem cobrança.
  for (const entry of included) {
    if (!entry.engagement || entry.engagement.status === "CANCELED" || entry.appointment?.status === "CANCELED") continue;
    const due = entry.appointment ? localParts(entry.appointment.startsAt).date : dateOnlyToString(entry.dueDate);
    if (!entry.engagement.separateFromMonthly && coveredMonths.has(due.slice(0, 7))) continue;
    await tx.financialEntry.update({ where: { id: entry.id }, data: { status: "PENDING", notes: null, dueDate: dateOnly(due) } });
    result.updated += 1;
  }

  // mensalidades que não existem mais (todos os lançamentos delas cancelados ou apagados): saem as contas em aberto
  const goneKeys = consolidated.filter((x) => x.status === "PENDING" && !keys.includes(keyOfEntry(x)));
  if (goneKeys.length) {
    await tx.financialEntry.deleteMany({ where: { id: { in: goneKeys.map((x) => x.id) } } });
    result.removed += goneKeys.length;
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
