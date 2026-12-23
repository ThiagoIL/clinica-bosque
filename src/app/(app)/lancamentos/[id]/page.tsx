import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatDate, formatDateTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { WEEKDAY_OPTIONS, appointmentStatusLabel, attendanceKindLabels, billingModeLabels, engagementStatusLabels, ownershipLabels, recurrenceLabels } from "@/lib/labels";
import { appointmentTone, engagementTone, entryDisplayStatus } from "@/lib/status";
import { ActionForm, ConfirmSubmit, SubmitButton } from "@/components/ui/form-kit";
import { Badge, Card, LinkButton, PageHeader } from "@/components/ui/primitives";
import { AbaBadge } from "@/components/aba-badge";
import { AppointmentActions } from "@/components/appointment-actions";
import { cancelEngagement, deleteEngagement, setSeparateFromMonthly } from "../actions";
import { getAccess } from "@/lib/auth";
import { levelOf } from "@/lib/access";
import { ownProfessionalId } from "@/lib/scope";
import { patientFixedMonthly } from "@/lib/monthly";

export const metadata = { title: "Lançamento" };

export default async function EngagementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const engagement = await db.engagement.findUnique({
    where: { id },
    include: {
      patient: { select: { id: true, name: true } },
      professional: { select: { id: true, name: true } },
      service: { select: { name: true } },
      healthPlan: { select: { name: true } },
      appointments: { orderBy: { startsAt: "asc" } },
      entries: { orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }] },
    },
  });
  if (!engagement) notFound();

  const access = await getAccess();
  // o profissional logado só vê os próprios lançamentos
  const own = access.user ? await ownProfessionalId(access.user.id) : null;
  if (own && own !== engagement.professionalId) notFound();

  const canFinance = levelOf(access, "FINANCEIRO") !== "NONE";
  // paciente com mensalidade fixa de todos os serviços em OUTRO lançamento: este está incluído nela
  const isFixedMonthly = engagement.billingMode === "MONTHLY" && engagement.monthlyScope === "PATIENT";
  const otherFixed =
    engagement.ownership === "CLINIC" && !isFixedMonthly && engagement.status !== "CANCELED"
      ? await patientFixedMonthly(db, engagement.patientId, engagement.id)
      : null;
  const coveredBy = engagement.separateFromMonthly ? null : otherFixed;
  const separateFrom = engagement.separateFromMonthly ? otherFixed : null;
  const canEdit = levelOf(access, "LANCAMENTOS") === "EDIT";
  const paid = engagement.entries.filter((e) => e.status === "PAID").reduce((s, e) => s + (e.paidAmountCents ?? 0), 0);
  const open = engagement.entries.filter((e) => e.status === "PENDING").reduce((s, e) => s + e.amountCents, 0);

  return (
    <>
      <PageHeader
        title={`Lançamento #${engagement.number}`}
        description={`${engagement.service.name} · ${engagement.patient.name}`}
        back={{ href: "/lancamentos", label: "Lançamentos" }}
        actions={
          <>
            {engagement.aba && <AbaBadge />}
            <Badge tone={engagementTone(engagement.status)}>{engagementStatusLabels[engagement.status]}</Badge>
            {engagement.status !== "CANCELED" && (
              <LinkButton href={`/lancamentos/${engagement.id}/editar`} variant="outline">Editar</LinkButton>
            )}
          </>
        }
      />

      <div className="mb-6 grid gap-4 md:grid-cols-2">
        <Card title="Resumo">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Info label="Paciente">
              <Link href={`/pacientes/${engagement.patient.id}`} className="text-brand-700 hover:underline">
                {engagement.patient.name}
              </Link>
            </Info>
            <Info label="Profissional">{engagement.professional.name}</Info>
            <Info label="Serviço">{engagement.service.name}</Info>
            <Info label="Tipo">
              <Badge tone={engagement.kind === "RETURN" ? "amber" : "gray"}>{attendanceKindLabels[engagement.kind]}</Badge>
            </Info>
            <Info label="Plano de saúde">{engagement.healthPlan?.name ?? "—"}</Info>
            <Info label="Repetição">
              {recurrenceLabels[engagement.recurrence].split(" (")[0]}
              {engagement.weekdays.length > 0 && (
                <span className="block text-xs text-muted">
                  {WEEKDAY_OPTIONS.filter((d) => engagement.weekdays.includes(d.value)).map((d) => d.label).join(", ")}
                </span>
              )}
              {engagement.untilDate && (
                <span className="block text-xs text-muted">até {formatDate(engagement.untilDate)}</span>
              )}
            </Info>
            <Info label="Atendimento">{ownershipLabels[engagement.ownership]}</Info>
            <Info label="Sessões">
              {engagement.billingMode === "MONTHLY"
                ? `${engagement.quantity} · mensalidade de ${formatMoney(engagement.unitPriceCents)}`
                : `${engagement.quantity} × ${formatMoney(engagement.unitPriceCents)}`}
            </Info>
            <Info label="Desconto">{formatMoney(engagement.discountCents)}</Info>
            <Info label="Total"><strong>{formatMoney(engagement.totalCents)}</strong></Info>
            <Info label="Cobrança">
              {engagement.ownership === "PROFESSIONAL"
                ? "Paga direto ao profissional"
                : coveredBy
                  ? `Incluída na mensalidade fixa do paciente (#${coveredBy.number})`
                  : separateFrom
                    ? `${billingModeLabels[engagement.billingMode]}, à parte da mensalidade`
                    : billingModeLabels[engagement.billingMode]}
            </Info>
          </dl>
          {engagement.notes && <p className="mt-4 whitespace-pre-wrap text-sm text-muted">{engagement.notes}</p>}
        </Card>

        {canFinance && (
        <Card title="Financeiro">
          {coveredBy && (
            <p className="mb-3 rounded-lg bg-accent-50 px-3 py-2 text-xs text-accent-700">
              Este paciente tem <strong>mensalidade fixa de todos os serviços</strong>{" "}
              (<Link href={`/lancamentos/${coveredBy.id}`} className="font-semibold underline">lançamento #{coveredBy.number}</Link>,{" "}
              {formatMoney(coveredBy.unitPriceCents)} por mês): este lançamento está incluído nela e não gera conta a receber própria.
            </p>
          )}
          {coveredBy && canEdit && (
            <ActionForm action={setSeparateFromMonthly} className="mb-3">
              <input type="hidden" name="id" value={engagement.id} />
              <input type="hidden" name="separate" value="1" />
              <SubmitButton size="sm" variant="outline">Cobrar este serviço à parte</SubmitButton>
              <p className="mt-1 text-xs text-muted">
                As cobranças canceladas por causa da mensalidade voltam a ficar em aberto.
                {engagement.unitPriceCents === 0 && " Depois, informe o valor por sessão em Editar."}
              </p>
            </ActionForm>
          )}
          {separateFrom && (
            <div className="mb-3 rounded-lg bg-canvas px-3 py-2 text-xs text-muted">
              <p>
                Cobrado <strong>à parte</strong> da mensalidade fixa do paciente{" "}
                (<Link href={`/lancamentos/${separateFrom.id}`} className="font-semibold text-brand-700 underline">lançamento #{separateFrom.number}</Link>).
              </p>
              {canEdit && (
                <ActionForm action={setSeparateFromMonthly} className="mt-2">
                  <input type="hidden" name="id" value={engagement.id} />
                  <input type="hidden" name="separate" value="0" />
                  <ConfirmSubmit variant="outline" message="Incluir na mensalidade fixa? As cobranças em aberto deste lançamento serão canceladas.">
                    Incluir na mensalidade
                  </ConfirmSubmit>
                </ActionForm>
              )}
            </div>
          )}
          {engagement.aba && engagement.billingMode !== "MONTHLY" && engagement.status !== "CANCELED" && (
            <p className="mb-3 rounded-lg bg-accent-50 px-3 py-2 text-xs text-accent-700">
              Lançamento ABA sem mensalidade.{" "}
              <Link href={`/lancamentos/${engagement.id}/editar`} className="font-semibold underline">Informar a mensalidade</Link>
            </p>
          )}
          {engagement.billingMode === "MONTHLY" && engagement.ownership === "CLINIC" && (
            <p className="mb-3 rounded-lg bg-canvas px-3 py-2 text-xs text-muted">
              {engagement.monthlyScope === "SERVICE" ? (
                <>
                  Mensalidade <strong>só deste serviço</strong>: há <strong>uma conta a receber por mês</strong> de {engagement.service.name},
                  não importa quantos atendimentos ou lançamentos.
                </>
              ) : (
                <>
                  Mensalidade <strong>de todos os serviços do paciente</strong>: há <strong>uma conta a receber por mês</strong>, que junta
                  todos os lançamentos dele nesse tipo de mensalidade (serviços diferentes não cobram em dobro).
                </>
              )}{" "}
              <Link href={`/financeiro/receber?party=${engagement.patient.id}&status=all`} className="font-semibold text-brand-700 underline">
                Ver as contas do paciente
              </Link>
            </p>
          )}
          <div className="mb-3 grid grid-cols-2 gap-3 text-sm">
            <Info label="Recebido"><span className="font-semibold text-brand-700">{formatMoney(paid)}</span></Info>
            <Info label="Em aberto"><span className="font-semibold text-amber-600">{formatMoney(open)}</span></Info>
          </div>
          <ul className="divide-y divide-line text-sm">
            {engagement.entries.map((e) => {
              const st = entryDisplayStatus(e);
              return (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                  <Link href={`/financeiro/receber/${e.id}`} className="min-w-0 hover:underline">
                    <p className="truncate">{e.description}</p>
                    <p className="text-xs text-muted">Vence em {formatDate(e.dueDate)}</p>
                  </Link>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="tabular-nums">{formatMoney(e.amountCents)}</span>
                    <Badge tone={st.tone}>{st.label}</Badge>
                  </div>
                </li>
              );
            })}
            {engagement.entries.length === 0 && <li className="py-2 text-muted">Sem cobranças geradas.</li>}
          </ul>
        </Card>
        )}
      </div>

      <Card title="Atendimentos" padded={false}>
        <ul className="divide-y divide-line">
          {engagement.appointments.map((a) => (
            <li key={a.id} className="px-5 py-3">
              <details>
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 text-sm">
                  <span className="font-medium">
                    {a.sequence ? `Sessão ${a.sequence}/${engagement.quantity} · ` : ""}
                    {formatDateTime(a.startsAt)}
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="tabular-nums text-muted">{formatMoney(a.priceCents)}</span>
                    <Badge tone={appointmentTone(a.status)}>{appointmentStatusLabel(a.status, a.canceledBy)}</Badge>
                  </span>
                </summary>
                <div className="mt-3 rounded-lg bg-canvas p-4">
                  <AppointmentActions appointment={a} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      </Card>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {engagement.status !== "CANCELED" && (
          <ActionForm action={cancelEngagement}>
            <input type="hidden" name="id" value={engagement.id} />
            <ConfirmSubmit message="Cancelar o lançamento? Os atendimentos futuros e as cobranças em aberto serão cancelados.">
              Cancelar lançamento
            </ConfirmSubmit>
          </ActionForm>
        )}
        <ActionForm action={deleteEngagement}>
          <input type="hidden" name="id" value={engagement.id} />
          <input type="hidden" name="redirect" value="1" />
          <ConfirmSubmit
            variant="outline"
            message={`Excluir o lançamento #${engagement.number}? Os ${engagement.appointments.length} atendimento(s) e as cobranças dele serão removidos. Para manter o histórico, use “Cancelar lançamento”.`}
          >
            Excluir lançamento
          </ConfirmSubmit>
        </ActionForm>
      </div>
    </>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
