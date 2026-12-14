import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { formatDate, formatTime, localParts } from "@/lib/dates";
import { NeedsConfirmation, UserError } from "@/lib/form";

export type Slot = { startsAt: Date; endsAt: Date };

type Db = Prisma.TransactionClient;

const MAX_LINES = 8;

const when = (a: Slot) => `${formatDate(localParts(a.startsAt).date)} ${formatTime(a.startsAt)}–${formatTime(a.endsAt)}`;

function limited(lines: string[]) {
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `… e mais ${lines.length - MAX_LINES}`] : lines;
}

const overlapping = (slots: Slot[]) => slots.map((s) => ({ startsAt: { lt: s.endsAt }, endsAt: { gt: s.startsAt } }));

/** O que já ocupa a agenda do profissional num horário (atendimento ou evento). */
type Busy = Slot & { label: string; blocks: boolean };

async function professionalBusy(
  db: Db,
  professionalId: string,
  slots: Slot[],
  exclude: { appointmentIds?: string[]; eventId?: string },
  /** Marcando um atendimento em grupo: os colegas do grupo (mesmo horário, também em grupo) não contam. */
  group = false,
): Promise<Busy[]> {
  // dois usuários marcando o mesmo profissional ao mesmo tempo: um espera o outro terminar de gravar
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${professionalId}))`;
  const appointments = await db.appointment.findMany({
    where: {
      professionalId,
      status: { not: "CANCELED" },
      ...(exclude.appointmentIds?.length ? { id: { notIn: exclude.appointmentIds } } : {}),
      OR: overlapping(slots),
    },
    include: { patient: { select: { name: true } } },
  });
  const events = await db.professionalEvent.findMany({
    where: { professionalId, ...(exclude.eventId ? { id: { not: exclude.eventId } } : {}), OR: overlapping(slots) },
  });
  const peers = (a: { isGroup: boolean; startsAt: Date; endsAt: Date }) =>
    group && a.isGroup && slots.some((s) => s.startsAt.getTime() === a.startsAt.getTime() && s.endsAt.getTime() === a.endsAt.getTime());
  return [
    ...appointments.filter((a) => !peers(a)).map((a) => ({ startsAt: a.startsAt, endsAt: a.endsAt, blocks: a.exclusive, label: `${when(a)} — ${a.patient.name}` })),
    ...events.map((e) => ({ startsAt: e.startsAt, endsAt: e.endsAt, blocks: e.blocks, label: `${when(e)} — Evento: ${e.title}` })),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/** Recusa o que está bloqueado; pede confirmação para o que só está ocupado. */
function judge(professionalName: string, busy: Busy[], confirmed: boolean, willBlock?: boolean) {
  const blocked = busy.filter((b) => b.blocks);
  if (blocked.length) {
    throw new UserError(
      `Horário bloqueado: ${professionalName} não aceita outro compromisso em ${limited(blocked.map((b) => b.label)).join("; ")}. ` +
        "Escolha outro horário ou libere o bloqueio na agenda.",
    );
  }
  if (busy.length && !confirmed) {
    throw new NeedsConfirmation(
      `${professionalName} já tem ${busy.length === 1 ? "um compromisso marcado" : `${busy.length} compromissos marcados`} nesse horário.` +
        (willBlock ? " O horário ficará bloqueado para novos agendamentos; o que já está marcado continua, com aviso de conflito." : ""),
      limited(busy.map((b) => b.label)),
    );
  }
}

/**
 * Confere se os horários de atendimento podem ser marcados. Chamar dentro da transação que grava.
 *  - **paciente** já em outro atendimento no horário: sempre recusa (ele não pode estar em dois lugares);
 *  - **profissional** com um horário **bloqueado** ali (atendimento ou evento): recusa;
 *  - **profissional** já com atendimento ou evento no horário: pede confirmação ("marcar mesmo assim?"), pois ele
 *    pode ter vários ao mesmo tempo (grupo, encaixe); depois de confirmado, a agenda mostra o aviso de conflito.
 * `willBlock` avisa, na confirmação, que o horário ficará bloqueado para os próximos agendamentos.
 */
export async function checkSchedule(
  db: Db,
  args: {
    patient: { id: string; name: string };
    professional: { id: string; name: string };
    slots: Slot[];
    excludeAppointmentIds?: string[];
    confirmed: boolean;
    willBlock?: boolean;
    /** É um atendimento em grupo (vários pacientes ao mesmo tempo com este profissional). */
    group?: boolean;
  },
) {
  const { patient, professional, slots, excludeAppointmentIds = [], confirmed, willBlock, group } = args;
  if (slots.length === 0) return;
  const busy = await professionalBusy(db, professional.id, slots, { appointmentIds: excludeAppointmentIds }, group);

  const samePatient = await db.appointment.findMany({
    where: {
      patientId: patient.id,
      status: { not: "CANCELED" },
      ...(excludeAppointmentIds.length ? { id: { notIn: excludeAppointmentIds } } : {}),
      OR: overlapping(slots),
    },
    orderBy: { startsAt: "asc" },
    include: { professional: { select: { name: true } } },
  });
  if (samePatient.length) {
    const lines = limited(samePatient.map((a) => `${when(a)} — ${patient.name} já tem atendimento com ${a.professional.name}`));
    throw new UserError(`Conflito de horário do paciente: ${lines.join("; ")}.`);
  }

  judge(professional.name, busy, confirmed, willBlock);
}

/** Mesma conferência para um evento do profissional (sem paciente). */
export async function checkEvent(
  db: Db,
  args: { professional: { id: string; name: string }; slot: Slot; excludeEventId?: string; confirmed: boolean; willBlock?: boolean },
) {
  const busy = await professionalBusy(db, args.professional.id, [args.slot], { eventId: args.excludeEventId });
  judge(args.professional.name, busy, args.confirmed, args.willBlock);
}
