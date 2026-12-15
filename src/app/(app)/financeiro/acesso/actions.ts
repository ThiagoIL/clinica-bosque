"use server";

import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "@/lib/db";
import { runAction } from "@/lib/action";
import { UserError, parseForm, type FormState } from "@/lib/form";
import {
  MIN_FINANCE_PASSWORD, checkFinancePassword, clearFailures, closeFinance, financePasswordIsSet, lockedOut, openFinance,
  registerFailure, safeFinancePath, saveFinancePassword,
} from "@/lib/finance-lock";

const unlockSchema = z.object({ senha: z.string().min(1, "Digite a senha"), next: z.string().optional() });

export async function unlockFinance(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(unlockSchema, formData);
  if (parsed.state) return parsed.state;
  return runAction(null, formData, async (user) => {
    if (user.role !== "ADMIN") throw new UserError("Somente o administrador da empresa pode abrir o financeiro.");
    if (!(await financePasswordIsSet())) throw new UserError("Defina primeiro a senha de acesso do financeiro.");
    const wait = lockedOut(user.id);
    if (wait) throw new UserError(`Muitas tentativas erradas. Tente de novo em ${wait} minuto(s).`);
    if (!(await checkFinancePassword(parsed.data.senha))) {
      registerFailure(user.id);
      throw new UserError("Senha incorreta.", { senha: "Senha incorreta" });
    }
    clearFailures(user.id);
    await openFinance(user.id);
    return { redirectTo: safeFinancePath(parsed.data.next) };
  });
}

const createSchema = z.object({
  novaSenha: z.string().min(MIN_FINANCE_PASSWORD, `A senha precisa ter pelo menos ${MIN_FINANCE_PASSWORD} caracteres`).max(100),
  confirmacao: z.string(),
  next: z.string().optional(),
});

/** Primeira senha do financeiro (só enquanto ainda não existe uma). */
export async function createFinancePassword(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(createSchema, formData);
  if (parsed.state) return parsed.state;
  return runAction(null, formData, async (user) => {
    if (user.role !== "ADMIN") throw new UserError("Somente o administrador da empresa pode definir a senha.");
    if (await financePasswordIsSet()) throw new UserError("O financeiro já tem senha.");
    if (parsed.data.novaSenha !== parsed.data.confirmacao) throw new UserError("A confirmação não confere.", { confirmacao: "Diferente da senha" });
    await saveFinancePassword(parsed.data.novaSenha);
    await openFinance(user.id);
    return { redirectTo: safeFinancePath(parsed.data.next) };
  });
}

const resetSchema = createSchema.extend({ senhaConta: z.string().min(1, "Digite a senha da sua conta") });

/** Troca da senha do financeiro (ou recuperação): vale a senha da conta de quem está logado. */
export async function resetFinancePassword(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(resetSchema, formData);
  if (parsed.state) return parsed.state;
  return runAction(null, formData, async (user) => {
    if (user.role !== "ADMIN") throw new UserError("Somente o administrador da empresa pode trocar a senha.");
    const wait = lockedOut(user.id);
    if (wait) throw new UserError(`Muitas tentativas erradas. Tente de novo em ${wait} minuto(s).`);
    const record = await db.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    if (!record || !(await bcrypt.compare(parsed.data.senhaConta, record.passwordHash))) {
      registerFailure(user.id);
      throw new UserError("A senha da sua conta está incorreta.", { senhaConta: "Senha incorreta" });
    }
    if (parsed.data.novaSenha !== parsed.data.confirmacao) throw new UserError("A confirmação não confere.", { confirmacao: "Diferente da senha" });
    clearFailures(user.id);
    await saveFinancePassword(parsed.data.novaSenha);
    await openFinance(user.id);
    return { redirectTo: safeFinancePath(parsed.data.next) };
  });
}

/** Tranca o financeiro neste navegador (volta a pedir a senha). */
export async function lockFinance(_: FormState, formData: FormData): Promise<FormState> {
  return runAction(null, formData, async () => {
    await closeFinance();
    return { redirectTo: "/financeiro/acesso" };
  });
}
