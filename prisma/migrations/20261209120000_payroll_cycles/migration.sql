-- Duas folhas: a do dia 10 (atendimentos) e a do dia 5 (CLT, valor fixo mensal)
CREATE TYPE "PayrollCycle" AS ENUM ('DAY_10', 'DAY_5');

ALTER TABLE "Professional" ADD COLUMN "payrollCycle" "PayrollCycle" NOT NULL DEFAULT 'DAY_10';
ALTER TABLE "FinancialEntry" ADD COLUMN "payrollCycle" "PayrollCycle" NOT NULL DEFAULT 'DAY_10';
ALTER TABLE "FinanceSettings" ADD COLUMN "cltDueDay" INTEGER NOT NULL DEFAULT 5;
