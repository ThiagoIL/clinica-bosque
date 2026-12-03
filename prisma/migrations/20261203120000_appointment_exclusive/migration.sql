-- Horario bloqueado: nenhum outro atendimento pode ser marcado com o mesmo profissional sobre ele.
ALTER TABLE "Appointment" ADD COLUMN "exclusive" BOOLEAN NOT NULL DEFAULT false;
