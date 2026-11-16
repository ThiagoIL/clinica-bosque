import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { formatDateTime } from "@/lib/dates";

export type Slot = { startsAt: Date; endsAt: Date };

type Db = Prisma.TransactionClient;

export type Conflict = {
  slot: Slot;
  withName: string;
};

/**
 * Procura atendimentos (não cancelados) do MESMO PACIENTE que se sobrepõem aos horários informados:
 * o paciente não pode estar em dois atendimentos ao mesmo tempo.
 *
 * O profissional, ao contrário, pode ter vários atendimentos no mesmo horário (atendimento em grupo,
 * encaixe, sala compartilhada), por isso não há verificação de conflito por profissional.
 */
export async function findConflicts(
  db: Db,
  args: { patientId: string; slots: Slot[]; excludeAppointmentIds?: string[] },
): Promise<Conflict[]> {
  const { patientId, slots, excludeAppointmentIds = [] } = args;
  if (slots.length === 0) return [];

  const existing = await db.appointment.findMany({
    where: {
      patientId,
      status: { not: "CANCELED" },
      ...(excludeAppointmentIds.length ? { id: { notIn: excludeAppointmentIds } } : {}),
      OR: slots.map((s) => ({ startsAt: { lt: s.endsAt }, endsAt: { gt: s.startsAt } })),
    },
    include: { professional: { select: { name: true } } },
  });

  const conflicts: Conflict[] = [];
  for (const slot of slots) {
    for (const a of existing) {
      if (a.startsAt < slot.endsAt && a.endsAt > slot.startsAt) {
        conflicts.push({ slot, withName: a.professional.name });
      }
    }
  }
  return conflicts;
}

export function describeConflicts(conflicts: Conflict[], names: { patient: string }): string {
  const lines = conflicts
    .slice(0, 5)
    .map((c) => `${formatDateTime(c.slot.startsAt)} — ${names.patient} já tem atendimento com ${c.withName}`);
  const more = conflicts.length > 5 ? ` (+${conflicts.length - 5} conflitos)` : "";
  return `Conflito de horário: ${lines.join("; ")}${more}.`;
}
