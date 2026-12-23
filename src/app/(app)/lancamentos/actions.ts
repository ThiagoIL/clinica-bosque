"use server";

import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { runAction } from "@/lib/action";
import { assertOwnProfessional } from "@/lib/scope";
import {
  MAX_OCCURRENCES, addMinutes, addMonths, dateOnly, dateOnlyToString, endOfMonth, isDateString, localParts, occurrenceDates, zoned,
} from "@/lib/dates";
import { formatMoney, splitCents } from "@/lib/money";
import { checkSchedule } from "@/lib/scheduling";
import { patientFixedMonthly, syncPatientMonthly } from "@/lib/monthly";
import {
  NeedsConfirmation, UserError, checkbox, dateField, integer, money, optional, optionalDate, optionalId, optionalMoney, parseForm,
  requiredEnum, selectId, timeField, type FormState,
} from "@/lib/form";

const createSchema = z.object({
  patientId: selectId("o paciente"),
  /** plano deste lançamento (vem preenchido com o do paciente) */
  healthPlanId: optionalId(),
  professionalId: selectId("o profissional"),
  serviceId: selectId("o serviço"),
  kind: requiredEnum(["CONSULTATION", "RETURN", "SESSION"], "Tipo do atendimento"),
  aba: checkbox(),
  ownership: requiredEnum(["CLINIC", "PROFESSIONAL"], "De quem é o atendimento"),
  exclusive: checkbox(),
  isGroup: checkbox(),
  /** Agenda de onde veio o "Novo lançamento": ao salvar, volta para ela (só endereços da agenda). */
  voltar: z.string().max(600).optional(),
  unitPrice: money("Valor unitário", { allowZero: true }),
  discount: optionalMoney(),
  recurrence: requiredEnum(["NONE", "DAILY", "WEEKLY", "BIWEEKLY", "MONTHLY"], "Repetição"),
  weekdays: z.string().optional(),
  repeatEnd: z.enum(["COUNT", "UNTIL_DATE", "UNTIL_MONTH"]).optional().default("COUNT"),
  quantity: z.string().optional(),
  untilDate: optionalDate("Data final"),
  untilMonth: z
    .string()
    .optional()
    .transform((v) => v || null)
    .refine((v) => v === null || /^\d{4}-(0[1-9]|1[0-2])$/.test(v), "Mês inválido"),
  startDate: dateField("Data"),
  startTime: timeField("Horário"),
  durationMinutes: integer("Duração", 5, 600),
  /** atendimento próprio não gera cobrança (o campo nem aparece) */
  billingMode: z.enum(["PER_SESSION", "SINGLE", "INSTALLMENTS"]).optional().default("PER_SESSION"),
  installments: z
    .string()
    .optional()
    .transform((v) => Math.min(60, Math.max(1, Number(v) || 1))),
  firstDueDate: optionalDate("Primeiro vencimento"),
  /** paciente com mensalidade fixa: este serviço é cobrado à parte dela */
  separateFromMonthly: checkbox(),
  notes: optional(1000),
});

