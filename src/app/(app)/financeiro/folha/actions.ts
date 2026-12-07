"use server";

import { z } from "zod";
import type { PayrollItem, Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { runAction } from "@/lib/action";
import { integer, money, parseForm, UserError, type FormState } from "@/lib/form";
import { formatMoney } from "@/lib/money";
import { computePayroll, formatHours, isMonthString, monthLabel, payrollCategory, payrollDueDate } from "@/lib/payroll";

const generateSchema = z.object({
  month: z.string().refine(isMonthString, "Mês inválido"),
  /** vazio = todos os profissionais */
  professionalId: z.string().optional(),
});

/**
 * Gera (ou atualiza) as contas a pagar da folha do mês: uma por profissional com o valor líquido,
 * uma de INSS e uma de nota para o mês inteiro. Contas já pagas não mudam; as em aberto acompanham o cálculo.
 * Escolhendo um profissional, só a conta dele é gerada; INSS e nota somam quem já tem conta no mês, mais ele.
 */
export async function generatePayroll(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(generateSchema, formData);
  if (parsed.state) return parsed.state;
  const { month, professionalId: only } = parsed.data;

  return runAction("FINANCEIRO", formData, async () => {
    const payroll = await computePayroll(month);
    const dueDate = payrollDueDate(month, payroll.settings.payrollDueDay);
    const label = monthLabel(month);
    let created = 0;
    let updated = 0;
    let locked = 0;

    await db.$transaction(async (tx) => {
      /** Cria, atualiza ou remove a conta da folha conforme o valor; conta paga fica como está. */
      async function sync(item: PayrollItem, professionalId: string | null, amountCents: number, description: string, notes: string | null) {
        const existing = await tx.financialEntry.findFirst({
          where: { kind: "EXPENSE", payrollMonth: month, payrollItem: item, professionalId, status: { not: "CANCELED" } },
        });
        if (existing && existing.status === "PAID") {
          if (existing.amountCents !== amountCents) locked += 1;
          return;
        }
        if (amountCents <= 0) {
          if (existing) await tx.financialEntry.delete({ where: { id: existing.id } });
          return;
        }
        const data: Prisma.FinancialEntryUncheckedUpdateInput = { amountCents, description, notes, dueDate };
        if (existing) {
          if (existing.amountCents !== amountCents || existing.description !== description) updated += 1;
          await tx.financialEntry.update({ where: { id: existing.id }, data });
        } else {
          const category = await payrollCategory(tx, item);
          await tx.financialEntry.create({
            data: {
              kind: "EXPENSE", payrollMonth: month, payrollItem: item, professionalId, categoryId: category.id,
              amountCents, description, notes, dueDate,
            },
          });
          created += 1;
        }
      }

      const selected = only ? payroll.rows.filter((r) => r.professional.id === only) : payroll.rows;
      if (only && selected.length === 0) throw new UserError("Este profissional não tem nada na folha deste mês.");
      // quem entra no INSS e na nota do mês
      const included = only ? payroll.rows.filter((r) => r.professional.id === only || r.payEntry) : payroll.rows;

      for (const r of selected) {
        const detail = r.lines
          .map((l) =>
            r.payType === "HOURLY"
              ? `${formatHours(l.quantity)} × ${formatMoney(l.rateCents)}`
              : r.payType === "PER_SESSION"
                ? `${l.quantity} atend. × ${formatMoney(l.rateCents)}`
                : "valor mensal",
          )
          .join(" + ");
        const notes = [
          detail && `Bruto ${formatMoney(r.grossCents)} (${detail})`,
          r.inssCents > 0 && `INSS retido ${formatMoney(r.inssCents)}`,
        ].filter(Boolean).join(" · ") || null;
        await sync("PAY", r.professional.id, r.netCents, `Folha ${label} — ${r.professional.name}`, notes);
      }
      await sync("INSS", null, included.reduce((s, r) => s + r.inssCents, 0), `INSS dos profissionais — folha ${label}`, null);
      await sync("INVOICE_TAX", null, included.reduce((s, r) => s + r.invoiceCents, 0), `Nota fiscal (5%) — folha ${label}`, null);
    });

    if (created + updated === 0 && locked === 0) return { success: "A folha já estava em dia: nada mudou." };
    const parts = [created && `${created} conta(s) criada(s)`, updated && `${updated} atualizada(s)`].filter(Boolean).join(", ");
    return {
      success:
        (parts ? `Folha ${label}: ${parts}.` : `Folha ${label} conferida.`) +
        (locked ? ` ${locked} conta(s) já paga(s) ficaram como estavam, embora o cálculo tenha mudado.` : ""),
    };
  });
}

const settingsSchema = z.object({
  inssBase: money("Salário-base do INSS"),
  inssRate: integer("% do INSS", 0, 100),
  invoiceRate: integer("% da nota", 0, 100),
  payrollDueDay: integer("Dia do pagamento", 1, 31),
});

export async function saveFinanceSettings(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(settingsSchema, formData);
  if (parsed.state) return parsed.state;
  const d = parsed.data;
  return runAction("FINANCEIRO", formData, async () => {
    const data = { inssBaseCents: d.inssBase, inssRateBp: d.inssRate * 100, invoiceRateBp: d.invoiceRate * 100, payrollDueDay: d.payrollDueDay };
    await db.financeSettings.upsert({ where: { id: "singleton" }, update: data, create: { id: "singleton", ...data } });
    return { success: "Parâmetros da folha salvos. Gere a folha de novo para atualizar as contas em aberto." };
  });
}
