-- Folha de pagamento dos profissionais (valor por hora/atendimento/mensal, INSS 11% e nota 5%),
-- valores por serviço, contas geradas pela folha e grupo do DRE nas categorias.
-- CreateEnum
CREATE TYPE "PayType" AS ENUM ('HOURLY', 'PER_SESSION', 'MONTHLY');

-- CreateEnum
CREATE TYPE "PayrollItem" AS ENUM ('PAY', 'INSS', 'INVOICE_TAX');

-- CreateEnum
CREATE TYPE "DreGroup" AS ENUM ('REVENUE', 'DEDUCTION', 'SERVICE_COST', 'EXPENSE', 'FINANCIAL');

-- AlterTable
ALTER TABLE "Professional" ADD COLUMN     "issuesInvoice" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "payRateCents" INTEGER,
ADD COLUMN     "payType" "PayType",
ADD COLUMN     "withholdsInss" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "FinancialCategory" ADD COLUMN     "dreGroup" "DreGroup";

-- AlterTable
ALTER TABLE "FinancialEntry" ADD COLUMN     "payrollItem" "PayrollItem",
ADD COLUMN     "payrollMonth" TEXT;

-- CreateTable
CREATE TABLE "ProfessionalRate" (
    "id" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "rateCents" INTEGER NOT NULL,

    CONSTRAINT "ProfessionalRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceSettings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "inssBaseCents" INTEGER NOT NULL DEFAULT 162100,
    "inssRateBp" INTEGER NOT NULL DEFAULT 1100,
    "invoiceRateBp" INTEGER NOT NULL DEFAULT 500,
    "payrollDueDay" INTEGER NOT NULL DEFAULT 5,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinanceSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProfessionalRate_professionalId_serviceId_key" ON "ProfessionalRate"("professionalId", "serviceId");

-- CreateIndex
CREATE INDEX "FinancialEntry_payrollMonth_idx" ON "FinancialEntry"("payrollMonth");

-- AddForeignKey
ALTER TABLE "ProfessionalRate" ADD CONSTRAINT "ProfessionalRate_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfessionalRate" ADD CONSTRAINT "ProfessionalRate_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Categorias da folha: entram no DRE como custo dos atendimentos.
UPDATE "FinancialCategory" SET "dreGroup" = 'SERVICE_COST' WHERE "kind" = 'EXPENSE' AND "name" = 'Salários e repasses';
UPDATE "FinancialCategory" SET "dreGroup" = 'DEDUCTION' WHERE "kind" = 'EXPENSE' AND "name" = 'Impostos e taxas';
