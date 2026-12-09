"use client";

import { useState, type ReactNode } from "react";
import { FormGrid, SelectField, TextField } from "@/components/ui/form-kit";

/**
 * Forma de pagamento do profissional: escolhe a folha (dia 10 por atendimentos ou dia 5 CLT).
 * Na folha do dia 5 só há o valor fixo mensal; na do dia 10 vêm a forma de pagamento e os valores por serviço.
 */
export function PayFields({
  payrollCycle,
  payType,
  payRate,
  payTypeOptions,
  children,
}: {
  payrollCycle: string;
  payType: string;
  payRate: string;
  payTypeOptions: { value: string; label: string }[];
  /** valores por serviço: só na folha do dia 10 */
  children: ReactNode;
}) {
  const [cycle, setCycle] = useState(payrollCycle);
  const clt = cycle === "DAY_5";
  return (
    <>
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
    </>
  );
}