export async function createEngagement(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(createSchema, formData);
  if (parsed.state) return parsed.state;
  const d = parsed.data;

  return runAction("LANCAMENTOS", formData, async (user) => {
    await assertOwnProfessional(user.id, d.professionalId);
    // ── datas das sessões ──
    const weekdays = [...new Set((d.weekdays ?? "").split(",").filter(Boolean).map(Number))].filter(
      (n) => Number.isInteger(n) && n >= 0 && n <= 6,
    );
    let until: string | null = null;
    let dates: string[];
    if (d.recurrence === "NONE") {
      dates = [d.startDate];
    } else if (d.repeatEnd === "COUNT") {
      const count = Number(d.quantity);
      if (!Number.isInteger(count) || count < 1 || count > MAX_OCCURRENCES) {
        throw new UserError(`Informe a quantidade de sessões (de 1 a ${MAX_OCCURRENCES}).`, { quantity: "Quantidade inválida" });
      }
      dates = occurrenceDates(d.startDate, d.recurrence, { count, weekdays });
    } else {
      until = d.repeatEnd === "UNTIL_DATE" ? d.untilDate : d.untilMonth ? endOfMonth(`${d.untilMonth}-01`) : null;
      if (!until || !isDateString(until)) {
        throw new UserError("Informe até quando as sessões se repetem.", {
          [d.repeatEnd === "UNTIL_DATE" ? "untilDate" : "untilMonth"]: "Obrigatório",
        });
      }
      if (until < d.startDate) {
        throw new UserError("O término deve ser depois da data da primeira sessão.", {
          [d.repeatEnd === "UNTIL_DATE" ? "untilDate" : "untilMonth"]: "Anterior ao início",
        });
      }
      dates = occurrenceDates(d.startDate, d.recurrence, { until, weekdays });
    }
    if (dates.length === 0) throw new UserError("Nenhuma sessão foi gerada com os dados informados.");
    if (dates.length >= MAX_OCCURRENCES && d.repeatEnd !== "COUNT") {
      throw new UserError(`O período gera sessões demais (máximo de ${MAX_OCCURRENCES} por lançamento). Reduza o período.`);
    }
    const quantity = dates.length;

    // ── valores ──
    const own = d.ownership === "PROFESSIONAL";
    // paciente com mensalidade fixa (todos os serviços): este lançamento está incluído nela e não gera cobrança,
    // a não ser que seja marcado para cobrar à parte
    const fixed = own ? null : await patientFixedMonthly(db, d.patientId);
    const separate = !!fixed && d.separateFromMonthly;
    const covered = !!fixed && !separate;
    const billingMode = own || covered ? ("PER_SESSION" as const) : d.billingMode;
    const unitPrice = covered ? 0 : d.unitPrice;
    const gross = quantity * unitPrice;
    const discount = covered ? 0 : (d.discount ?? 0);
    if (discount > gross) {
      throw new UserError("O desconto não pode ser maior que o valor total.", { discount: "Maior que o total" });
    }
    const total = gross - discount;

    const [patient, professional, service] = await Promise.all([
      db.patient.findUnique({ where: { id: d.patientId } }),
      db.professional.findUnique({ where: { id: d.professionalId } }),
      db.service.findUnique({ where: { id: d.serviceId } }),
    ]);
    if (!patient || !professional || !service) throw new UserError("Paciente, profissional ou serviço não encontrado.");
    if (!patient.active) throw new UserError("Este paciente está inativo.", { patientId: "Paciente inativo" });
    if (!professional.active) throw new UserError("Este profissional está inativo.", { professionalId: "Profissional inativo" });
    if (!professional.attends) throw new UserError("Este cadastro não atende pacientes.", { professionalId: "Não atende pacientes" });

    if (d.healthPlanId && !(await db.healthPlan.findUnique({ where: { id: d.healthPlanId }, select: { id: true } }))) {
      throw new UserError("Plano de saúde não encontrado.", { healthPlanId: "Plano inválido" });
    }

    const slots = dates.map((date) => {
      const startsAt = zoned(date, d.startTime);
      return { date, startsAt, endsAt: addMinutes(startsAt, d.durationMinutes) };
    });

    const created = await db.$transaction(async (tx) => {
      await checkSchedule(tx, {
        patient: { id: patient.id, name: patient.name },
        professional: { id: professional.id, name: professional.name },
        slots,
        confirmed: formData.get("confirmOverlap") === "1",
        willBlock: d.exclusive,
        group: d.isGroup,
      });

      const engagement = await tx.engagement.create({
        data: {
          patientId: patient.id,
          professionalId: professional.id,
          serviceId: service.id,
          healthPlanId: d.healthPlanId ?? patient.healthPlanId,
          kind: d.kind,
          aba: d.aba,
          ownership: d.ownership,
          quantity,
          unitPriceCents: unitPrice,
          discountCents: discount,
          totalCents: total,
          separateFromMonthly: separate,
          recurrence: d.recurrence,
          weekdays: d.recurrence === "MONTHLY" || d.recurrence === "NONE" ? [] : weekdays,
          repeatEnd: d.recurrence === "NONE" ? "COUNT" : d.repeatEnd,
          untilDate: until ? dateOnly(until) : null,
          durationMinutes: d.durationMinutes,
          billingMode,
          installments: billingMode === "INSTALLMENTS" ? d.installments : 1,
          firstDueDate: billingMode === "PER_SESSION" ? null : dateOnly(d.firstDueDate ?? d.startDate),
          notes: d.notes,
        },
      });

      const shares = splitCents(total, quantity);
      const appointments = await tx.appointment.createManyAndReturn({
        data: slots.map((s, i) => ({
          engagementId: engagement.id,
          sequence: i + 1,
          patientId: patient.id,
          professionalId: professional.id,
          serviceId: service.id,
          startsAt: s.startsAt,
          endsAt: s.endsAt,
          priceCents: shares[i],
          exclusive: d.exclusive,
          isGroup: d.isGroup,
        })),
        select: { id: true, sequence: true, startsAt: true },
      });
      appointments.sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));

      // atendimento do próprio profissional: o paciente paga a ele, a clínica não gera cobrança
      if (total > 0 && !own) {
        const category = await tx.financialCategory.findFirst({ where: { name: "Atendimentos", kind: "INCOME" } });
        const common = {
          kind: "INCOME" as const,
          patientId: patient.id,
          engagementId: engagement.id,
          categoryId: category?.id ?? null,
        };

        if (billingMode === "PER_SESSION") {
          await tx.financialEntry.createMany({
            data: appointments.map((a, i) => ({
              ...common,
              description:
                quantity > 1
                  ? `${service.name} — sessão ${i + 1}/${quantity} — ${patient.name}`
                  : `${service.name} — ${patient.name}`,
              amountCents: shares[i],
              dueDate: dateOnly(localParts(a.startsAt).date),
              appointmentId: a.id,
            })),
          });
        } else if (billingMode === "SINGLE") {
          await tx.financialEntry.create({
            data: {
              ...common,
              description: `${service.name} — pacote de ${quantity} sessão(ões) — ${patient.name}`,
              amountCents: total,
              dueDate: dateOnly(d.firstDueDate ?? d.startDate),
            },
          });
        } else {
          const parts = splitCents(total, d.installments);
          const first = d.firstDueDate ?? d.startDate;
          await tx.financialEntry.createMany({
            data: parts.map((amountCents, i) => ({
              ...common,
              description: `${service.name} — ${patient.name} (${i + 1}/${d.installments})`,
              amountCents,
              dueDate: dateOnly(addMonths(first, i)),
              installmentNumber: i + 1,
              installmentTotal: d.installments,
            })),
          });
        }
      }
      return { id: engagement.id, number: engagement.number };
    });

    // lançou pela agenda: volta para ela (com os mesmos filtros) para já lançar o próximo, avisando o que foi criado
    if (d.voltar && /^\/agenda(\?|$)/.test(d.voltar) && !d.voltar.includes("\\")) {
      return { redirectTo: `${d.voltar}${d.voltar.includes("?") ? "&" : "?"}criado=${created.number}` };
    }
    return { redirectTo: `/lancamentos/${created.id}` };
  });
}

