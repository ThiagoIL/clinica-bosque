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
  monthlyScope,
  coveredBy,
  separateFrom,
  children,
}: {
  defaultChecked: boolean;
  monthly: string;
  firstDueDate: string;
  alreadyMonthly: boolean;
  /** como a mensalidade vale hoje: do paciente (todos os serviços) ou só deste serviço */
  monthlyScope: "PATIENT" | "SERVICE";
  /** O paciente tem mensalidade fixa de todos os serviços em OUTRO lançamento: este já está incluído nela. */
  coveredBy: { number: number; amount: string } | null;
  /** Cobrado à parte da mensalidade fixa deste lançamento: a mensalidade aqui só pode ser deste serviço. */
  separateFrom: number | null;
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
      {coveredBy ? (
        <p className="rounded-lg bg-accent-50 px-3 py-2 text-xs text-accent-700 sm:col-span-2">
          Este paciente tem <strong>mensalidade fixa de todos os serviços</strong> (lançamento #{coveredBy.number}, R$ {coveredBy.amount} por
          mês): este lançamento está incluído nela e não gera conta a receber própria. Para cobrar este serviço à parte, use o botão na
          tela do lançamento.
        </p>
      ) : null}
      {!coveredBy && aba && !alreadyMonthly && (
        <SelectField
          name="chargeBy" label="Cobrança do ABA" allowEmpty={false} span={2}
          options={[
            { value: "SESSION", label: "Por atendimento" },
            { value: "MONTHLY", label: "Mensalidade" },
          ]}
          value={chargeBy} onChange={setChargeBy}
        />
      )}
      {coveredBy ? null : aba && chargeBy === "MONTHLY" ? (
        <>
          {separateFrom ? (
            <p className="rounded-lg bg-canvas px-3 py-2 text-xs text-muted sm:col-span-2">
              Cobrado à parte da mensalidade fixa (lançamento #{separateFrom}): esta mensalidade vale <strong>só para este serviço</strong>.
              <input type="hidden" name="monthlyScope" value="SERVICE" />
            </p>
          ) : (
          <SelectField
            name="monthlyScope" label="Esta mensalidade vale para" allowEmpty={false} span={2}
            defaultValue={monthlyScope}
            options={[
              { value: "PATIENT", label: "Todos os serviços do paciente: uma só mensalidade, não importa quantos atendimentos" },
              { value: "SERVICE", label: "Só este serviço: uma mensalidade por mês deste serviço" },
            ]}
            hint="Em cada caso é gerada uma única conta a receber por mês (por paciente ou por serviço), e não uma por atendimento nem por lançamento"
          />
          )}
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
