import { LockKeyhole } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import { financePasswordIsSet, MIN_FINANCE_PASSWORD, safeFinancePath } from "@/lib/finance-lock";
import { PageHeader, param } from "@/components/ui/primitives";
import { ActionForm, FormActions, SubmitButton, TextField } from "@/components/ui/form-kit";
import { createFinancePassword, resetFinancePassword, unlockFinance } from "./actions";

export const metadata = { title: "Senha do financeiro" };
export const dynamic = "force-dynamic";

/** Senha para abrir o Fluxo de caixa e o Painel financeiro (até o administrador digita). */
export default async function FinanceAccessPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdmin();
  const next = safeFinancePath(param((await searchParams).next));
  const hasPassword = await financePasswordIsSet();

  return (
    <>
      <PageHeader title="Acesso ao financeiro" />
      <div className="mx-auto max-w-md">
        <div className="card p-5">
          <p className="mb-4 flex items-center gap-2 text-sm font-medium">
            <LockKeyhole className="size-4 text-brand-700" />
            {hasPassword ? "Digite a senha para abrir o Fluxo de caixa e o Painel financeiro" : "Defina a senha de acesso ao Fluxo de caixa e ao Painel financeiro"}
          </p>

          {hasPassword ? (
            <ActionForm action={unlockFinance} className="space-y-3">
              <input type="hidden" name="next" value={next} />
              <TextField name="senha" label="Senha do financeiro" type="password" required autoComplete="current-password" />
              <FormActions>
                <SubmitButton>Abrir</SubmitButton>
              </FormActions>
            </ActionForm>
          ) : (
            <ActionForm action={createFinancePassword} className="space-y-3">
              <input type="hidden" name="next" value={next} />
              <p className="text-xs text-muted">
                Essa senha vale para todos, inclusive para o administrador: sempre que alguém abrir essas duas telas, vai precisar dela
                (depois de digitada, fica liberada por 1 hora naquele navegador). Mínimo de {MIN_FINANCE_PASSWORD} caracteres.
              </p>
              <TextField name="novaSenha" label="Nova senha" type="password" required autoComplete="new-password" />
              <TextField name="confirmacao" label="Repita a senha" type="password" required autoComplete="new-password" />
              <FormActions>
                <SubmitButton>Definir senha e abrir</SubmitButton>
              </FormActions>
            </ActionForm>
          )}
        </div>

        {hasPassword && (
          <details className="card mt-4 p-5">
            <summary className="cursor-pointer text-sm font-medium">Esqueci ou quero trocar a senha</summary>
            <ActionForm action={resetFinancePassword} className="mt-3 space-y-3">
              <input type="hidden" name="next" value={next} />
              <p className="text-xs text-muted">Para trocar, confirme com a senha da sua conta de administrador (a do login do sistema).</p>
              <TextField name="senhaConta" label="Senha da sua conta" type="password" required autoComplete="current-password" />
              <TextField name="novaSenha" label="Nova senha do financeiro" type="password" required autoComplete="new-password" />
              <TextField name="confirmacao" label="Repita a nova senha" type="password" required autoComplete="new-password" />
              <FormActions>
                <SubmitButton variant="outline">Trocar a senha</SubmitButton>
              </FormActions>
            </ActionForm>
          </details>
        )}
      </div>
    </>
  );
}