// ───────────────────────── edição ─────────────────────────

const updateSchema = z.object({
  id: selectId("o lançamento"),
  professionalId: selectId("o profissional"),
  serviceId: selectId("o serviço"),
  kind: requiredEnum(["CONSULTATION", "RETURN", "SESSION"], "Tipo do atendimento"),
  aba: checkbox(),
  exclusive: checkbox(),
  /** Como o "bloquear horário" estava ao abrir a tela: só muda os atendimentos se o usuário mexer. */
  exclusiveInitial: z.enum(["1", "0"]).optional().default("0"),
  isGroup: checkbox(),
  isGroupInitial: z.enum(["1", "0"]).optional().default("0"),
  unitPrice: optionalMoney(),
  discount: optionalMoney(),
  /** ABA: mensalidade e primeiro vencimento */
  monthly: optionalMoney(),
  /** a mensalidade é única do paciente (todos os serviços) ou só deste serviço */
  monthlyScope: z.enum(["PATIENT", "SERVICE"]).optional().default("PATIENT"),
  firstDueDate: optionalDate("Primeiro vencimento"),
  notes: optional(1000),
});

/**
 * Edita um lançamento. Profissional e serviço valem para os atendimentos futuros em aberto
 * (com nova checagem de conflito). Valor e desconto são recalculados nas cobranças por sessão
 * ainda não pagas; cobranças já pagas nunca são alteradas.
 */
