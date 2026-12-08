"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ActionForm, ConfirmSubmit, SelectField, SubmitButton, TextField } from "@/components/ui/form-kit";
import { formatMoney } from "@/lib/money";
import type { FormState } from "@/lib/form";

/**
 * Seleção de várias contas na lista (caixas ao lado do vencimento) para baixar ou apagar de uma vez.
 * As caixas das linhas chamam-se "ids" (com data-cents e data-paid); a do cabeçalho tem data-all.
 */
export function BulkEntries({
  action,
  income,
  accounts,
  today,
  children,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  income: boolean;
  accounts: { value: string; label: string }[];
  today: string;
  children: ReactNode;
}) {
  const [picked, setPicked] = useState({ count: 0, cents: 0, paid: 0 });

  const rootRef = useRef<HTMLDivElement>(null);

  /** Recalcula a seleção a partir das caixas marcadas (e acerta a do cabeçalho). */
  function recount() {
    const root = rootRef.current;
    if (!root) return;
    const boxes = [...root.querySelectorAll<HTMLInputElement>('input[name="ids"]')];
    const checked = boxes.filter((b) => b.checked);
    const all = root.querySelector<HTMLInputElement>("input[data-all]");
    if (all) all.checked = checked.length > 0 && checked.length === boxes.length;
    setPicked({
      count: checked.length,
      cents: checked.reduce((s, b) => s + Number(b.dataset.cents), 0),
      paid: checked.filter((b) => b.dataset.paid === "1").length,
    });
  }

  function onChange(event: FormEvent<HTMLDivElement>) {
    const target = event.target as HTMLInputElement;
    if (target.type !== "checkbox") return;
    if (target.dataset.all !== undefined) {
      for (const box of event.currentTarget.querySelectorAll<HTMLInputElement>('input[name="ids"]')) box.checked = target.checked;
    }
    recount();
  }

  // a lista muda depois de apagar ou baixar uma conta
  useEffect(recount, [children]);

  /** Desmarca tudo após a ação. Não usar form.reset(): o React deixaria de perceber a próxima marcação. */
  function clear() {
    for (const box of rootRef.current?.querySelectorAll<HTMLInputElement>('input[name="ids"]') ?? []) box.checked = false;
    recount();
  }

  const verb = income ? "Receber" : "Pagar";

  return (
    <ActionForm action={action} onSuccess={clear}>
      <div ref={rootRef} onChange={onChange}>
        {picked.count > 0 && (
          <div className="card mb-3 flex flex-wrap items-end gap-3 p-4">
            <p className="w-full text-sm font-medium sm:w-auto sm:self-center">
              {picked.count} selecionada(s) · {formatMoney(picked.cents)}
            </p>
            <div className="w-40">
              <TextField name="paidOn" label="Data" type="date" defaultValue={today} />
            </div>
            <div className="w-52">
              <SelectField name="accountId" label="Banco / conta" options={accounts} />
            </div>
            <SubmitButton name="intent" value="settle">{verb} selecionadas</SubmitButton>
            <span className="sm:ml-auto">
              <ConfirmSubmit
                name="intent" value="delete" size={undefined}
                message={`Apagar ${picked.count} conta(s)?${picked.paid ? ` ${picked.paid} já paga(s) sairão do fluxo de caixa e do saldo.` : ""} Não dá para desfazer.`}
              >
                Apagar selecionadas
              </ConfirmSubmit>
            </span>
          </div>
        )}
        {children}
      </div>
    </ActionForm>
  );
}
