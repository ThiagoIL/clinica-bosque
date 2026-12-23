-- Lançamento cobrado à parte da mensalidade fixa do paciente
ALTER TABLE "Engagement" ADD COLUMN "separateFromMonthly" BOOLEAN NOT NULL DEFAULT false;