export async function updateEngagement(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(updateSchema, formData);
  if (parsed.state) return parsed.state;
  const d = parsed.data;

  return runAction("LANCAMENTOS", formData, async (user) => {
    await assertOwnProfessional(user.id, d.professionalId);
    await db.$transaction(async (tx) => {
      const e = await tx.engagement.findUnique({
        where: { id: d.id },
        include: {
          appointments: true,
          entries: true,
          patient: { select: { name: true } },
          service: { select: { name: true } },
        },
      });
      if (!e) throw new UserError("Lançamento não encontrado.");
      await assertOwnProfessional(user.id, e.professionalId);
      if (e.status === "CANCELED") throw new UserError("Lançamento cancelado não pode ser editado.");

      const [professional, service] = await Promise.all([
        tx.professional.findUnique({ where: { id: d.professionalId } }),
        tx.service.findUnique({ where: { id: d.serviceId } }),
      ]);
      if (!professional || !service) throw new UserError("Profissional ou serviço não encontrado.");

      const now = new Date();
      const future = e.appointments.filter((a) => a.startsAt >= now && (a.status === "SCHEDULED" || a.status === "CONFIRMED"));
      const futureIds = future.map((a) => a.id);

      const professionalChanged = professional.id !== e.professionalId;
      const blockChanged = d.exclusive !== (d.exclusiveInitial === "1");
      const willBlock = blockChanged ? d.exclusive : future.some((a) => a.exclusive);
      if (future.length > 0 && (professionalChanged || (blockChanged && d.exclusive))) {
        await checkSchedule(tx, {
          patient: { id: e.patientId, name: e.patient.name },
          professional: { id: professional.id, name: professional.name },
          slots: future.map((a) => ({ startsAt: a.startsAt, endsAt: a.endsAt })),
          excludeAppointmentIds: futureIds,
          confirmed: formData.get("confirmOverlap") === "1",
          willBlock,
        });
      }
      if (professionalChanged && future.length > 0) {
        await tx.appointment.updateMany({ where: { id: { in: futureIds } }, data: { professionalId: professional.id } });
      }
      if (blockChanged && future.length > 0) {
        await tx.appointment.updateMany({ where: { id: { in: futureIds } }, data: { exclusive: d.exclusive } });
      }
      if (d.isGroup !== (d.isGroupInitial === "1") && future.length > 0) {
        await tx.appointment.updateMany({ where: { id: { in: futureIds } }, data: { isGroup: d.isGroup } });
      }

      if (service.id !== e.serviceId) {
        await tx.appointment.updateMany({ where: { id: { in: futureIds } }, data: { serviceId: service.id } });
        for (const entry of e.entries.filter((x) => x.status === "PENDING")) {
          await tx.financialEntry.update({
            where: { id: entry.id },
            data: { description: entry.description.replace(e.service.name, service.name) },
          });
        }
      }

      let priceData = {};
      const unit = d.unitPrice ?? e.unitPriceCents;
      const discount = d.discount ?? 0;
      // Em cobrança única/parcelada os valores são ajustados direto em Contas a receber.
      // (com "Paciente ABA" marcado os campos por sessão nem aparecem: nada muda por eles)
      const priceChanged =
        e.billingMode === "PER_SESSION" && d.unitPrice != null && (unit !== e.unitPriceCents || discount !== e.discountCents);
      if (priceChanged) {
        const gross = e.quantity * unit;
        if (discount > gross) throw new UserError("O desconto não pode ser maior que o valor total.", { discount: "Maior que o total" });
        const total = gross - discount;
        const shares = splitCents(total, e.quantity);
        // lançamento sem valor nenhum até agora (estava incluído na mensalidade fixa): as cobranças nascem agora
        const neverCharged = e.ownership === "CLINIC" && e.entries.length === 0 && e.unitPriceCents === 0;
        const category = neverCharged ? await tx.financialCategory.findFirst({ where: { name: "Atendimentos", kind: "INCOME" } }) : null;
        for (const a of e.appointments) {
          if (a.status === "CANCELED" || !a.sequence) continue;
          const entry = e.entries.find((x) => x.appointmentId === a.id);
          if (entry && entry.status !== "PENDING") continue; // já pago: não mexe
          await tx.appointment.update({ where: { id: a.id }, data: { priceCents: shares[a.sequence - 1] } });
          if (entry) await tx.financialEntry.update({ where: { id: entry.id }, data: { amountCents: shares[a.sequence - 1] } });
          else if (neverCharged && shares[a.sequence - 1] > 0) {
            await tx.financialEntry.create({
              data: {
                kind: "INCOME", patientId: e.patientId, engagementId: e.id, appointmentId: a.id, categoryId: category?.id ?? null,
                description:
                  e.quantity > 1
                    ? `${service.name} — sessão ${a.sequence}/${e.quantity} — ${e.patient.name}`
                    : `${service.name} — ${e.patient.name}`,
                amountCents: shares[a.sequence - 1], dueDate: dateOnly(localParts(a.startsAt).date),
              },
            });
          }
        }
        priceData = { unitPriceCents: unit, discountCents: discount, totalCents: total };
      }

      // ABA com mensalidade informada: passa a mensalidade; a conta do mês é uma só por paciente (ver syncPatientMonthly)
      let monthlyChanged = false;
      if (d.aba && d.monthly) {
        const monthly = d.monthly;
        const wasMonthly = e.billingMode === "MONTHLY";
        const sessions = e.appointments
          .filter((a) => a.status !== "CANCELED")
          .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
        if (sessions.length === 0) throw new UserError("Este lançamento não tem sessões para cobrar.");
        const currentDue = e.firstDueDate ? dateOnlyToString(e.firstDueDate) : null;
        const first = d.firstDueDate ?? currentDue ?? localParts(sessions[0].startsAt).date;

        // cobrado à parte de uma mensalidade fixa de outro lançamento: a dele é só deste serviço
        const otherFixed = await patientFixedMonthly(tx, e.patientId, e.id);
        const scope = e.separateFromMonthly && otherFixed ? "SERVICE" : d.monthlyScope;
        const becomesFixed = scope === "PATIENT" && !(wasMonthly && e.monthlyScope === "PATIENT") && e.ownership === "CLINIC";
        if (becomesFixed && !otherFixed) await decideIncluded(tx, e, formData);
        // virou a mensalidade de todos os serviços: ele próprio deixa de ser "à parte"
        if (scope === "PATIENT" && e.separateFromMonthly) priceData = { separateFromMonthly: false };

        if (!wasMonthly || monthly !== e.unitPriceCents || first !== currentDue || scope !== e.monthlyScope) {
          const months = [...new Set(sessions.map((a) => localParts(a.startsAt).date.slice(0, 7)))];
          // sai o que estava em aberto neste lançamento (por sessão ou mensalidades antigas); o que já foi pago fica
          await tx.financialEntry.deleteMany({ where: { engagementId: e.id, status: { not: "PAID" } } });
          monthlyChanged = true;

          const total = monthly * months.length;
          const shares = splitCents(total, sessions.length);
          for (const [i, a] of sessions.entries()) {
            await tx.appointment.update({ where: { id: a.id }, data: { priceCents: shares[i] } });
          }
          priceData = {
            ...priceData,
            billingMode: "MONTHLY" as const, unitPriceCents: monthly, discountCents: 0, totalCents: total,
            installments: months.length, firstDueDate: dateOnly(first), monthlyScope: scope,
          };
        }
      }

      await tx.engagement.update({
        where: { id: e.id },
        data: { professionalId: professional.id, serviceId: service.id, kind: d.kind, aba: d.aba, notes: d.notes, ...priceData },
      });
      // uma única conta de mensalidade por mês para o paciente (junta os lançamentos em mensalidade dele)
      if (monthlyChanged || e.billingMode === "MONTHLY") await syncPatientMonthly(tx, e.patientId);
    });
    return { redirectTo: `/lancamentos/${d.id}` };
  });
}

