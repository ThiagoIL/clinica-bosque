-- Senha de acesso ao Fluxo de caixa e ao Painel financeiro (vale para todos, inclusive o administrador)
ALTER TABLE "FinanceSettings" ADD COLUMN "financePasswordHash" TEXT;

-- INSS da folha do dia 5 (CLT, base no salario minimo): R$ 121,58. A folha do dia 10 segue com o INSS de "inssCents".
ALTER TABLE "FinanceSettings" ADD COLUMN "cltInssCents" INTEGER NOT NULL DEFAULT 12158;
