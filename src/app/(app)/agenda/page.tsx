import Link from "next/link";
import { headers } from "next/headers";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Lock, Plus, TriangleAlert } from "lucide-react";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import {
  addDays, addMonths, formatDate, formatDateTime, formatTime, isDateString, localParts, monthName, monthTitle,
  startOfMonth, startOfWeek, todayString, weekday, weekdayName, weekdayShort, zoned,
} from "@/lib/dates";
import { appointmentStatusLabel, appointmentStatusLabels } from "@/lib/labels";
import { appointmentColors } from "@/lib/status";
import { FilterBar, FilterField, LinkButton, PageHeader, param } from "@/components/ui/primitives";
import { AgendaItem, type AgendaItemInfo } from "@/components/agenda-item";
import { getAccess } from "@/lib/auth";
import { levelOf } from "@/lib/access";
import { ownProfessionalId } from "@/lib/scope";
import { appointmentVars, whatsappNumber } from "@/lib/whatsapp";
import { WhatsappTemplatesProvider } from "@/components/whatsapp-templates";
import { AbaIcon } from "@/components/aba-badge";
import { AbaFilter, KindFilter, PatientFilter, ProfessionalFilter, SpecialtyFilter, StatusFilter } from "@/components/filter-fields";
import {
  appointmentFilterWhere, appointmentStatusOptions, appointmentStatusWhere, readAppointmentStatus, readScheduleFilters,
} from "@/lib/schedule-filters";
import { patientOption, professionalOptions } from "@/lib/filter-options";

export const metadata = { title: "Agenda" };

const HOUR_HEIGHT = 56;
type View = "day" | "week" | "month";

type Item = Prisma.AppointmentGetPayload<{
  include: {
    patient: { select: { id: true; name: true; phone: true; phone2: true; guardianPhone: true } };
    professional: { select: { name: true } };
    service: { select: { name: true } };
    engagement: { select: { id: true; number: true; aba: true; status: true; quantity: true } };
    evolution: { select: { id: true } };
    statusChangedBy: { select: { name: true } };
  };
}>;

/** Dados da janelinha de um atendimento. */
type ToInfo = (a: Item) => AgendaItemInfo;

