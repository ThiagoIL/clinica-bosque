import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { UserError } from "@/lib/form";

/**
 * Profissional ao qual o usuário fica restrito: quem não é administrador e está ligado a um profissional
 * só vê e mexe nos próprios atendimentos e lançamentos. Administradores e usuários sem vínculo veem tudo (null).
 */
export const ownProfessionalId = cache(async (userId: string): Promise<string | null> => {
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true, professionalId: true } });
  return user && user.role !== "ADMIN" ? user.professionalId : null;
});

/** Barra a ação quando o registro é de outro profissional e o usuário está restrito aos próprios. */
export async function assertOwnProfessional(userId: string, professionalId: string) {
  const own = await ownProfessionalId(userId);
  if (own && own !== professionalId) {
    throw new UserError("Você só pode mexer nos seus próprios atendimentos e lançamentos.");
  }
}

/** Pacientes que aparecem para o profissional restrito: os que têm agenda com ele. */
export const patientsOfProfessional = (professionalId: string) => ({
  appointments: { some: { professionalId, status: { not: "CANCELED" as const } } },
});

/**
 * Pode abrir a ficha? O profissional restrito abre os pacientes da agenda dele e os que ainda não têm
 * agenda com ninguém (ex.: o que acabou de cadastrar).
 */
export async function canOpenPatient(userId: string, patientId: string) {
  const own = await ownProfessionalId(userId);
  if (!own) return true;
  return (await db.patient.count({
    where: { id: patientId, OR: [patientsOfProfessional(own), { appointments: { none: {} } }] },
  })) > 0;
}

/**
 * Filtro das evoluções que o usuário pode ler: o administrador vê todas; os demais, só as que o próprio
 * profissional registrou (quem não está ligado a um profissional não vê nenhuma).
 */
export async function evolutionVisibility(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true, professionalId: true } });
  if (user?.role === "ADMIN") return { all: true as const, professionalId: null, where: {} };
  const professionalId = user?.professionalId ?? null;
  return { all: false as const, professionalId, where: { professionalId: professionalId ?? "none" } };
}
