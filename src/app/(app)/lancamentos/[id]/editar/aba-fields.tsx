"use client";

import { useState, type ReactNode } from "react";
import { CheckboxField, TextField } from "@/components/ui/form-kit";

/**
 * "Paciente ABA" na edição: marcado, mostra os mesmos campos do novo lançamento (mensalidade e 1º vencimento)
 * no lugar do valor por sessão. Serve para colocar a mensalidade em lançamentos ABA antigos.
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
  return (
    <>
      <div className="sm:col-span-2" onChange={(e) => setAba((e.target as HTMLInputElement).checked)}>
        <CheckboxField name="aba" label="Paciente ABA" defaultChecked={defaultChecked} hint="Pacote com mensalidade fixa; cérebro na agenda" />
      </div>
      {aba ? (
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