export default async function AgendaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const today = todayString();
  // no celular a agenda abre na visão do dia (a semana não cabe na tela)
  const onPhone = /Android|iPhone|iPod|Mobile/i.test((await headers()).get("user-agent") ?? "");
  const view = (["day", "week", "month"] as const).find((v) => v === param(sp.view)) ?? (onPhone ? "day" : "week");
  const date = isDateString(param(sp.date)) ? param(sp.date)! : today;
  const access = await getAccess();
  // profissional logado (usuário comum ligado a um profissional): só enxerga os próprios atendimentos
  const own = access.user ? await ownProfessionalId(access.user.id) : null;
  // filtros padrão (os mesmos de Lançamentos e Atendimento): paciente, profissional, especialidade, tipo, ABA e situação
  const filters = readScheduleFilters(sp);
  if (own) {
    filters.professionalId = own;
    filters.specialtyId = "";
  }
  const status = readAppointmentStatus(sp.status, sp.canceled);
  const showCanceled = status === "all" || status === "CANCELED";
  const selectedId = param(sp.a);
  const canLaunch = levelOf(access, "LANCAMENTOS") === "EDIT";
  const canMoveAny = levelOf(access, "AGENDA") === "EDIT" || canLaunch;
  const me = access.user
    ? await db.user.findUnique({ where: { id: access.user.id }, select: { role: true, professionalId: true } })
    : null;

  // intervalo de dias exibido
  let days: string[];
  if (view === "day") days = [date];
  else if (view === "week") {
    const start = startOfWeek(date);
    days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  } else {
    const start = startOfWeek(startOfMonth(date));
    days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }
  const rangeStart = zoned(days[0], "00:00");
  const rangeEnd = zoned(addDays(days[days.length - 1], 1), "00:00");

  const [items, professionals, specialties, templates, patient] = await Promise.all([
    db.appointment.findMany({
      where: {
        AND: [{ startsAt: { gte: rangeStart, lt: rangeEnd } }, appointmentFilterWhere(filters), appointmentStatusWhere(status)],
      },
      orderBy: { startsAt: "asc" },
      include: {
        patient: { select: { id: true, name: true, phone: true, phone2: true, guardianPhone: true } },
        professional: { select: { name: true } },
        service: { select: { name: true } },
        engagement: { select: { id: true, number: true, aba: true, status: true, quantity: true } },
        evolution: { select: { id: true } },
        statusChangedBy: { select: { name: true } },
      },
    }),
    own ? Promise.resolve([]) : professionalOptions({ attends: true }),
    own ? Promise.resolve([]) : db.specialty.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    // modelos de mensagem do WhatsApp: o padrão primeiro, depois por nome
    db.messageTemplate.findMany({
      where: { active: true },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      select: { id: true, name: true, body: true, isDefault: true },
    }),
    patientOption(filters.patientId),
  ]);
  // conflitos de horário: outros atendimentos do mesmo profissional por cima (busca sem os filtros da tela)
  const professionalIds = [...new Set(items.map((i) => i.professionalId))];
  const busy = professionalIds.length
    ? await db.appointment.findMany({
        where: { professionalId: { in: professionalIds }, status: { not: "CANCELED" }, startsAt: { lt: rangeEnd }, endsAt: { gt: rangeStart } },
        orderBy: { startsAt: "asc" },
        select: { id: true, professionalId: true, startsAt: true, endsAt: true, patient: { select: { name: true } } },
      })
    : [];
  const busyByProfessional = new Map<string, typeof busy>();
  for (const b of busy) {
    const list = busyByProfessional.get(b.professionalId);
    if (list) list.push(b);
    else busyByProfessional.set(b.professionalId, [b]);
  }
  const conflicts = new Map<string, string[]>();
  for (const a of items) {
    if (a.status === "CANCELED") continue;
    const over = (busyByProfessional.get(a.professionalId) ?? []).filter(
      (b) => b.id !== a.id && b.startsAt < a.endsAt && b.endsAt > a.startsAt,
    );
    if (over.length) conflicts.set(a.id, over.map((b) => `${formatTime(b.startsAt)}–${formatTime(b.endsAt)} ${b.patient.name}`));
  }

  const whatsappTemplates = {
    templates: templates.map(({ id, name, body }) => ({ id, name, body })),
    defaultId: templates[0]?.id ?? null,
  };

  // ids para pré-preencher "Novo lançamento" com o paciente e o profissional filtrados
  const patientId = filters.patientId;
  const professionalId = filters.professionalId;

  // a tela de atendimento é do profissional do atendimento (ou do administrador)
  const toInfo: ToInfo = (a) => {
    const day = localParts(a.startsAt).date;
    // telefone do paciente; se faltar, o segundo telefone e, por fim, o do responsável
    const number = [a.patient.phone, a.patient.phone2, a.patient.guardianPhone].map(whatsappNumber).find(Boolean) ?? null;
    const whatsapp = number
      ? {
          number,
          vars: appointmentVars({
            patientName: a.patient.name,
            professionalName: a.professional.name,
            serviceName: a.service?.name ?? "Atendimento",
            weekday: weekdayName(day),
            date: formatDate(day),
            time: formatTime(a.startsAt),
          }),
        }
      : null;
    return {
    id: a.id,
    patientId: a.patient.id,
    patientName: a.patient.name,
    when: `${formatDate(localParts(a.startsAt).date)} ${formatTime(a.startsAt)}–${formatTime(a.endsAt)}`,
    serviceName: a.service?.name ?? "Atendimento",
    professionalName: a.professional.name,
    status: a.status,
    canceledBy: a.canceledBy,
    startsAt: a.startsAt,
    engagement: a.engagement ? { id: a.engagement.id, number: a.engagement.number, canceled: a.engagement.status === "CANCELED", sessions: a.engagement.quantity } : null,
    canEditEngagement: canLaunch && !!a.engagement,
    aba: !!a.engagement?.aba,
    endsAt: a.endsAt,
    exclusive: a.exclusive,
    conflicts: conflicts.get(a.id) ?? [],
    // arrastar/esticar só vale para atendimentos em aberto e para quem pode alterar a agenda
    canMove: canMoveAny && (a.status === "SCHEDULED" || a.status === "CONFIRMED"),
    // faz parte de uma repetição e ainda tem atendimentos depois deste
    hasFollowing: !!a.engagement && a.engagement.quantity > 1 && (a.sequence ?? 0) < a.engagement.quantity,
    hasEvolution: !!a.evolution,
    statusBy: a.statusChangedBy ? `${a.statusChangedBy.name}${a.statusChangedAt ? ` em ${formatDateTime(a.statusChangedAt)}` : ""}` : null,
    canAttend: !!me && (me.role === "ADMIN" || me.professionalId === a.professionalId),
    whatsapp,
    };
  };

  const byDay = new Map<string, Item[]>();
  for (const it of items) {
    const key = localParts(it.startsAt).date;
    byDay.set(key, [...(byDay.get(key) ?? []), it]);
  }

  // helpers de URL preservando filtros
  const build = (over: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const merged: Record<string, string | undefined> = {
      view, date, patientId: filters.patientId, professionalId: own ? "" : filters.professionalId, specialtyId: filters.specialtyId,
      kind: filters.kind, aba: filters.aba, status, ...over,
    };
    for (const [k, v] of Object.entries(merged)) if (v) q.set(k, v);
    return `/agenda?${q.toString()}`;
  };

  const prev = view === "month" ? addMonths(date, -1) : addDays(date, view === "week" ? -7 : -1);
  const next = view === "month" ? addMonths(date, 1) : addDays(date, view === "week" ? 7 : 1);

  const title =
    view === "month"
      ? monthTitle(date)
      : view === "day"
        ? `${weekdayName(date)}, ${formatDate(date)}`
        : `${formatDate(days[0])} a ${formatDate(days[6])}`;

  return (
    <WhatsappTemplatesProvider value={whatsappTemplates}>
      <PageHeader
        title="Agenda"
        description={own ? "Seus atendimentos. A agenda dos demais profissionais não aparece para o seu usuário." : undefined}
        actions={
          canLaunch ? (
            <LinkButton href={`/lancamentos/novo?date=${date}${professionalId ? `&professionalId=${professionalId}` : ""}${patientId ? `&patientId=${patientId}` : ""}`}>
              <Plus className="size-4" /> Novo lançamento
            </LinkButton>
          ) : undefined
        }
      />

      <div className="card mb-4 space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Link href={build({ date: prev, a: undefined })} className="btn btn-outline btn-sm" aria-label="Anterior">
              <ChevronLeft className="size-4" />
            </Link>
            <Link href={build({ date: today, a: undefined })} className="btn btn-outline btn-sm">Hoje</Link>
            <Link href={build({ date: next, a: undefined })} className="btn btn-outline btn-sm" aria-label="Próximo">
              <ChevronRight className="size-4" />
            </Link>
            <h2 className="ml-2 text-base capitalize">{title}</h2>
          </div>
          <div className="inline-flex rounded-lg border border-line p-0.5 text-sm">
            {(["day", "week", "month"] as const).map((v) => (
              <Link
                key={v}
                href={build({ view: v, a: undefined })}
                className={clsx(
                  "rounded-md px-3 py-1.5",
                  v === view ? "bg-brand-600 text-white" : "text-muted hover:text-ink",
                )}
              >
                {v === "day" ? "Dia" : v === "week" ? "Semana" : "Mês"}
              </Link>
            ))}
          </div>
        </div>

        <FilterBar action="/agenda" embedded clearHref={`/agenda?view=${view}`}>
          <input type="hidden" name="view" value={view} />
          <PatientFilter initial={patient} />
          {!own && (
            <>
              <ProfessionalFilter options={professionals} defaultValue={filters.professionalId} />
              <SpecialtyFilter options={specialties.map((s) => ({ value: s.id, label: s.name }))} defaultValue={filters.specialtyId} />
            </>
          )}
          <FilterField label="Ir para a data">
            <input type="date" name="date" defaultValue={date} className="input" />
          </FilterField>
          <KindFilter value={filters.kind} />
          <AbaFilter value={filters.aba} />
          <StatusFilter value={status} options={appointmentStatusOptions("Todas (sem cancelados)")} />
        </FilterBar>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {(Object.keys(appointmentColors) as (keyof typeof appointmentColors)[])
            .filter((s) => showCanceled || s !== "CANCELED")
            .map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="size-2.5 rounded-full" style={{ background: appointmentColors[s] }} />
                {appointmentStatusLabels[s]}
              </span>
            ))}
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <TriangleAlert className="size-3.5 text-amber-600" /> Conflito de horário
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Lock className="size-3.5" /> Horário bloqueado
          </span>
        </div>
      </div>

      {view === "month" ? (
        <MonthGrid days={days} month={date.slice(0, 7)} today={today} byDay={byDay} build={build} toInfo={toInfo} openId={selectedId} />
      ) : (
        <TimeGrid
          days={days} today={today} byDay={byDay} build={build} toInfo={toInfo} openId={selectedId}
          professionalId={professionalId} patientId={patientId} canLaunch={canLaunch}
        />
      )}

      {items.length === 0 && (
        <p className="mt-4 text-center text-sm text-muted">
          Nenhum atendimento em {view === "month" ? monthName(date) : "este período"} com os filtros atuais.
        </p>
      )}
    </WhatsappTemplatesProvider>
  );
}

