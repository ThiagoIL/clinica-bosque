"use server";

import { z } from "zod";
import { db } from "@/lib/db";
import { runAction } from "@/lib/action";
import { addDays, addMinutes, dateOnly, localParts, weekday, zoned } from "@/lib/dates";
import { checkSchedule } from "@/lib/scheduling";
import { syncPatientMonthly } from "@/lib/monthly";
import { assertOwnProfessional } from "@/lib/scope";
import {
  UserError, dateField, integer, optional, parseForm, requiredEnum, selectId, timeField, type FormState,
} from "@/lib/form";

/** O usuário já viu o aviso de conflito e mandou marcar mesmo assim. */
const isConfirmed = (formData: FormData) => formData.get("confirmOverlap") === "1";

const statusSchema = z.object({
  id: selectId("o atendimento"),
  status: requiredEnum(
    ["SCHEDULED", "CONFIRMED", "COMPLETED", "CANCELED", "CANCELED_PATIENT", "CANCELED_PROFESSIONAL", "NO_SHOW"],
    "Situação",
  ),
  reason: optional(300),
});

/** Status pedido na tela → status gravado e, no cancelamento, quem cancelou. */
function resolveStatus(requested: z.infer<typeof statusSchema>["status"]) {
  if (requested === "CANCELED_PATIENT") return { status: "CANCELED" as const, canceledBy: "PATIENT" as const };
  if (requested === "CANCELED_PROFESSIONAL") return { status: "CANCELED" as const, canceledBy: "PROFESSIONAL" as const };
  return { status: requested, canceledBy: null };
}

export async function setAppointmentStatus(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(statusSchema, formData);
  if (parsed.state) return parsed.state;
  const { id, reason } = parsed.data;
  const { status, canceledBy } = resolveStatus(parsed.data.status);

  return runAction(["AGENDA", "LANCAMENTOS"], formData, async (user) => {
    await db.$transaction(async (tx) => {
      const appointment = await tx.appointment.findUnique({
        where: { id },
        include: { patient: { select: { name: true } }, professional: { select: { name: true } } },
      });
      if (!appointment) throw new UserError("Atendimento não encontrado.");
      await assertOwnProfessional(user.id, appointment.professionalId);

      // Reabrir um atendimento cancelado volta a ocupar o horário: confere de novo.
      if (appointment.status === "CANCELED" && status !== "CANCELED") {
        await checkSchedule(tx, {
          patient: { id: appointment.patientId, name: appointment.patient.name },
          professional: { id: appointment.professionalId, name: appointment.professional.name },
          slots: [{ startsAt: appointment.startsAt, endsAt: appointment.endsAt }],
          excludeAppointmentIds: [id],
          confirmed: isConfirmed(formData),
          willBlock: appointment.exclusive,
          group: appointment.isGroup,
        });
      }

      await tx.appointment.update({
        where: { id },
        data: {
          status,
          canceledReason: status === "CANCELED" ? reason : null,
          canceledBy,
          statusChangedById: user.id,
          statusChangedAt: new Date(),
        },
      });

      // Cobrança por sessão acompanha o cancelamento / reabertura do atendimento.
      if (status === "CANCELED") {
        await tx.financialEntry.updateMany({
          where: { appointmentId: id, status: "PENDING" },
          data: { status: "CANCELED" },
        });
      } else if (appointment.status === "CANCELED") {
        await tx.financialEntry.updateMany({
          where: { appointmentId: id, status: "CANCELED" },
          data: { status: "PENDING" },
        });
      }
      await syncPatientMonthly(tx, appointment.patientId); // cancelar ou reativar muda os meses da mensalidade
    });
    return { success: "Atendimento atualizado." };
  });
}

const rescheduleSchema = z.object({
  id: selectId("o atendimento"),
  date: dateField("Data"),
  time: timeField("Horário"),
});

export async function rescheduleAppointment(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(rescheduleSchema, formData);
  if (parsed.state) return parsed.state;
  const { id, date, time } = parsed.data;

  return runAction(["AGENDA", "LANCAMENTOS"], formData, async (user) => {
    await db.$transaction(async (tx) => {
      const appointment = await tx.appointment.findUnique({
        where: { id },
        include: { patient: { select: { name: true } }, professional: { select: { name: true } } },
      });
      if (!appointment) throw new UserError("Atendimento não encontrado.");
      await assertOwnProfessional(user.id, appointment.professionalId);

      const duration = Math.round((appointment.endsAt.getTime() - appointment.startsAt.getTime()) / 60_000);
      const startsAt = zoned(date, time);
      const endsAt = addMinutes(startsAt, duration);

      const changed = startsAt.getTime() !== appointment.startsAt.getTime();
      if (appointment.status !== "CANCELED" && changed) {
        await checkSchedule(tx, {
          patient: { id: appointment.patientId, name: appointment.patient.name },
          professional: { id: appointment.professionalId, name: appointment.professional.name },
          slots: [{ startsAt, endsAt }],
          excludeAppointmentIds: [id],
          confirmed: isConfirmed(formData),
          willBlock: appointment.exclusive,
          group: appointment.isGroup,
        });
      }

      await tx.appointment.update({ where: { id }, data: { startsAt, endsAt } });
      await tx.financialEntry.updateMany({
        where: { appointmentId: id, status: "PENDING" },
        data: { dueDate: dateOnly(localParts(startsAt).date) },
      });
      await syncPatientMonthly(tx, appointment.patientId);
    });
    return { success: "Atendimento reagendado." };
  });
}

