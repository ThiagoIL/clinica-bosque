-- Atendimento em grupo: varios pacientes no mesmo horario com o mesmo profissional nao contam como conflito entre si.
ALTER TABLE "Appointment" ADD COLUMN "isGroup" BOOLEAN NOT NULL DEFAULT false;
