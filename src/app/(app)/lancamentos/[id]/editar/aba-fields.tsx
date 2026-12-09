"use client";

import { useState, type ReactNode } from "react";
import { CheckboxField, SelectField, TextField } from "@/components/ui/form-kit";

/**
 * "Paciente ABA" na edição: marcado, pergunta se a cobrança é por atendimento ou por mensalidade.
 * Na mensalidade aparecem mensalidade e 1º vencimento no lugar do valor por sessão; serve para colocar a
 * mensalidade em lançamentos ABA antigos. Quem já é mensalidade segue mensalidade.
 */
export function AbaFields({
  defaultChecked,
  monthly,
  firstDueDate,
  alreadyMonthly,
  children,
}: {
  defaultChecked: boolean;
  monthly: string;
  firstDueDate: string;
  alreadyMonthly: boolean;
  /** campos de valor de quem não é ABA */
  children: ReactNode;
}) {
  const [aba, setAba] = useState(defaultChecked);
  const [chargeBy, setChargeBy] = useState(alreadyMonthly ? "MONTHLY" : "SESSION");
  return (
    <>
      <div className="sm:col-span-2" onChange={(e) => setAba((e.target as HTMLInputElement).checked)}>
        <CheckboxField name="aba" label="Paciente ABA" defaultChecked={defaultChecked} hint="Pacote com mensalidade fixa; cérebro na agenda" />
      </div>
      {aba && !alreadyMonthly && (
        <SelectField
          name="chargeBy" label="Cobrança do ABA" allowEmpty={false} span={2}
          options={[
            { value: "SESSION", label: "Por atendimento" },
            { value: "MONTHLY", label: "Mensalidade" },
          ]}
          value={chargeBy} onChange={setChargeBy}
        />
      )}
      {aba && chargeBy === "MONTHLY" ? (
        <>
          <TextField
            name="monthly" label="Mensalidade (R$)" inputMode="decimal" defaultValue={monthly}
            hint={
              alreadyMonthly
                ? "Mudando o valor, as mensalidades ainda não pagas são refeitas"
                : "Gera uma conta a receber por mês com sessão, no lugar das cobranças em aberto"
            }
          />
          <TextField
            name="firstDueDate" label="Primeiro vencimento" type="date" defaultValue={firstDueDate}
            hint="Os demais vencem no mesmo dia dos meses seguintes"
          />
        </>
      ) : (
        children
      )}
    </>
  );
}
