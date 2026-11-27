import type { Prisma } from "@/generated/prisma/client";
import { appointmentStatusLabels, attendanceKindLabels, optionsOf } from "@/lib/labels";

type SearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Filtros padrão das telas de atendimentos (Agenda, Atendimento, Lançamentos, Sessões do paciente):
 * Paciente, Profissional, Especialidade, período, Tipo, Paciente ABA e Situação, sempre nesta ordem.
 */
export type ScheduleFilters = {
  patientId: string;
  professionalId: string;
  specialtyId: string;
  kind: keyof typeof attendanceKindLabels | "";
  /** "1" só pacientes ABA, "0" só os que não são. */
  aba: "1" | "0" | "";
};

export function readScheduleFilters(sp: SearchParams): ScheduleFilters {
  const kind = first(sp.kind) ?? "";
  const aba = first(sp.aba);
  return {
    patientId: first(sp.patientId) ?? "",
    professionalId: first(sp.professionalId) ?? "",
    specialtyId: first(sp.specialtyId) ?? "",
    kind: kind in attendanceKindLabels ? (kind as keyof typeof attendanceKindLabels) : "",
    aba: aba === "1" || aba === "0" ? aba : "",
  };
}

/** Situação do atendimento: "" = todas, sem os cancelados; "all" = todas, com os cancelados; ou uma situação. */
export type AppointmentStatusFilter = "" | "all" | keyof typeof appointmentStatusLabels;

export function readAppointmentStatus(value: string | string[] | undefined, legacyCanceled?: string | string[] | undefined): AppointmentStatusFilter {
  const v = first(value) ?? "";
  if (v === "all" || v in appointmentStatusLabels) return v as AppointmentStatusFilter;
  return first(legacyCanceled) === "1" ? "all" : "";
}

export function appointmentStatusWhere(status: AppointmentStatusFilter): Prisma.AppointmentWhereInput {
  if (status === "all") return {};
  if (status === "") return { status: { not: "CANCELED" } };
  return { status };
}

/** Opções do filtro "Situação" dos atendimentos (a primeira é a de valor vazio). */
export function appointmentStatusOptions(emptyLabel: string) {
  return [
    { value: "", label: emptyLabel },
    ...optionsOf(appointmentStatusLabels),
    { value: "all", label: "Todas, com cancelados" },
  ];
}

/** Condição dos filtros padrão sobre a tabela de atendimentos. */
export function appointmentFilterWhere(f: ScheduleFilters): Prisma.AppointmentWhereInput {
  const and: Prisma.AppointmentWhereInput[] = [];
  if (f.patientId) and.push({ patientId: f.patientId });
  if (f.professionalId) and.push({ professionalId: f.professionalId });
  if (f.specialtyId) and.push({ professional: { specialtyId: f.specialtyId } });
  if (f.kind) and.push({ engagement: { kind: f.kind } });
  // ABA: atendimentos sem lançamento contam como "não ABA"
  if (f.aba === "1") and.push({ engagement: { aba: true } });
  else if (f.aba === "0") and.push({ OR: [{ engagementId: null }, { engagement: { aba: false } }] });
  return and.length ? { AND: and } : {};
}

/** Condição dos filtros padrão sobre a tabela de lançamentos. */
export function engagementFilterWhere(f: ScheduleFilters): Prisma.EngagementWhereInput {
  return {
    ...(f.patientId ? { patientId: f.patientId } : {}),
    ...(f.professionalId ? { professionalId: f.professionalId } : {}),
    ...(f.specialtyId ? { professional: { specialtyId: f.specialtyId } } : {}),
    ...(f.kind ? { kind: f.kind } : {}),
    ...(f.aba ? { aba: f.aba === "1" } : {}),
  };
}