/**
 * O lançamento vai virar a mensalidade fixa (todos os serviços) do paciente. Se ele tem outros serviços lançados,
 * pergunta antes quais estão incluídos nela: só os marcados têm as cobranças canceladas; os demais seguem à parte.
 */
async function decideIncluded(
  tx: Prisma.TransactionClient,
  engagement: { id: string; patientId: string },
  formData: FormData,
) {
  const others = await tx.engagement.findMany({
    where: {
      patientId: engagement.patientId, id: { not: engagement.id }, ownership: "CLINIC", status: { not: "CANCELED" },
      NOT: { billingMode: "MONTHLY", monthlyScope: "PATIENT" },
      OR: [{ status: "ACTIVE" }, { entries: { some: { status: "PENDING" } } }],
    },
    orderBy: { number: "asc" },
    include: { service: { select: { name: true } }, entries: { where: { status: "PENDING" }, select: { amountCents: true } } },
  });
  if (others.length === 0) return;

  if (formData.get("monthlyAsked") !== "1") {
    throw new NeedsConfirmation("Este paciente tem outros serviços lançados.", [], {
      title: "Mensalidade de todos os serviços",
      question:
        "Marque os que já estão incluídos nesta mensalidade: as cobranças em aberto deles serão canceladas. Os não marcados continuam sendo cobrados à parte.",
      yes: "Salvar",
      no: "Voltar sem salvar",
      set: { monthlyAsked: "1" },
      choices: others.map((o) => {
        const total = o.entries.reduce((sum, x) => sum + x.amountCents, 0);
        const charge =
          o.billingMode === "MONTHLY"
            ? `mensalidade de ${formatMoney(o.unitPriceCents)}`
            : o.entries.length
              ? `${o.entries.length} cobrança(s) em aberto, ${formatMoney(total)}`
              : "sem cobrança em aberto";
        return { name: "includeInMonthly", value: o.id, label: `#${o.number} ${o.service.name}: ${charge}` };
      }),
    });
  }

  const included = new Set(formData.getAll("includeInMonthly").map(String));
  for (const o of others) {
    const separate = !included.has(o.id);
    await tx.engagement.update({
      where: { id: o.id },
      // a mensalidade cobrada à parte passa a valer só para o serviço dela
      data: { separateFromMonthly: separate, ...(separate && o.billingMode === "MONTHLY" ? { monthlyScope: "SERVICE" as const } : {}) },
    });
  }
}

