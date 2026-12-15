export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { bootstrap } = await import("@/lib/bootstrap");
    await bootstrap();
  } catch (error) {
    console.error("[bootstrap] falhou:", error);
  }
  try {
    // mensalidade do paciente: uma conta por mês (junta as que antes eram uma por lançamento)
    const { consolidateAllMonthly } = await import("@/lib/monthly");
    await consolidateAllMonthly();
  } catch (error) {
    console.error("[mensalidades] falhou:", error);
  }
}
