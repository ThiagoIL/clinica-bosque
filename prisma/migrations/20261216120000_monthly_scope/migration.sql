-- Mensalidade do paciente (cobre todos os servicos) ou so de um servico.
CREATE TYPE "MonthlyScope" AS ENUM ('PATIENT', 'SERVICE');

ALTER TABLE "Engagement" ADD COLUMN "monthlyScope" "MonthlyScope" NOT NULL DEFAULT 'PATIENT';

-- Conta de mensalidade de um servico especifico (vazio: mensalidade do paciente)
ALTER TABLE "FinancialEntry" ADD COLUMN "monthlyServiceId" TEXT;
