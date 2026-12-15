-- Mensalidade do paciente: uma conta a receber por mes (nao uma por lancamento). A conta fica marcada com o mes.
ALTER TABLE "FinancialEntry" ADD COLUMN "monthlyMonth" TEXT;

CREATE INDEX "FinancialEntry_patientId_monthlyMonth_idx" ON "FinancialEntry"("patientId", "monthlyMonth");