const separateSchema = z.object({ id: selectId("o lançamento"), separate: z.enum(["1", "0"]) });

/** Cobra este lançamento à parte da mensalidade fixa do paciente, ou o devolve para dentro dela. */
export async function setSeparateFromMonthly(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(separateSchema, formData);
  if (parsed.state) return parsed.state;
  const separate = parsed.data.separate === "1";
  return runAction("LANCAMENTOS", formData, async (user) => {
    const { id } = parsed.data;
    await db.$transaction(async (tx) => {
      const e = await tx.engagement.findUnique({ where: { id } });
      if (!e) throw new UserError("Lançamento não encontrado.");
      await assertOwnProfessional(user.id, e.professionalId);
      if (e.status === "CANCELED" || e.ownership !== "CLINIC") throw new UserError("Este lançamento não gera cobrança da clínica.");
      await tx.engagement.update({
        where: { id },
        data: { separateFromMonthly: separate, ...(separate && e.billingMode === "MONTHLY" ? { monthlyScope: "SERVICE" as const } : {}) },
      });
      await syncPatientMonthly(tx, e.patientId); // devolve ou cancela as cobranças
    });
    return { success: separate ? "Agora é cobrado à parte da mensalidade." : "Incluído na mensalidade do paciente." };
  });
}

const idSchema = z.object({ id: selectId("o lançamento") });

