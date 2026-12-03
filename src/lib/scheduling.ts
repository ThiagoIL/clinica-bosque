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

/**
 * Confere se os horários podem ser marcados. Chamar dentro da transação que grava.
 *  - **paciente** já em outro atendimento no horário: sempre recusa (ele não pode estar em dois lugares);
 *  - **profissional** com um horário **bloqueado** ali: recusa;
 *  - **profissional** já com outro atendimento no horário: pede confirmação ("marcar mesmo assim?"), pois ele pode
 *    ter vários ao mesmo tempo (grupo, encaixe); depois de confirmado, a agenda mostra o aviso de conflito.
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
  },
) {
  const { patient, professional, slots, excludeAppointmentIds = [], confirmed, willBlock } = args;
  if (slots.length === 0) return;
  // dois usuários marcando o mesmo profissional ao mesmo tempo: um espera o outro terminar de gravar
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${professional.id}))`;

  const base = {
    status: { not: "CANCELED" as const },
    ...(excludeAppointmentIds.length ? { id: { notIn: excludeAppointmentIds } } : {}),
    OR: overlapping(slots),
  };

  const samePatient = await db.appointment.findMany({
    where: { ...base, patientId: patient.id },
    orderBy: { startsAt: "asc" },
    include: { professional: { select: { name: true } } },
  });
  if (samePatient.length) {
    const lines = limited(samePatient.map((a) => `${when(a)} — ${patient.name} já tem atendimento com ${a.professional.name}`));
    throw new UserError(`Conflito de horário do paciente: ${lines.join("; ")}.`);
  }

  const busy = await db.appointment.findMany({
    where: { ...base, professionalId: professional.id },
    orderBy: { startsAt: "asc" },
    include: { patient: { select: { name: true } } },
  });
  const blocked = busy.filter((a) => a.exclusive);
  if (blocked.length) {
    const lines = limited(blocked.map((a) => `${when(a)} com ${a.patient.name}`));
    throw new UserError(
      `Horário bloqueado: ${professional.name} não aceita outro atendimento em ${lines.join("; ")}. ` +
        "Escolha outro horário ou libere o bloqueio no card da agenda.",
    );
  }
  if (busy.length && !confirmed) {
    throw new NeedsConfirmation(
      `${professional.name} já tem ${busy.length === 1 ? "um atendimento marcado" : `${busy.length} atendimentos marcados`} nesse horário.` +
        (willBlock ? " O horário ficará bloqueado para novos agendamentos; o que já está marcado continua, com aviso de conflito." : ""),
      limited(busy.map((a) => `${when(a)} — ${a.patient.name}`)),
    );
  }
}
