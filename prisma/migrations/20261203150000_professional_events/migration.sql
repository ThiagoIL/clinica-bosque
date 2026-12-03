-- Evento do profissional (palestra, reuniao, ferias...): aparece na agenda, sem paciente e sem cobranca.
CREATE TABLE "ProfessionalEvent" (
    "id" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "blocks" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProfessionalEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProfessionalEvent_professionalId_startsAt_idx" ON "ProfessionalEvent"("professionalId", "startsAt");
CREATE INDEX "ProfessionalEvent_startsAt_idx" ON "ProfessionalEvent"("startsAt");

ALTER TABLE "ProfessionalEvent" ADD CONSTRAINT "ProfessionalEvent_professionalId_fkey"
    FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE CASCADE ON UPDATE CASCADE;
