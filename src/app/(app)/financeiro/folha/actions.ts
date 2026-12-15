"use server";

import { z } from "zod";
import type { PayrollItem, Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { runAction } from "@/lib/action";
import { integer, money, parseForm, UserError, type FormState } from "@/lib/form";
import { formatMoney } from "@/lib/money";
import { computePayroll, dueDayOf, formatHours, isMonthString, monthLabel, payrollCategory, payrollDueDate } from "@/lib/payroll";

const generateSchema = z.object({
  month: z.string().refine(isMonthString, "Mês inválido"),
  /** folha do dia 10 (atendimentos) ou do dia 5 (CLT) */
  cycle: z.enum(["DAY_10", "DAY_5"]).default("DAY_10"),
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
  const { month, cycle, professionalId: only } = parsed.data;

  return runAction("FINANCEIRO", formData, async () => {
    const payroll = await computePayroll(month, undefined, cycle);
    const dueDate = payrollDueDate(month, dueDayOf(payroll.settings, cycle));
    const label = cycle === "DAY_5" ? `dia 5 ${monthLabel(month)}` : monthLabel(month);
    let created = 0;
    let updated = 0;
    let locked = 0;

    await db.$transaction(async (tx) => {
      /** Cria, atualiza ou remove a conta da folha conforme o valor; conta paga fica como está. */
      async function sync(item: PayrollItem, professionalId: string | null, amountCents: number, description: string, notes: string | null) {
        const kind = item === "OWN_FEE" ? ("INCOME" as const) : ("EXPENSE" as const);
        const existing = await tx.financialEntry.findFirst({
          where: { kind, payrollMonth: month, payrollCycle: cycle, payrollItem: item, professionalId, status: { not: "CANCELED" } },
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
              kind, payrollMonth: month, payrollCycle: cycle, payrollItem: item, professionalId, categoryId: category.id,
              amountCents, description, notes, dueDate,
            },
          });
          created += 1;
        }
      }

      const selected = only ? payroll.rows.filter((r) => r.professional.id === only) : payroll.rows;
      if (only && selected.length === 0) throw new UserError("Este profissional não tem nada na folha deste mês.");
      // quem entra no INSS e na nota do mês
      const included = only ? payroll.rows.filter((r) => r.professional.id === only || r.payEntry || r.balanceEntry) : payroll.rows;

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
          r.invoiceCents > 0 && `Nota ${formatMoney(r.invoiceCents)}`,
          r.inssCents > 0 && `INSS ${formatMoney(r.inssCents)}`,
          r.ownFeeCents > 0 && `Taxa de ${r.ownSessions} atend. próprio(s) ${formatMoney(r.ownFeeCents)}`,
        ].filter(Boolean).join(" · ") || null;
        await sync("PAY", r.professional.id, r.netCents, `Folha ${label} — ${r.professional.name}`, notes);
        // descontos maiores que o bruto: o saldo é cobrado do profissional
        await sync("OWN_FEE", r.professional.id, -r.netCents, `Folha ${label} — saldo a receber de ${r.professional.name}`, notes);
      }
      await sync("INSS", null, included.reduce((s, r) => s + r.inssCents, 0), `INSS dos profissionais — folha ${label}`, null);
      await sync("INVOICE_TAX", null, included.reduce((s, r) => s + r.invoiceCents, 0), `Nota fiscal dos profissionais — folha ${label}`, null);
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
  inss: money("INSS"),
  cltInss: money("INSS da folha do dia 5"),
  invoiceRate: integer("% da nota", 0, 100),
  periodStartDay: integer("Dia inicial do período", 1, 28),
  payrollDueDay: integer("Dia do pagamento", 1, 31),
  cltDueDay: integer("Dia do pagamento dos CLT", 1, 31),
});

export async function saveFinanceSettings(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(settingsSchema, formData);
  if (parsed.state) return parsed.state;
  const d = parsed.data;
  return runAction("FINANCEIRO", formData, async () => {
    const data = { inssCents: d.inss, cltInssCents: d.cltInss, invoiceRateBp: d.invoiceRate * 100, periodStartDay: d.periodStartDay, payrollDueDay: d.payrollDueDay, cltDueDay: d.cltDueDay };
    await db.financeSettings.upsert({ where: { id: "singleton" }, update: data, create: { id: "singleton", ...data } });
    return { success: "Parâmetros da folha salvos. Gere a folha de novo para atualizar as contas em aberto." };
  });
}
