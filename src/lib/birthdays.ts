import "server-only";
import { db } from "@/lib/db";
import { dateOnlyToString } from "@/lib/dates";
import { titleCaseName } from "@/lib/names";

const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/**
 * Funcionários da clínica (cadastros ativos em Profissionais, inclusive quem não atende) que fazem aniversário
 * na data `YYYY-MM-DD`. Quem nasceu em 29/02 é lembrado em 28/02 nos anos que não são bissextos.
 */
export async function birthdaysOn(date: string) {
  const monthDay = date.slice(5);
  const leapDay = monthDay === "02-28" && !isLeapYear(Number(date.slice(0, 4)));
  const people = await db.professional.findMany({
    where: { active: true, birthDate: { not: null } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, role: true, birthDate: true, specialty: { select: { name: true } } },
  });
  return people
    .filter((p) => {
      const md = dateOnlyToString(p.birthDate!).slice(5);
      return md === monthDay || (leapDay && md === "02-29");
    })
    .map((p) => ({ id: p.id, name: titleCaseName(p.name), detail: p.specialty?.name ?? p.role ?? null }));
}