// ───────────────────────── arrastar / redimensionar na agenda ─────────────────────────

const moveSchema = z.object({
  id: selectId("o atendimento"),
  date: dateField("Data"),
  time: timeField("Horário"),
  duration: integer("Duração", 5, 600),
  /** "one": só este atendimento; "series": este e os próximos do mesmo lançamento. */
  scope: z.enum(["one", "series"]).optional().default("one"),
});

/**
 * Move e/ou muda a duração de um atendimento (arrastar e esticar na agenda).
 * Com `scope = series`, vale para este e os próximos atendimentos em aberto do mesmo lançamento:
 * a duração muda em todos; o novo dia e horário valem para os que caem no mesmo dia da semana do atendimento
 * arrastado (os demais dias de uma repetição com vários dias da semana ficam como estão).
 */
export async function moveAppointment(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(moveSchema, formData);
  if (parsed.state) return parsed.state;
  const { id, date, time, duration, scope } = parsed.data;

  return runAction(["AGENDA", "LANCAMENTOS"], formData, async (user) => {
    let count = 1;
    await db.$transaction(async (tx) => {
      const a = await tx.appointment.findUnique({
        where: { id },
        include: {
          patient: { select: { name: true } },
          professional: { select: { name: true } },
          engagement: { select: { id: true, weekdays: true } },
        },
      });
      if (!a) throw new UserError("Atendimento não encontrado.");
      await assertOwnProfessional(user.id, a.professionalId);
      if (a.status !== "SCHEDULED" && a.status !== "CONFIRMED") {
        throw new UserError("Só dá para mover ou esticar atendimentos agendados ou confirmados.");
      }

      const origDate = localParts(a.startsAt).date;
      const origTime = localParts(a.startsAt).time;
      const dayDelta = Math.round((dateOnly(date).getTime() - dateOnly(origDate).getTime()) / 86_400_000);
      const origWeekday = weekday(origDate);

      // quais atendimentos mudam
      const targets =
        scope === "series" && a.engagementId
          ? await tx.appointment.findMany({
              where: { engagementId: a.engagementId, status: { in: ["SCHEDULED", "CONFIRMED"] }, startsAt: { gte: a.startsAt } },
              orderBy: { startsAt: "asc" },
            })
          : [a];

      const moving = dayDelta !== 0 || time !== origTime;
      const changes = targets.map((t) => {
        const tDate = localParts(t.startsAt).date;
        const shifts = moving && (t.id === a.id || weekday(tDate) === origWeekday);
        const startsAt = shifts ? zoned(addDays(tDate, dayDelta), time) : t.startsAt;
        return { id: t.id, startsAt, endsAt: addMinutes(startsAt, duration), moved: shifts };
      });
      count = changes.length;

      await checkSchedule(tx, {
        patient: { id: a.patientId, name: a.patient.name },
        professional: { id: a.professionalId, name: a.professional.name },
        // só o que muda de lugar ou de duração é conferido de novo
        slots: changes
          .filter((c, i) => c.startsAt.getTime() !== targets[i].startsAt.getTime() || c.endsAt.getTime() !== targets[i].endsAt.getTime())
          .map((c) => ({ startsAt: c.startsAt, endsAt: c.endsAt })),
        excludeAppointmentIds: changes.map((c) => c.id),
        confirmed: isConfirmed(formData),
        willBlock: a.exclusive,
        group: a.isGroup,
      });

      // para a troca não esbarrar nos horários dos próprios atendimentos da série, atualiza na ordem certa
      const ordered = dayDelta > 0 ? [...changes].reverse() : changes;
      for (const c of ordered) {
        await tx.appointment.update({ where: { id: c.id }, data: { startsAt: c.startsAt, endsAt: c.endsAt } });
        if (c.moved) {
          await tx.financialEntry.updateMany({
            where: { appointmentId: c.id, status: "PENDING" },
            data: { dueDate: dateOnly(localParts(c.startsAt).date) },
          });
        }
      }

      if (scope === "series" && a.engagement) {
        const wd = a.engagement.weekdays;
        const newWd = wd.length > 0 && dayDelta !== 0 && a.sequence === 1
          ? [...new Set(wd.map((d) => (d === origWeekday ? weekday(date) : d)))].sort((x, y) => x - y)
          : wd;
        await tx.engagement.update({ where: { id: a.engagement.id }, data: { durationMinutes: duration, weekdays: newWd } });
      }
      await syncPatientMonthly(tx, a.patientId);
    });
    return { success: count > 1 ? `${count} atendimentos atualizados.` : "Atendimento atualizado." };
  });
}

