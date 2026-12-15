import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { ownProfessionalId } from "@/lib/scope";
import { isDateString, isTimeString, todayString } from "@/lib/dates";
import { PageHeader, EmptyState, LinkButton, param } from "@/components/ui/primitives";
import { patientFixedMonthly } from "@/lib/monthly";
import { EngagementForm } from "./engagement-form";

export const metadata = { title: "Novo lançamento" };

export default async function NewEngagementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  // o profissional logado só lança para si mesmo
  const own = await ownProfessionalId((await requireUser()).id);
  const patientIdParam = param(sp.patientId);
  const [patientCount, defaultPatient, professionals, services, plans, prices] = await Promise.all([
    db.patient.count({ where: { active: true } }),
    // os pacientes não vêm todos para a tela (são milhares): o campo busca conforme se digita; aqui só o já escolhido
    patientIdParam
      ? db.patient.findUnique({ where: { id: patientIdParam }, select: { id: true, name: true, healthPlanId: true } })
      : null,
    db.professional.findMany({
      where: { active: true, attends: true, ...(own ? { id: own } : {}) },
      orderBy: { name: "asc" },
      select: { id: true, name: true, specialty: { select: { name: true } } },
    }),
    db.service.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    db.healthPlan.findMany({ orderBy: [{ isDefault: "desc" }, { name: "asc" }], select: { id: true, name: true, isDefault: true } }),
    db.servicePrice.findMany(),
  ]);

  // paciente já escolhido (vindo da agenda ou da ficha) com mensalidade fixa de todos os serviços?
  const fixedMonthly = defaultPatient ? await patientFixedMonthly(db, defaultPatient.id) : null;

  const priceMap = new Map<string, Record<string, number>>();
  for (const p of prices) {
    priceMap.set(p.serviceId, { ...(priceMap.get(p.serviceId) ?? {}), [p.healthPlanId]: p.priceCents });
  }

  const missing = [
    patientCount === 0 && { label: "Cadastrar um paciente", href: "/pacientes/novo" },
    professionals.length === 0 && { label: "Cadastrar um profissional", href: "/profissionais?edit=new" },
    services.length === 0 && { label: "Cadastrar um serviço", href: "/servicos?edit=new" },
  ].filter(Boolean) as { label: string; href: string }[];

  const date = param(sp.date);
  const time = param(sp.time);
  // veio da agenda: o formulário volta para ela (só aceita endereços da própria agenda)
  const back = param(sp.voltar);
  const returnTo = back && /^\/agenda(\?|$)/.test(back) && !back.includes("\\") ? back : undefined;

  return (
    <>
      <PageHeader
        title="Novo lançamento"
        back={returnTo ? { href: returnTo, label: "Agenda" } : { href: "/lancamentos", label: "Lançamentos" }}
      />
      {missing.length > 0 ? (
        <EmptyState
          title="Faltam cadastros para lançar um atendimento"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {missing.map((m) => (
                <LinkButton key={m.href} href={m.href} variant="outline">{m.label}</LinkButton>
              ))}
            </div>
          }
        />
      ) : (
        <EngagementForm
          defaultPatient={defaultPatient ? { id: defaultPatient.id, name: defaultPatient.name, planId: defaultPatient.healthPlanId } : null}
          defaultFixedMonthly={fixedMonthly ? { number: fixedMonthly.number, cents: fixedMonthly.unitPriceCents } : null}
          professionals={professionals.map((p) => ({ id: p.id, name: p.name, specialty: p.specialty?.name ?? null }))}
          plans={plans}
          services={services.map((s) => ({
            id: s.id,
            name: s.name,
            duration: s.durationMinutes,
            prices: priceMap.get(s.id) ?? {},
          }))}
          returnTo={returnTo}
          defaults={{
            patientId: defaultPatient?.id,
            professionalId: own ?? param(sp.professionalId),
            date: isDateString(date) ? date : todayString(),
            time: isTimeString(time) ? time : "08:00",
          }}
        />
      )}
    </>
  );
}
