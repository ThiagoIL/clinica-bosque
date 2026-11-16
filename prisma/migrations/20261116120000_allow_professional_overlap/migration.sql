-- O profissional pode ter mais de um atendimento no mesmo horario (grupo, encaixe, sala compartilhada).
-- Continua valendo a trava do paciente: ele nao pode estar em dois atendimentos ao mesmo tempo.
ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS "Appointment_no_professional_overlap";