type Build = (over: Record<string, string | undefined>) => string;

function MonthGrid({
  days, month, today, byDay, build, toInfo, openId,
}: { days: string[]; month: string; today: string; byDay: Map<string, Item[]>; build: Build; toInfo: ToInfo; openId?: string }) {
  const heads = days.slice(0, 7);
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <div className="grid min-w-[44rem] grid-cols-7 border-b border-line bg-canvas text-xs font-medium uppercase tracking-wide text-muted">
        {heads.map((d) => (
          <div key={d} className="px-3 py-2">{weekdayShort(d)}</div>
        ))}
      </div>
      <div className="grid min-w-[44rem] grid-cols-7">
        {days.map((d) => {
          const list = byDay.get(d) ?? [];
          const inMonth = d.startsWith(month);
          return (
            <div
              key={d}
              className={clsx("min-h-28 border-b border-r border-line p-1.5", !inMonth && "bg-canvas/60", weekday(d) === 6 && "border-r-0")}
            >
              <Link
                href={build({ view: "day", date: d, a: undefined })}
                className={clsx(
                  "mb-1 inline-flex size-6 items-center justify-center rounded-full text-xs",
                  d === today ? "bg-brand-600 font-semibold text-white" : inMonth ? "hover:bg-brand-50" : "text-muted",
                )}
              >
                {Number(d.slice(8))}
              </Link>
              <ul className="space-y-0.5">
                {list.slice(0, 3).map((a) => (
                  <li key={a.id}>
                    <AgendaItem
                      info={toInfo(a)}
                      defaultOpen={a.id === openId}
                      className={clsx(
                        "flex w-full items-center gap-1 truncate rounded px-1 py-0.5 text-left text-[11px] leading-tight hover:bg-brand-50",
                        a.status === "CANCELED" && "line-through opacity-60",
                      )}
                      title={`${formatTime(a.startsAt)} ${a.patient.name} — ${a.professional.name}`}
                    >
                      <span className="size-1.5 shrink-0 rounded-full" style={{ background: appointmentColors[a.status] }} />
                      <span className="tabular-nums text-muted">{formatTime(a.startsAt)}</span>
                      <SlotFlags conflict={!!toInfo(a).conflicts.length} blocked={a.exclusive} className="size-3" />
                      {a.engagement?.aba && <AbaIcon className="size-3 shrink-0 text-violet-700" />}
                      <span className="truncate">{a.patient.name}</span>
                    </AgendaItem>
                  </li>
                ))}
              </ul>
              {list.length > 3 && (
                <Link
                  href={build({ view: "day", date: d, a: undefined })}
                  className="mt-0.5 block px-1 text-[11px] font-medium text-brand-700 hover:underline"
                >
                  +{list.length - 3} mais
                </Link>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Marcas no card: triângulo = há outro atendimento do profissional no horário; cadeado = horário bloqueado. */
function SlotFlags({ conflict, blocked, className }: { conflict: boolean; blocked: boolean; className: string }) {
  return (
    <>
      {conflict && <TriangleAlert className={clsx(className, "shrink-0 text-amber-600")} aria-label="Conflito de horário" role="img" />}
      {blocked && <Lock className={clsx(className, "shrink-0")} aria-label="Horário bloqueado" role="img" />}
    </>
  );
}

/** Distribui eventos sobrepostos em colunas lado a lado. */
function layoutLanes(list: Item[]) {
  const sorted = [...list].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const placed: { item: Item; lane: number; lanes: number }[] = [];
  let cluster: { item: Item; lane: number }[] = [];
  let clusterEnd = 0;
  const laneEnds: number[] = [];

  const flush = () => {
    const lanes = laneEnds.length || 1;
    for (const c of cluster) placed.push({ ...c, lanes });
    cluster = [];
    laneEnds.length = 0;
  };

  for (const item of sorted) {
    const start = item.startsAt.getTime();
    if (cluster.length && start >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    laneEnds[lane] = item.endsAt.getTime();
    cluster.push({ item, lane });
    clusterEnd = Math.max(clusterEnd, item.endsAt.getTime());
  }
  flush();
  return placed;
}

function TimeGrid({
  days, today, byDay, build, toInfo, openId, professionalId, patientId, canLaunch,
}: {
  toInfo: ToInfo;
  openId?: string;
  canLaunch: boolean;
  days: string[];
  today: string;
  byDay: Map<string, Item[]>;
  build: Build;
  professionalId: string;
  patientId: string;
}) {
  const all = days.flatMap((d) => byDay.get(d) ?? []);
  let startHour = 7;
  let endHour = 20;
  for (const a of all) {
    const s = localParts(a.startsAt).time;
    const e = localParts(a.endsAt).time;
    startHour = Math.min(startHour, Number(s.slice(0, 2)));
    endHour = Math.max(endHour, Number(e.slice(0, 2)) + (Number(e.slice(3)) > 0 ? 1 : 0));
  }
  endHour = Math.min(24, Math.max(endHour, startHour + 1));
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const gridHeight = hours.length * HOUR_HEIGHT;
  const cols = days.length;

  const minutesOf = (d: Date) => {
    const t = localParts(d).time;
    return Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  };

  const newHref = (date: string, hour: number) =>
    `/lancamentos/novo?date=${date}&time=${String(hour).padStart(2, "0")}:00${professionalId ? `&professionalId=${professionalId}` : ""}${patientId ? `&patientId=${patientId}` : ""}`;

  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <div className={clsx(cols === 7 ? "min-w-[56rem]" : "min-w-[24rem]")}>
        <div className="grid border-b border-line bg-canvas" style={{ gridTemplateColumns: `3.5rem repeat(${cols}, minmax(0, 1fr))` }}>
          <div />
          {days.map((d) => (
            <Link
              key={d}
              href={build({ view: "day", date: d, a: undefined })}
              className={clsx("border-l border-line px-2 py-2 text-center text-xs", d === today && "bg-brand-50")}
            >
              <span className="block uppercase tracking-wide text-muted">{weekdayShort(d)}</span>
              <span className={clsx("text-sm font-semibold", d === today && "text-brand-700")}>{Number(d.slice(8))}</span>
            </Link>
          ))}
        </div>

        <div className="grid" style={{ gridTemplateColumns: `3.5rem repeat(${cols}, minmax(0, 1fr))` }}>
          <div>
            {hours.map((h) => (
              <div key={h} className="pr-2 text-right text-[11px] tabular-nums text-muted" style={{ height: HOUR_HEIGHT }}>
                <span className="relative -top-2">{String(h).padStart(2, "0")}:00</span>
              </div>
            ))}
          </div>

          {days.map((d) => {
            const placed = layoutLanes(byDay.get(d) ?? []);
            return (
              <div key={d} data-agenda-day={d} className={clsx("relative border-l border-line", d === today && "bg-brand-50/40")} style={{ height: gridHeight }}>
                {canLaunch && hours.map((h, i) => (
                  <Link
                    key={h}
                    href={newHref(d, h)}
                    aria-label={`Novo lançamento em ${formatDate(d)} às ${h}:00`}
                    className="absolute inset-x-0 border-t border-line/70 hover:bg-brand-100/40"
                    style={{ top: i * HOUR_HEIGHT, height: HOUR_HEIGHT }}
                  />
                ))}
                {placed.map(({ item: a, lane, lanes }) => {
                  const top = ((minutesOf(a.startsAt) - startHour * 60) / 60) * HOUR_HEIGHT;
                  const height = Math.max(((minutesOf(a.endsAt) - minutesOf(a.startsAt)) / 60) * HOUR_HEIGHT, 24);
                  return (
                    <AgendaItem
                      key={a.id}
                      info={toInfo(a)}
                      defaultOpen={a.id === openId}
                      drag={{ startHour, endHour, hourHeight: HOUR_HEIGHT }}
                      className={clsx(
                        "absolute overflow-hidden rounded-md border-l-4 px-1.5 py-1 text-left text-[11px] leading-tight shadow-xs transition hover:z-10 hover:shadow-md",
                        a.status === "CANCELED" && "line-through opacity-60",
                      )}
                      style={{
                        top,
                        height,
                        left: `calc(${(lane / lanes) * 100}% + 1px)`,
                        width: `calc(${100 / lanes}% - 3px)`,
                        borderColor: appointmentColors[a.status],
                        background: `${appointmentColors[a.status]}26`,
                      }}
                      title={`${a.patient.name} — ${a.professional.name} (${appointmentStatusLabel(a.status, a.canceledBy)})`}
                    >
                      <span className="flex items-center gap-1 font-semibold">
                        <SlotFlags conflict={!!toInfo(a).conflicts.length} blocked={a.exclusive} className="size-3.5" />
                        {a.engagement?.aba && <AbaIcon className="size-3.5 shrink-0 text-violet-700" />}
                        <span className="truncate">{formatTime(a.startsAt)} {a.patient.name}</span>
                      </span>
                      <span className="block truncate text-muted">
                        {a.service?.name ?? "Atendimento"} · {a.professional.name}
                      </span>
                    </AgendaItem>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