const deleteAppointmentSchema = z.object({ id: selectId("o atendimento") });

/**
 * Lixeira do card na agenda: exclui SÓ o atendimento escolhido; os demais do lançamento continuam.
 *  - cobrança por sessão: a cobrança em aberto daquele atendimento sai junto e o total do lançamento diminui;
 *  - pacote ou parcelado: as cobranças ficam como estão (ajuste em Contas a receber, se precisar);
 *  - se era o único atendimento, o lançamento é excluído junto.
 * Não exclui quando há cobrança paga ou evolução no prontuário: nesses casos o atendimento deve ser cancelado.
 */
export async function deleteAppointment(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(deleteAppointmentSchema, formData);
  if (parsed.state) return parsed.state;
  const { id } = parsed.data;

  return runAction("LANCAMENTOS", formData, async (user) => {
    const message = await db.$transaction(async (tx) => {
      const a = await tx.appointment.findUnique({
        where: { id },
        include: { engagement: true, entries: { select: { status: true } }, evolution: { select: { id: true } } },
      });
      if (!a) throw new UserError("Atendimento não encontrado.");
      await assertOwnProfessional(user.id, a.professionalId);
      if (a.evolution) {
        throw new UserError(
          "Este atendimento tem evolução registrada no prontuário e não pode ser excluído. Marque a situação (cancelado ou ausente) para manter o histórico.",
        );
      }
      if (a.entries.some((x) => x.status === "PAID")) {
        throw new UserError(
          "Este atendimento tem cobrança paga e não pode ser excluído. Marque como cancelado: o pagamento continua no financeiro.",
        );
      }

      const e = a.engagement;
      const others = e ? await tx.appointment.count({ where: { engagementId: e.id, id: { not: id } } }) : 0;
      // era o único atendimento: o lançamento sem sessões não faz sentido e sai junto
      if (e && others === 0) {
        if ((await tx.financialEntry.count({ where: { engagementId: e.id, status: "PAID" } })) > 0) {
          throw new UserError(
            "Este é o único atendimento do lançamento, que tem cobrança paga. Cancele o lançamento para manter o histórico.",
          );
        }
        await tx.financialEntry.deleteMany({ where: { engagementId: e.id } });
        await tx.appointment.delete({ where: { id } });
        await tx.engagement.delete({ where: { id: e.id } });
        await syncPatientMonthly(tx, a.patientId);
        return "Atendimento e lançamento excluídos.";
      }

      await tx.financialEntry.deleteMany({ where: { appointmentId: id } });
      await tx.appointment.delete({ where: { id } });
      if (e) {
        // as sessões seguintes sobem uma posição, para a numeração continuar de 1 até a quantidade
        if (a.sequence) {
          await tx.appointment.updateMany({
            where: { engagementId: e.id, sequence: { gt: a.sequence } },
            data: { sequence: { decrement: 1 } },
          });
        }
        const quantity = Math.max(1, e.quantity - 1);
        let money = {};
        if (e.billingMode === "PER_SESSION") {
          const totalCents = Math.max(0, e.totalCents - a.priceCents);
          money = { totalCents, discountCents: Math.max(0, quantity * e.unitPriceCents - totalCents) };
        }
        await tx.engagement.update({ where: { id: e.id }, data: { quantity, ...money } });
      }
      await syncPatientMonthly(tx, a.patientId);
      return "Atendimento excluído.";
    });
    return { success: message };
  });
}

const exclusiveSchema = z.object({ id: selectId("o atendimento"), exclusive: requiredEnum(["1", "0"], "Bloqueio") });

/** Bloqueia ou libera o horário deste atendimento (bloqueado: ninguém marca outro com o profissional em cima). */
export async function setAppointmentExclusive(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(exclusiveSchema, formData);
  if (parsed.state) return parsed.state;
  const { id } = parsed.data;
  const exclusive = parsed.data.exclusive === "1";

  return runAction(["AGENDA", "LANCAMENTOS"], formData, async (user) => {
    const a = await db.appointment.findUnique({ where: { id }, select: { professionalId: true } });
    if (!a) throw new UserError("Atendimento não encontrado.");
    await assertOwnProfessional(user.id, a.professionalId);
    await db.appointment.update({ where: { id }, data: { exclusive } });
    return { success: exclusive ? "Horário bloqueado." : "Horário liberado." };
  });
}
