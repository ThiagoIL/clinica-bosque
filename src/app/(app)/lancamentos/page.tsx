import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { addDays, formatDateTime, isDateString, zoned } from "@/lib/dates";
import { attendanceKindLabels, engagementStatusLabels, recurrenceLabels, optionsOf } from "@/lib/labels";
import { engagementTone } from "@/lib/status";
import { requireUser } from "@/lib/auth";
import { ownProfessionalId } from "@/lib/scope";
import { Badge, EmptyState, FilterBar, LinkButton, PageHeader, Pagination, param } from "@/components/ui/primitives";
import { AbaBadge } from "@/components/aba-badge";
import { AbaFilter, KindFilter, PatientFilter, PeriodFilter, ProfessionalFilter, SpecialtyFilter, StatusFilter } from "@/components/filter-fields";
import { engagementFilterWhere, readScheduleFilters } from "@/lib/schedule-filters";
import { patientOption, professionalOptions } from "@/lib/filter-options";

export const metadata = { title: "Lançamentos" };
const PAGE_SIZE = 20;

export default async function EngagementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  // o profissional logado só vê os próprios lançamentos
  const own = await ownProfessionalId((await requireUser()).id);
  const status = param(sp.status) ?? "";
  // filtros padrão (iguais aos da agenda); o profissional logado só vê os próprios lançamentos
  const filters = readScheduleFilters(sp);
  if (own) {
    filters.professionalId = own;
    filters.specialtyId = "";
  }
  const from = isDateString(param(sp.from)) ? param(sp.from)! : "";
  const to = isDateString(param(sp.to)) ? param(sp.to)! : "";
  const page = Math.max(1, Number(param(sp.page)) || 1);

  const where: Prisma.EngagementWhereInput = {
    ...(status ? { status: status as "ACTIVE" | "COMPLETED" | "CANCELED" } : {}),
    ...engagementFilterWhere(filters),
    // período: lançamentos com algum atendimento entre as datas
    ...(from || to
      ? {
          appointments: {
            some: {
              startsAt: {
                ...(from ? { gte: zoned(from, "00:00") } : {}),
                ...(to ? { lt: zoned(addDays(to, 1), "00:00") } : {}),
              },
            },
          },
        }
      : {}),
  };

  const [items, total, professionals, specialties, patient] = await Promise.all([
    db.engagement.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        patient: { select: { name: true } },
        professional: { select: { name: true } },
        service: { select: { name: true } },
        appointments: { select: { startsAt: true }, orderBy: { startsAt: "asc" }, take: 1 },
      },
    }),
    db.engagement.count({ where }),
    own ? Promise.resolve([]) : professionalOptions({ attends: true }),
    own ? Promise.resolve([]) : db.specialty.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    patientOption(filters.patientId),
  ]);

  return (
    <>
      <PageHeader
        title="Lançamentos"
        description={own ? "Os seus lançamentos de consultas, sessões e terapias." : "Consultas, sessões e terapias lançadas para os pacientes."}
        actions={
          <LinkButton href="/lancamentos/novo">
            <Plus className="size-4" /> Novo lançamento
          </LinkButton>
        }
      />

      <FilterBar action="/lancamentos">
        <PatientFilter initial={patient} />
        {!own && (
          <>
            <ProfessionalFilter options={professionals} defaultValue={filters.professionalId} />
            <SpecialtyFilter options={specialties.map((s) => ({ value: s.id, label: s.name }))} defaultValue={filters.specialtyId} />
          </>
        )}
        <PeriodFilter from={from} to={to} />
        <KindFilter value={filters.kind} />
        <AbaFilter value={filters.aba} />
        <StatusFilter
          value={status}
          options={[{ value: "", label: "Todas" }, ...optionsOf(engagementStatusLabels)]}
        />
      </FilterBar>

      {items.length === 0 ? (
        <EmptyState
          title="Nenhum lançamento encontrado"
          action={<LinkButton href="/lancamentos/novo">Novo lançamento</LinkButton>}
        />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Nº</th><th>Paciente</th><th>Serviço</th><th>Profissional</th><th>Início</th>
                <th>Sessões</th><th className="text-right">Total</th><th>Situação</th><th />
              </tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <tr key={e.id}>
                  <td className="tabular-nums text-muted">#{e.number}</td>
                  <td>
                    <Link href={`/lancamentos/${e.id}`} className="font-medium text-brand-800 hover:underline">
                      {e.patient.name}
                    </Link>
                    {e.aba && <span className="ml-2 align-middle"><AbaBadge /></span>}
                  </td>
                  <td>
                    {e.service.name}
                    <p className="text-xs text-muted">{attendanceKindLabels[e.kind]} · {recurrenceLabels[e.recurrence].split(" (")[0]}</p>
                  </td>
                  <td>{e.professional.name}</td>
                  <td className="whitespace-nowrap">{e.appointments[0] ? formatDateTime(e.appointments[0].startsAt) : "—"}</td>
                  <td className="tabular-nums">{e.quantity}</td>
                  <td className="text-right tabular-nums">{formatMoney(e.totalCents)}</td>
                  <td><Badge tone={engagementTone(e.status)}>{engagementStatusLabels[e.status]}</Badge></td>
                  <td className="whitespace-nowrap text-right">
                    <Link
                      href={e.status === "CANCELED" ? `/lancamentos/${e.id}` : `/lancamentos/${e.id}/editar`}
                      className="text-sm text-brand-700 hover:underline"
                    >
                      Editar
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        page={page} pageSize={PAGE_SIZE} total={total} basePath="/lancamentos"
        params={{ status, patientId: filters.patientId, professionalId: own ? "" : filters.professionalId, specialtyId: filters.specialtyId, kind: filters.kind, aba: filters.aba, from, to }}
      />
    </>
  );
}
