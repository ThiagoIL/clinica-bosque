"use client";

import { useState, type ReactNode } from "react";
import { CheckboxField, FormGrid, SelectField, TextField } from "@/components/ui/form-kit";

/**
 * Forma de pagamento do profissional: escolhe a folha (dia 10 por atendimentos ou dia 5 CLT).
 * Na folha do dia 5 só há o valor fixo mensal e o INSS do salário mínimo; na do dia 10 vêm a forma de pagamento, os
 * valores por serviço, o INSS, a nota e a taxa dos atendimentos próprios. Tudo o que é do dia 10 some ao escolher o dia 5.
 */
export function PayFields({
  payrollCycle,
  payType,
  payRate,
  payTypeOptions,
  discounts,
  ownFee,
  ownFeeKeep,
  children,
}: {
  payrollCycle: string;
  payType: string;
  payRate: string;
  payTypeOptions: { value: string; label: string }[];
  /** descontos: o INSS de cada folha (já formatado) e a nota, que só existe na folha do dia 10 */
  discounts: { withholdsInss: boolean; issuesInvoice: boolean; inssDay10: string; inssDay5: string; invoiceRate: string };
  /** taxa dos atendimentos próprios: só na folha do dia 10 */
  ownFee: ReactNode;
  /** o que já está salvo da taxa dos próprios: segue valendo (não é apagado) enquanto a folha é a do dia 5 */
  ownFeeKeep: { type: string; value: string };
  /** valores por serviço: só na folha do dia 10 */
  children: ReactNode;
}) {
  const [cycle, setCycle] = useState(payrollCycle);
  const clt = cycle === "DAY_5";
  return (
    <>
      <h3 className="mb-1 text-sm font-medium">{clt ? "Salário fixo (CLT): o que o profissional recebe" : "Atendimentos da clínica: o que o profissional recebe"}</h3>
      <FormGrid>
        <SelectField
          name="payrollCycle" label="Folha" allowEmpty={false}
          options={[
            { value: "DAY_10", label: "Folha do dia 10 (por atendimentos)" },
            { value: "DAY_5", label: "Folha do dia 5 (CLT, valor fixo mensal)" },
          ]}
          value={cycle} onChange={setCycle}
          hint={clt ? "CLT recebe o valor fixo mensal no dia 5, sem depender dos atendimentos" : "Repasse pelos atendimentos, pago no dia 10"}
        />
        {clt ? (
          <>
            <input type="hidden" name="payType" value="MONTHLY" />
            <TextField
              key="clt" name="payRate" label="Valor fixo mensal (R$)" inputMode="decimal" required
              defaultValue={payType === "MONTHLY" ? payRate : ""}
            />
          </>
        ) : (
          <>
            <SelectField
              name="payType" label="Forma de pagamento" placeholder="Não entra na folha"
              options={payTypeOptions} defaultValue={payType}
              hint="Por hora: duração de cada atendimento com o paciente presente × valor da hora."
            />
            <TextField
              key="rep" name="payRate" label="Valor padrão (R$)" inputMode="decimal" defaultValue={payRate}
              hint="Valor da hora, do atendimento ou do mês, conforme a forma de pagamento"
            />
          </>
        )}
      </FormGrid>
      {!clt && children}

      <div className="mt-4">
        <p className="mb-3 text-xs text-muted">
          {clt ? "Do valor fixo é descontado o INSS marcado abaixo." : "Do valor calculado são descontados a nota e o INSS marcados abaixo."}
        </p>
        <FormGrid>
          <CheckboxField
            name="withholdsInss"
            label={clt ? `Descontar INSS do salário mínimo (${discounts.inssDay5})` : `Descontar INSS (${discounts.inssDay10})`}
            defaultChecked={discounts.withholdsInss}
            hint="Valor fixo por folha, descontado do profissional"
          />
          {!clt && (
            <CheckboxField
              name="issuesInvoice" label={`Emite nota (${discounts.invoiceRate})`}
              defaultChecked={discounts.issuesInvoice}
              hint="Percentual sobre o bruto, descontado do profissional"
            />
          )}
        </FormGrid>
      </div>
      {clt ? (
        <>
          <input type="hidden" name="ownFeeType" value={ownFeeKeep.type} />
          <input type="hidden" name="ownFee" value={ownFeeKeep.value} />
        </>
      ) : (
        ownFee
      )}
    </>
  );
}
