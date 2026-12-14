import Link from "next/link";
import { headers } from "next/headers";
import clsx from "clsx";
import { CalendarDays, ChevronLeft, ChevronRight, Lock, Plus, TriangleAlert, Users } from "lucide-react";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import {
  addDays, addMonths, formatDate, formatDateTime, formatTime, isDateString, localParts, monthName, monthTitle,
  startOfMonth, startOfWeek, todayString, weekday, weekdayName, weekdayShort, zoned,
} from "@/lib/dates";
import { appointmentStatusLabel, appointmentStatusLabels } from "@/lib/labels";
import { appointmentColors } from "@/lib/status";
import { patientColor } from "@/lib/patient-color";
import { FilterBar, FilterField, LinkButton, PageHeader, param } from "@/components/ui/primitives";
import { AgendaItem, type AgendaItemInfo } from "@/components/agenda-item";
import { AgendaEvent, NewEventButton, type EventInfo } from "@/components/agenda-event";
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

/** Eventos dos profissionais por dia e o que a janelinha deles precisa. */
type Events = {
  byDay: Map<string, EventInfo[]>;
  professionals: { value: string; label: string }[];
  locked: { id: string; name: string } | null;
  canEdit: boolean;
};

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
  // eventos dos profissionais: não têm paciente, então somem quando se filtra por paciente, tipo, ABA ou situação
  const showEvents = !filters.patientId && !filters.kind && !filters.aba && (status === "" || status === "all");
  const events = showEvents
    ? await db.professionalEvent.findMany({
        where: {
          startsAt: { lt: rangeEnd },
          endsAt: { gt: rangeStart },
          ...(filters.professionalId ? { professionalId: filters.professionalId } : {}),
          ...(filters.specialtyId ? { professional: { specialtyId: filters.specialtyId } } : {}),
        },
        orderBy: { startsAt: "asc" },
        include: { professional: { select: { name: true } } },
      })
    : [];
  const locked = own ? await db.professional.findUnique({ where: { id: own }, select: { id: true, name: true } }) : null;

  // conflitos de horário: o que mais o mesmo profissional tem por cima (busca sem os filtros da tela)
  const professionalIds = [...new Set([...items.map((i) => i.professionalId), ...events.map((e) => e.professionalId)])];
  const inRange = { professionalId: { in: professionalIds }, startsAt: { lt: rangeEnd }, endsAt: { gt: rangeStart } };
  const [busyAppointments, busyEvents] = professionalIds.length
    ? await Promise.all([
        db.appointment.findMany({
          where: { ...inRange, status: { not: "CANCELED" } },
          select: { id: true, professionalId: true, startsAt: true, endsAt: true, isGroup: true, patient: { select: { name: true } } },
        }),
        db.professionalEvent.findMany({ where: inRange, select: { id: true, professionalId: true, startsAt: true, endsAt: true, title: true } }),
      ])
    : [[], []];
  const busyByProfessional = new Map<string, { id: string; startsAt: Date; endsAt: Date; name: string; isGroup: boolean }[]>();
  for (const b of [
    ...busyAppointments.map((a) => ({ ...a, name: a.patient.name })),
    ...busyEvents.map((e) => ({ ...e, name: `Evento: ${e.title}`, isGroup: false })),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    const list = busyByProfessional.get(b.professionalId);
    if (list) list.push(b);
    else busyByProfessional.set(b.professionalId, [b]);
  }
  // atendimentos em grupo no mesmo horário (e com o mesmo profissional) não são conflito entre si
  const overlapsOf = (x: { id: string; professionalId: string; startsAt: Date; endsAt: Date; isGroup?: boolean }) =>
    (busyByProfessional.get(x.professionalId) ?? [])
      .filter((b) => b.id !== x.id && b.startsAt < x.endsAt && b.endsAt > x.startsAt)
      .filter((b) => !(x.isGroup && b.isGroup && b.startsAt.getTime() === x.startsAt.getTime() && b.endsAt.getTime() === x.endsAt.getTime()))
      .map((b) => `${formatTime(b.startsAt)}–${formatTime(b.endsAt)} ${b.name}`);
  const conflicts = new Map<string, string[]>();
  for (const a of items) {
    if (a.status === "CANCELED") continue;
    const over = overlapsOf(a);
    if (over.length) conflicts.set(a.id, over);
  }

  const eventsByDay = new Map<string, EventInfo[]>();
  for (const e of events) {
    const start = localParts(e.startsAt);
    const finish = localParts(e.endsAt);
    const info: EventInfo = {
      id: e.id,
      professionalId: e.professionalId,
      professionalName: e.professional.name,
      title: e.title,
      description: e.description,
      date: start.date,
      start: start.time,
      end: finish.time,
      when: `${formatDate(start.date)} ${start.time}–${finish.time}`,
      blocks: e.blocks,
      conflicts: overlapsOf(e),
    };
    eventsByDay.set(start.date, [...(eventsByDay.get(start.date) ?? []), info]);
  }
  const canEditAgenda = canMoveAny;

  // voltou de um "Novo lançamento" feito por aqui: mostra o que foi criado
  const createdNumber = Number(param(sp.criado));
  const created = Number.isInteger(createdNumber) && createdNumber > 0
    ? await db.engagement.findUnique({ where: { number: createdNumber }, select: { id: true, patient: { select: { name: true } } } })
    : null;
  const eventContext: Events = { byDay: eventsByDay, professionals, locked, canEdit: canEditAgenda };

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
    isGroup: a.isGroup,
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
        actions={
          canEditAgenda || canLaunch ? (
            <>
              {canEditAgenda && (
                <NewEventButton professionals={professionals} locked={locked} defaultDate={date} defaultProfessionalId={professionalId || undefined} />
              )}
              {canLaunch && (
                <LinkButton href={`/lancamentos/novo?date=${date}${professionalId ? `&professionalId=${professionalId}` : ""}${patientId ? `&patientId=${patientId}` : ""}&voltar=${encodeURIComponent(build({}))}`}>
                  <Plus className="size-4" /> Novo lançamento
                </LinkButton>
              )}
            </>
          ) : undefined
        }
      />

      {created && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2.5 text-sm text-brand-800">
          <span>Lançamento #{createdNumber} de <strong>{created.patient.name}</strong> criado.</span>
          <Link href={`/lancamentos/${created.id}`} className="underline">Ver lançamento</Link>
          <Link href={build({})} className="ml-auto text-xs underline" aria-label="Fechar o aviso">Fechar</Link>
        </div>
      )}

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
          <span className="font-medium text-ink">Cada paciente tem uma cor; a barra da esquerda mostra a situação:</span>
          {(Object.keys(appointmentColors) as (keyof typeof appointmentColors)[])
            .filter((s) => showCanceled || s !== "CANCELED")
            .map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="size-2.5 rounded-full" style={{ background: appointmentColors[s] }} />
                {appointmentStatusLabels[s]}
              </span>
            ))}
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Users className="size-3.5" /> Atendimento em grupo
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <TriangleAlert className="size-3.5 text-amber-600" /> Conflito de horário
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Lock className="size-3.5" /> Horário bloqueado
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <CalendarDays className="size-3.5 text-violet-700" /> Evento do profissional
          </span>
        </div>
      </div>

      {view === "month" ? (
        <MonthGrid events={eventContext} days={days} month={date.slice(0, 7)} today={today} byDay={byDay} build={build} toInfo={toInfo} openId={selectedId} />
      ) : (
        <TimeGrid
          events={eventContext}
          days={days} today={today} byDay={byDay} build={build} toInfo={toInfo} openId={selectedId}
          professionalId={professionalId} patientId={patientId} canLaunch={canLaunch}
        />
      )}

      {items.length === 0 && events.length === 0 && (
        <p className="mt-4 text-center text-sm text-muted">
          Nenhum atendimento em {view === "month" ? monthName(date) : "este período"} com os filtros atuais.
        </p>
      )}
    </WhatsappTemplatesProvider>
  );
}

