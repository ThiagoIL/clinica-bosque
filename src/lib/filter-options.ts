import "server-only";
import { db } from "@/lib/db";

/** Paciente já escolhido no filtro (para o campo de busca abrir mostrando o nome). */
export async function patientOption(id: string): Promise<{ value: string; label: string } | null> {
  if (!id) return null;
  const patient = await db.patient.findUnique({ where: { id }, select: { id: true, name: true } });
  return patient ? { value: patient.id, label: patient.name } : null;
}

/** Profissionais para o campo de busca dos filtros (os inativos entram marcados, pois podem ter histórico). */
export async function professionalOptions(where: { attends?: boolean; specialtyId?: string } = {}) {
  const list = await db.professional.findMany({
    where: { ...(where.attends === undefined ? {} : { attends: where.attends }), ...(where.specialtyId ? { specialtyId: where.specialtyId } : {}) },
    orderBy: { name: "asc" },
    select: { id: true, name: true, active: true },
  });
  return list.map((p) => ({ value: p.id, label: p.active ? p.name : `${p.name} (inativo)` }));
}