/** Cancela o lançamento: atendimentos futuros em aberto e cobranças pendentes são cancelados. */
export async function cancelEngagement(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(idSchema, formData);
  if (parsed.state) return parsed.state;
  return runAction("LANCAMENTOS", formData, async (user) => {
    const id = parsed.data.id;
    const target = await db.engagement.findUnique({ where: { id }, select: { professionalId: true, patientId: true } });
    if (!target) throw new UserError("Lançamento não encontrado.");
    await assertOwnProfessional(user.id, target.professionalId);
    await db.$transaction(async (tx) => {
      await tx.engagement.update({ where: { id }, data: { status: "CANCELED" } });
      await tx.appointment.updateMany({
        where: { engagementId: id, status: { in: ["SCHEDULED", "CONFIRMED"] }, startsAt: { gte: new Date() } },
        data: { status: "CANCELED", canceledReason: "Lançamento cancelado" },
      });
      await tx.financialEntry.updateMany({
        where: { engagementId: id, status: "PENDING" },
        data: { status: "CANCELED" },
      });
      await syncPatientMonthly(tx, target.patientId); // a mensalidade do mês deixa de contar este lançamento
    });
    return { success: "Lançamento cancelado." };
  });
}

const deleteSchema = z.object({ id: selectId("o lançamento"), redirect: z.string().optional() });

/**
 * Exclui o lançamento com os atendimentos e cobranças dele. Barrado quando há cobrança paga:
 * nesse caso o lançamento deve ser cancelado, para o histórico financeiro continuar íntegro.
 */
export async function deleteEngagement(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(deleteSchema, formData);
  if (parsed.state) return parsed.state;
  const { id, redirect } = parsed.data;

  return runAction("LANCAMENTOS", formData, async (user) => {
    await db.$transaction(async (tx) => {
      const e = await tx.engagement.findUnique({ where: { id }, select: { id: true, professionalId: true, patientId: true, entries: { select: { status: true } } } });
      if (!e) throw new UserError("Lançamento não encontrado.");
      await assertOwnProfessional(user.id, e.professionalId);
      const paid = e.entries.filter((x) => x.status === "PAID").length;
      if (paid > 0) {
        throw new UserError(
          `Este lançamento tem ${paid} cobrança(s) paga(s) e não pode ser excluído. Cancele o lançamento: as cobranças pagas são mantidas no financeiro.`,
        );
      }
      const evolutions = await tx.evolution.count({ where: { appointment: { engagementId: id } } });
      if (evolutions > 0) {
        throw new UserError(
          `Este lançamento tem ${evolutions} evolução(ões) registrada(s) no prontuário e não pode ser excluído. Cancele o lançamento para manter o histórico.`,
        );
      }
      // as relações são "SetNull": remove os filhos explicitamente, cobranças primeiro
      await tx.financialEntry.deleteMany({ where: { engagementId: id } });
      await tx.appointment.deleteMany({ where: { engagementId: id } });
      await tx.engagement.delete({ where: { id } });
      await syncPatientMonthly(tx, e.patientId);
    });
    return redirect ? { redirectTo: "/lancamentos" } : { success: "Lançamento excluído." };
  });
}
