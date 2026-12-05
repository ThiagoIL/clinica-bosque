import Link from "next/link";
import { db } from "@/lib/db";
import { centsToInput, formatMoney } from "@/lib/money";
import { payTypeLabels } from "@/lib/labels";
import { computePayroll, currentMonth, formatHours, monthLabel, percent, shiftMonth } from "@/lib/payroll";
import { ActionForm, CheckboxField, FormActions, FormGrid, SelectField, SubmitButton, TextField } from "@/components/ui/form-kit";
import { Stat } from "@/components/ui/primitives";
import { saveProfessionalPay } from "./actions";

/**
 * Aba Financeiro do cadastro do profissional: quanto ele recebe (por hora, por atendimento ou mensal),
 * valores diferentes por serviço, INSS/nota e o resumo da folha deste mês e do anterior.
 */
export async function ProfessionalFinanceTab({ professionalId, canEdit }: { professionalId: string; canEdit: boolean }) {
  const month = currentMonth();
  const previous = shiftMonth(month, -1);
  const [p, services, now, before] = await Promise.all([
    db.professional.findUniqueOrThrow({
      where: { id: professionalId },
      select: {
        payType: true, payRateCents: true, withholdsInss: true, issuesInvoice: true,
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
                      row.inssCents ? `INSS ${formatMoney(row.inssCents)}` : null,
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
            name="withholdsInss" label={`Descontar INSS (${percent(settings.inssRateBp)})`}
            defaultChecked={p.withholdsInss}
            hint={`Sobre ${formatMoney(settings.inssBaseCents)} (limitado ao bruto), descontado do valor a pagar`}
          />
          <CheckboxField
            name="issuesInvoice" label={`Emite nota (${percent(settings.invoiceRateBp)})`}
            defaultChecked={p.issuesInvoice}
            hint="Imposto da nota sobre o bruto, custo da clínica (não desconta do profissional)"
          />
        </FormGrid>

        {shownServices.length > 0 && (
          <div className="mt-5">
            <h3 className="text-sm font-medium">Valor por serviço</h3>
            <p className="mb-3 text-xs text-muted">
              Opcional: quando o valor muda conforme o serviço (ex.: consulta, sessão ABA, avaliação). Em branco, vale o valor
              padrão. Não se aplica ao valor fixo mensal.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {shownServices.map((s) => (
                <TextField
                  key={s.id} name={`rate_${s.id}`} label={s.active ? s.name : `${s.name} (inativo)`} inputMode="decimal"
                  placeholder="Valor padrão"
                  defaultValue={rateOf.has(s.id) ? centsToInput(rateOf.get(s.id)!) : ""}
                />
              ))}
            </div>
          </div>
        )}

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
