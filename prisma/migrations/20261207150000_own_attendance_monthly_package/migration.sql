-- CreateEnum
CREATE TYPE "Ownership" AS ENUM ('CLINIC', 'PROFESSIONAL');

-- CreateEnum
CREATE TYPE "OwnFeeType" AS ENUM ('FIXED', 'PERCENT');

-- AlterEnum
ALTER TYPE "BillingMode" ADD VALUE 'MONTHLY';

-- AlterEnum
ALTER TYPE "PayrollItem" ADD VALUE 'OWN_FEE';

-- AlterTable
ALTER TABLE "Professional" ADD COLUMN     "ownFeeBp" INTEGER,
ADD COLUMN     "ownFeeCents" INTEGER,
ADD COLUMN     "ownFeeType" "OwnFeeType";

-- AlterTable
ALTER TABLE "Engagement" ADD COLUMN     "ownership" "Ownership" NOT NULL DEFAULT 'CLINIC';

-- AlterTable
ALTER TABLE "FinanceSettings" DROP COLUMN "inssBaseCents",
DROP COLUMN "inssRateBp",
ADD COLUMN     "inssCents" INTEGER NOT NULL DEFAULT 17831,
ADD COLUMN     "periodStartDay" INTEGER NOT NULL DEFAULT 4,
ALTER COLUMN "payrollDueDay" SET DEFAULT 10;

-- O pagamento passa a ser no dia 10
UPDATE "FinanceSettings" SET "payrollDueDay" = 10;

-- A folha passa a ser identificada pelo mês do pagamento (antes: mês dos atendimentos, paga no mês seguinte)
UPDATE "FinancialEntry"
SET "payrollMonth" = to_char(to_date("payrollMonth", 'YYYY-MM') + interval '1 month', 'YYYY-MM')
WHERE "payrollMonth" IS NOT NULL;
