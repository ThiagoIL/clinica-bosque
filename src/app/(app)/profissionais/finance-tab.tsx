import Link from "next/link";
import { db } from "@/lib/db";
import { centsToInput, formatMoney } from "@/lib/money";
import { ownFeeTypeLabels, payTypeLabels } from "@/lib/labels";
import { computePayroll, formatHours, getFinanceSettings, monthLabel, openPayrollMonth, percent, shiftMonth } from "@/lib/payroll";
import { ActionForm, CheckboxField, FormActions, FormGrid, SelectField, SubmitButton, TextField } from "@/components/ui/form-kit";
import { Stat } from "@/components/ui/primitives";
import { saveProfessionalPay } from "./actions";
import { ServiceRates } from "./service-rates";

/**
 * Aba Financeiro do cadastro do profissional: quanto ele recebe (por hora, por atendimento ou mensal),
 * valores diferentes por serviço, INSS/nota e o resumo da folha deste mês e do anterior.
 */
export async function ProfessionalFinanceTab({ professionalId, canEdit }: { professionalId: string; canEdit: boolean }) {
  const month = openPayrollMonth((await getFinanceSettings()).periodStartDay);
  const previous = shiftMonth(month, -1);
  const [p, services, now, before] = await Promise.all([
    db.professional.findUniqueOrThrow({
      where: { id: professionalId },
      select: {
        payType: true, payRateCents: true, withholdsInss: true, issuesInvoice: true,
        ownFeeType: true, ownFeeCents: true, ownFeeBp: true,
        rates: { select: { serviceId: true, rateCents: true } },
      },
    }),
    db.service.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, active: true } }),
    computePayroll(month, professionalId),
    computePayroll(previous, professionalId),
  ]);
  const rateOf = new Map(p.rates.map((r) => [r.serviceId, r.rateCents]));
  // serviços inativos só aparecem se já tiverem valor
  const shownServices = services.filter((s) => s.active || rateOf.has(s.id));
  const { settings } = now;

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2">
        {[{ m: month, pr: now }, { m: previous, pr: before }].map(({ m, pr }) => {
          const row = pr.rows[0];
          return (
            <Stat
              key={m}
              label={`Folha ${monthLabel(m)}${m === month ? " (até agora)" : ""}`}
              value={formatMoney(row?.totalCents ?? 0)}
              hint={
                row
                  ? [
                      row.sessions ? `${row.sessions} atend.` : null,
                      row.payType === "HOURLY" && row.minutes ? formatHours(row.minutes) : null,
                      `bruto ${formatMoney(row.grossCents)}`,
                      row.invoiceCents ? `nota −${formatMoney(row.invoiceCents)}` : null,
                      row.inssCents ? `INSS −${formatMoney(row.inssCents)}` : null,
                      row.ownSessions ? `${row.ownSessions} próprio(s) −${formatMoney(row.ownFeeCents)}` : null,
                      row.otherCents ? `outros ${formatMoney(row.otherCents)}` : null,
                    ].filter(Boolean).join(" · ")
                  : "nada no mês"
              }
              href={`/financeiro/folha?month=${m}`}
            />
          );
        })}
      </div>

      <ActionForm action={saveProfessionalPay}>
        <input type="hidden" name="id" value={professionalId} />
        <h3 className="mb-1 text-sm font-medium">Atendimentos da clínica: o que o profissional recebe</h3>
        <p className="mb-3 text-xs text-muted">Do valor calculado são descontados a nota e o INSS marcados abaixo.</p>
        <FormGrid>
          <SelectField
            name="payType" label="Forma de pagamento" placeholder="Não entra na folha"
            options={Object.entries(payTypeLabels).map(([value, label]) => ({ value, label }))}
            defaultValue={p.payType ?? ""}
            hint="Por hora: duração de cada atendimento com o paciente presente × valor da hora."
          />
          <TextField
            name="payRate" label="Valor padrão (R$)" inputMode="decimal"
            defaultValue={p.payRateCents ? centsToInput(p.payRateCents) : ""}
            hint="Valor da hora, do atendimento ou do mês, conforme a forma de pagamento"
          />
          <div />
          <CheckboxField
            name="withholdsInss" label={`Descontar INSS (${formatMoney(settings.inssCents)})`}
            defaultChecked={p.withholdsInss}
            hint="Valor fixo por folha, descontado do profissional"
          />
          <CheckboxField
            name="issuesInvoice" label={`Emite nota (${percent(settings.invoiceRateBp)})`}
            defaultChecked={p.issuesInvoice}
            hint="Percentual sobre o bruto, descontado do profissional"
          />
        </FormGrid>

        {shownServices.length > 0 && (
          <ServiceRates
            key={professionalId}
            services={shownServices.map((s) => ({ id: s.id, name: s.active ? s.name : `${s.name} (inativo)` }))}
            initial={shownServices
              .filter((s) => rateOf.has(s.id))
              .map((s) => ({ serviceId: s.id, value: centsToInput(rateOf.get(s.id)!) }))}
          />
        )}

        <div className="mt-6 border-t border-line pt-4">
          <h3 className="mb-1 text-sm font-medium">Atendimentos próprios: o que o profissional paga à clínica</h3>
          <p className="mb-3 text-xs text-muted">
            Para os lançamentos marcados como do profissional. O paciente paga direto a ele, e este valor é descontado na folha.
          </p>
          <FormGrid>
            <SelectField
              name="ownFeeType" label="Como é cobrado" placeholder="Não cobra"
              options={Object.entries(ownFeeTypeLabels).map(([value, label]) => ({ value, label }))}
              defaultValue={p.ownFeeType ?? ""}
            />
            <TextField
              name="ownFee" label="Valor (R$) ou percentual (%)" inputMode="decimal"
              defaultValue={
                p.ownFeeType === "FIXED" && p.ownFeeCents
                  ? centsToInput(p.ownFeeCents)
                  : p.ownFeeType === "PERCENT" && p.ownFeeBp
                    ? String(p.ownFeeBp / 100).replace(".", ",")
                    : ""
              }
              hint="Ex.: 40,00 por atendimento, ou 30 para 30%"
            />
          </FormGrid>
        </div>

        {canEdit && (
          <FormActions>
            <SubmitButton>Salvar financeiro</SubmitButton>
            <Link href={`/financeiro/pagar?party=${professionalId}&status=all`} className="btn btn-outline">
              Contas a pagar do profissional
            </Link>
          </FormActions>
        )}
      </ActionForm>
    </div>
  );
}
