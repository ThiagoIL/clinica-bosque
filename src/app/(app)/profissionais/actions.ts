"use server";

import { z } from "zod";
import { db } from "@/lib/db";
import { runAction } from "@/lib/action";
import {
  UserError, checkbox, digits, email, optional, optionalDate, optionalEnum, optionalId, optionalMoney, parseForm, required,
  type FormState,
} from "@/lib/form";
import { isValidCpf } from "@/lib/cpf";
import { dateOnly } from "@/lib/dates";
import { parseMoney } from "@/lib/money";

const schema = z.object({
  id: z.string().optional(),
  name: required("Nome", 150),
  specialtyId: optionalId(),
  role: optional(100),
  registryType: optional(20),
  registryNumber: optional(40),
  // CPF (pessoa) ou CNPJ (empresa)
  cpf: digits(14).refine((v) => v === null || v.length === 14 || (v.length === 11 && isValidCpf(v)), "CPF ou CNPJ inválido"),
  birthDate: optionalDate("Data de nascimento"),
  phone: digits(11),
  email: email(),
  notes: optional(2000),
  attends: checkbox(),
  active: checkbox(),
});

export async function saveProfessional(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(schema, formData);
  if (parsed.state) return parsed.state;
  const { id, birthDate, ...rest } = parsed.data;
  return runAction("PROFISSIONAIS", formData, async () => {
    if (rest.specialtyId && !(await db.specialty.findUnique({ where: { id: rest.specialtyId } }))) {
      throw new UserError("Especialidade não encontrada.", { specialtyId: "Especialidade inválida" });
    }
    if (id && !rest.attends) {
      // quem deixa de atender não pode ter atendimentos futuros em aberto
      const open = await db.appointment.count({
        where: { professionalId: id, startsAt: { gte: new Date() }, status: { in: ["SCHEDULED", "CONFIRMED"] } },
      });
      if (open > 0) {
        throw new UserError(
          `Há ${open} atendimento(s) futuro(s) deste profissional. Cancele ou transfira antes de desmarcar “Atende pacientes”.`,
          { attends: "Há atendimentos futuros" },
        );
      }
    }
    const data = { ...rest, birthDate: birthDate ? dateOnly(birthDate) : null };
    if (id) await db.professional.update({ where: { id }, data });
    else await db.professional.create({ data });
    return { redirectTo: "/profissionais" };
  });
}

const idSchema = z.object({ id: z.string().min(1) });

export async function deleteProfessional(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(idSchema, formData);
  if (parsed.state) return parsed.state;
  const { id } = parsed.data;

  return runAction("PROFISSIONAIS", formData, async () => {
    const [engagements, appointments, contracts, entries, movements] = await Promise.all([
      db.engagement.count({ where: { professionalId: id } }),
      db.appointment.count({ where: { professionalId: id } }),
      db.contract.count({ where: { professionalId: id } }),
      db.financialEntry.count({ where: { professionalId: id } }),
      db.stockMovement.count({ where: { professionalId: id } }),
    ]);
    if (engagements + appointments > 0) {
      throw new UserError(
        `Este profissional possui ${engagements} lançamento(s) e ${appointments} atendimento(s) e não pode ser excluído. Desative o cadastro em vez disso.`,
      );
    }
    if (contracts + entries + movements > 0) {
      throw new UserError(
        `Este cadastro tem ${contracts} contrato(s), ${entries} conta(s) a pagar e ${movements} movimentação(ões) de estoque e não pode ser excluído. Desative-o em vez disso.`,
      );
    }
    if (await db.user.findUnique({ where: { professionalId: id } })) {
      throw new UserError("Este profissional está vinculado a um usuário. Desfaça o vínculo em Usuários antes de excluir.");
    }
    await db.professional.delete({ where: { id } });
    return { redirectTo: "/profissionais" };
  });
}

const paySchema = z.object({
  id: z.string().min(1),
  payrollCycle: optionalEnum(["DAY_10", "DAY_5"] as const),
  payType: optionalEnum(["HOURLY", "PER_SESSION", "MONTHLY"] as const),
  payRate: optionalMoney(),
  withholdsInss: checkbox(),
  issuesInvoice: checkbox(),
  ownFeeType: optionalEnum(["FIXED", "PERCENT"] as const),
  ownFee: z.string().optional(),
});

/**
 * Aba Financeiro do profissional: forma de pagamento, valor padrão e valores por serviço (campos rate_<serviceId>).
 * Usado na Folha de pagamento.
 */
export async function saveProfessionalPay(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseForm(paySchema, formData);
  if (parsed.state) return parsed.state;
  const { id, payRate, withholdsInss, issuesInvoice, ownFeeType, ownFee } = parsed.data;
  const payrollCycle = parsed.data.payrollCycle ?? "DAY_10";
  // folha do dia 5 (CLT): sempre valor fixo mensal
  const payType = payrollCycle === "DAY_5" ? ("MONTHLY" as const) : parsed.data.payType;

  let ownFeeCents: number | null = null;
  let ownFeeBp: number | null = null;
  if (ownFeeType === "FIXED") {
    ownFeeCents = parseMoney(ownFee ?? "");
    if (!ownFeeCents || ownFeeCents < 0) return { error: "Informe o valor por atendimento próprio.", fieldErrors: { ownFee: "Valor inválido" } };
  } else if (ownFeeType === "PERCENT") {
    const pct = Number((ownFee ?? "").replace("%", "").trim().replace(",", "."));
    if (!(pct > 0 && pct <= 100)) return { error: "Informe o percentual dos atendimentos próprios (até 100).", fieldErrors: { ownFee: "Percentual inválido" } };
    ownFeeBp = Math.round(pct * 100);
  }

  const rates: { serviceId: string; rateCents: number }[] = [];
  const errors: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("rate_") || typeof value !== "string" || !value.trim()) continue;
    const cents = parseMoney(value);
    if (cents === null || cents < 0) errors[key] = "Valor inválido";
    else if (cents > 0) rates.push({ serviceId: key.slice(5), rateCents: cents });
  }
  if (Object.keys(errors).length) return { error: "Confira os valores por serviço.", fieldErrors: errors };
  if (payType === "MONTHLY" && !payRate) {
    return { error: "Informe o valor mensal.", fieldErrors: { payRate: "Obrigatório para valor fixo mensal" } };
  }

  return runAction("FINANCEIRO", formData, async () => {
    if (!(await db.professional.findUnique({ where: { id }, select: { id: true } }))) {
      throw new UserError("Profissional não encontrado.");
    }
    await db.$transaction([
      db.professional.update({
        where: { id },
        // nota é só da folha do dia 10: o CLT (dia 5) não emite
        data: { payrollCycle, payType, payRateCents: payType ? payRate : null, withholdsInss, issuesInvoice: payrollCycle === "DAY_5" ? false : issuesInvoice, ownFeeType, ownFeeCents, ownFeeBp },
      }),
      db.professionalRate.deleteMany({ where: { professionalId: id } }),
      ...(payType && payType !== "MONTHLY"
        ? [db.professionalRate.createMany({ data: rates.map((r) => ({ ...r, professionalId: id })) })]
        : []),
    ]);
    return { success: "Dados financeiros salvos. Eles valem para a folha a partir de agora (gere a folha de novo para atualizar as contas em aberto)." };
  });
}
