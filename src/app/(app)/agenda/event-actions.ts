"use server";

import { z } from "zod";
import { db } from "@/lib/db";
import { runAction } from "@/lib/action";
import { zoned } from "@/lib/dates";
import { checkEvent } from "@/lib/scheduling";
import { assertOwnProfessional } from "@/lib/scope";
import { UserError, checkbox, dateField, optional, parseForm, required, selectId, timeField, type FormState } from "@/lib/form";

const eventSchema = z.object({
  id: z.string().optional(),
  professionalId: selectId("o profissional"),
  title: required("Evento", 120),
  description: optional(1000),
  date: dateField("Data"),
  start: timeField("Início"),
  end: timeField("Término"),
  blocks: checkbox(),
});

/** Cria ou altera um evento do profissional (palestra, reunião, férias…). Avisa quando há conflito de horário. */
export async function saveEvent(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(eventSchema, formData);
  if (parsed.state) return parsed.state;
  const d = parsed.data;

  return runAction(["AGENDA", "LANCAMENTOS"], formData, async (user) => {
    await assertOwnProfessional(user.id, d.professionalId);
    const startsAt = zoned(d.date, d.start);
    const endsAt = zoned(d.date, d.end);
    if (endsAt <= startsAt) throw new UserError("O término deve ser depois do início.", { end: "Antes do início" });

    await db.$transaction(async (tx) => {
      const current = d.id ? await tx.professionalEvent.findUnique({ where: { id: d.id } }) : null;
      if (d.id && !current) throw new UserError("Evento não encontrado.");
      if (current) await assertOwnProfessional(user.id, current.professionalId);
      const professional = await tx.professional.findUnique({ where: { id: d.professionalId }, select: { id: true, name: true } });
      if (!professional) throw new UserError("Profissional não encontrado.", { professionalId: "Não encontrado" });

      // só confere de novo quando muda quem, quando ou se passa a bloquear
      const changed =
        !current ||
        current.professionalId !== professional.id ||
        current.startsAt.getTime() !== startsAt.getTime() ||
        current.endsAt.getTime() !== endsAt.getTime() ||
        (d.blocks && !current.blocks);
      if (changed) {
        await checkEvent(tx, {
          professional,
          slot: { startsAt, endsAt },
          excludeEventId: current?.id,
          confirmed: formData.get("confirmOverlap") === "1",
          willBlock: d.blocks,
        });
      }

      const data = { professionalId: professional.id, title: d.title, description: d.description, startsAt, endsAt, blocks: d.blocks };
      if (current) await tx.professionalEvent.update({ where: { id: current.id }, data });
      else await tx.professionalEvent.create({ data });
    });
    return { success: d.id ? "Evento atualizado." : "Evento adicionado à agenda." };
  });
}

const idSchema = z.object({ id: selectId("o evento") });

export async function deleteEvent(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(idSchema, formData);
  if (parsed.state) return parsed.state;

  return runAction(["AGENDA", "LANCAMENTOS"], formData, async (user) => {
    const event = await db.professionalEvent.findUnique({ where: { id: parsed.data.id }, select: { professionalId: true } });
    if (!event) throw new UserError("Evento não encontrado.");
    await assertOwnProfessional(user.id, event.professionalId);
    await db.professionalEvent.delete({ where: { id: parsed.data.id } });
    return { success: "Evento excluído." };
  });
}
