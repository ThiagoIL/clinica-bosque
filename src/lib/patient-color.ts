/**
 * Cor de cada paciente na agenda: sai do código do paciente, então é sempre a mesma (e diferente de um paciente para
 * outro). `soft` é o fundo do cartão; `line` é o contorno. A situação do atendimento continua na barra da esquerda.
 */
export function patientColor(patientId: string): { soft: string; line: string } {
  let hash = 2166136261;
  for (let i = 0; i < patientId.length; i++) {
    hash ^= patientId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // ângulo áureo: cores vizinhas na sequência ficam bem afastadas no círculo de cores
  const hue = Math.round(((hash >>> 0) % 997) * 137.508) % 360;
  return { soft: `hsl(${hue} 78% 90%)`, line: `hsl(${hue} 50% 68%)` };
}