type Build = (over: Record<string, string | undefined>) => string;

function MonthGrid({
  days, month, today, byDay, build, toInfo, openId, events,
}: { days: string[]; month: string; today: string; byDay: Map<string, Item[]>; build: Build; toInfo: ToInfo; openId?: string; events: Events }) {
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
          const dayEvents = events.byDay.get(d) ?? [];
          // os eventos aparecem primeiro; o dia mostra até 3 itens no total
          const shownEvents = dayEvents.slice(0, 3);
          const shown = list.slice(0, 3 - shownEvents.length);
          const hidden = list.length + dayEvents.length - shown.length - shownEvents.length;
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
                {shownEvents.map((e) => (
                  <li key={e.id}>
                    <AgendaEvent
                      info={e} professionals={events.professionals} locked={events.locked} canEdit={events.canEdit}
                      className="flex w-full items-center gap-1 truncate rounded bg-violet-50 px-1 py-0.5 text-left text-[11px] leading-tight text-violet-900 hover:bg-violet-100"
                      title={`${e.start} ${e.title} — ${e.professionalName}`}
                    >
                      <CalendarDays className="size-3 shrink-0" />
                      <span className="tabular-nums">{e.start}</span>
                      <SlotFlags conflict={e.conflicts.length > 0} blocked={e.blocks} className="size-3" />
                      <span className="truncate">{e.title}</span>
                    </AgendaEvent>
                  </li>
                ))}
                {shown.map((a) => (
                  <li key={a.id}>
                    <AgendaItem
                      info={toInfo(a)}
                      defaultOpen={a.id === openId}
                      className={clsx(
                        "flex w-full items-center gap-1 truncate rounded px-1 py-0.5 text-left text-[11px] leading-tight hover:brightness-95",
                        a.status === "CANCELED" && "line-through opacity-60",
                      )}
                      style={{ background: patientColor(a.patient.id).soft }}
                      title={`${formatTime(a.startsAt)} ${a.patient.name} — ${a.professional.name}`}
                    >
                      <span className="size-1.5 shrink-0 rounded-full" style={{ background: appointmentColors[a.status] }} />
                      <span className="tabular-nums text-muted">{formatTime(a.startsAt)}</span>
                      <SlotFlags conflict={!!toInfo(a).conflicts.length} blocked={a.exclusive} group={a.isGroup} className="size-3" />
                      {a.engagement?.aba && <AbaIcon className="size-3 shrink-0 text-violet-700" />}
                      <span className="truncate">{a.patient.name}</span>
                    </AgendaItem>
                  </li>
                ))}
              </ul>
              {hidden > 0 && (
                <Link
                  href={build({ view: "day", date: d, a: undefined })}
                  className="mt-0.5 block px-1 text-[11px] font-medium text-brand-700 hover:underline"
                >
                  +{hidden} mais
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
function SlotFlags({ conflict, blocked, group, className }: { conflict: boolean; blocked: boolean; group?: boolean; className: string }) {
  return (
    <>
      {group && <Users className={clsx(className, "shrink-0")} aria-label="Atendimento em grupo" role="img" />}
      {conflict && <TriangleAlert className={clsx(className, "shrink-0 text-amber-600")} aria-label="Conflito de horário" role="img" />}
      {blocked && <Lock className={clsx(className, "shrink-0")} aria-label="Horário bloqueado" role="img" />}
    </>
  );
}

/** Distribui eventos sobrepostos em colunas lado a lado. */
function layoutLanes<T extends { startsAt: Date; endsAt: Date }>(list: T[]) {
  const sorted = [...list].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const placed: { item: T; lane: number; lanes: number }[] = [];
  let cluster: { item: T; lane: number }[] = [];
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
  days, today, byDay, build, toInfo, openId, professionalId, patientId, canLaunch, events,
}: {
  events: Events;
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
  const all = [
    ...days.flatMap((d) => byDay.get(d) ?? []).map((a) => ({ s: localParts(a.startsAt).time, e: localParts(a.endsAt).time })),
    ...days.flatMap((d) => events.byDay.get(d) ?? []).map((ev) => ({ s: ev.start, e: ev.end })),
  ];
  let startHour = 7;
  let endHour = 20;
  for (const { s, e } of all) {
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
    `/lancamentos/novo?date=${date}&time=${String(hour).padStart(2, "0")}:00${professionalId ? `&professionalId=${professionalId}` : ""}${patientId ? `&patientId=${patientId}` : ""}&voltar=${encodeURIComponent(build({}))}`;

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
              <span className={clsx("text-sm font-semibold tabular-nums", d === today && "text-brand-700")}>{formatDate(d).slice(0, 5)}</span>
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
            const placed = layoutLanes([
              ...(byDay.get(d) ?? []).map((a) => ({ startsAt: a.startsAt, endsAt: a.endsAt, appointment: a, event: null })),
              ...(events.byDay.get(d) ?? []).map((e) => ({
                startsAt: zoned(e.date, e.start), endsAt: zoned(e.date, e.end), appointment: null, event: e,
              })),
            ]);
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
                {placed.map(({ item, lane, lanes }) => {
                  const top = ((minutesOf(item.startsAt) - startHour * 60) / 60) * HOUR_HEIGHT;
                  const height = Math.max(((minutesOf(item.endsAt) - minutesOf(item.startsAt)) / 60) * HOUR_HEIGHT, 24);
                  const box = { top, height, left: `calc(${(lane / lanes) * 100}% + 1px)`, width: `calc(${100 / lanes}% - 3px)` };
                  if (item.event) {
                    const e = item.event;
                    return (
                      <AgendaEvent
                        key={e.id} info={e} professionals={events.professionals} locked={events.locked} canEdit={events.canEdit}
                        className="absolute flex flex-col justify-start overflow-hidden rounded-md border border-dashed border-violet-400 bg-violet-100 px-1.5 py-1 text-left text-[11px] leading-tight text-violet-950 shadow-xs transition hover:z-10 hover:shadow-md"
                        style={box}
                        title={`Evento: ${e.title} — ${e.professionalName}`}
                      >
                        <span className="flex w-full items-center gap-1 font-semibold">
                          <CalendarDays className="size-3.5 shrink-0" />
                          <SlotFlags conflict={e.conflicts.length > 0} blocked={e.blocks} className="size-3.5" />
                          <span className="truncate">{e.start} {e.title}</span>
                        </span>
                        <span className="block w-full truncate opacity-75">{e.professionalName}</span>
                      </AgendaEvent>
                    );
                  }
                  const a = item.appointment!;
                  return (
                    <AgendaItem
                      key={a.id}
                      info={toInfo(a)}
                      defaultOpen={a.id === openId}
                      drag={{ startHour, endHour, hourHeight: HOUR_HEIGHT }}
                      className={clsx(
                        "absolute overflow-hidden rounded-md border border-l-4 px-1.5 py-1 text-left text-[11px] leading-tight shadow-xs transition hover:z-10 hover:shadow-md",
                        a.status === "CANCELED" && "line-through opacity-60",
                      )}
                      style={{
                        ...box,
                        background: patientColor(a.patient.id).soft,
                        borderTopColor: patientColor(a.patient.id).line,
                        borderRightColor: patientColor(a.patient.id).line,
                        borderBottomColor: patientColor(a.patient.id).line,
                        borderLeftColor: appointmentColors[a.status],
                      }}
                      title={`${a.patient.name} — ${a.professional.name} (${appointmentStatusLabel(a.status, a.canceledBy)})`}
                    >
                      <span className="flex items-center gap-1 font-semibold">
                        <SlotFlags conflict={!!toInfo(a).conflicts.length} blocked={a.exclusive} group={a.isGroup} className="size-3.5" />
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
