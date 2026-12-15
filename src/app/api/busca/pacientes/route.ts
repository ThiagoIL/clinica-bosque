import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { getAccess } from "@/lib/auth";
import { hasAccess } from "@/lib/access";

/** Máximo de pacientes devolvidos por busca (o resto aparece ao refinar o que foi digitado). */
const LIMIT = 20;

/** Letras acentuadas que a busca trata como a mesma letra ("joao" encontra "João"). */
const ACCENTS: Record<string, string> = {
  a: "aàáâãäå", e: "eèéêë", i: "iìíîï", o: "oòóôõö", u: "uùúûü", c: "cç", n: "nñ",
};

/** Palavra digitada → expressão regular que ignora acento e maiúscula (com os símbolos especiais protegidos). */
function accentPattern(word: string): string {
  const plain = word.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return [...plain]
    .map((ch) => (ACCENTS[ch] ? `[${ACCENTS[ch]}${ACCENTS[ch].toUpperCase()}]` : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("");
}

/**
 * Busca de pacientes para os campos de escolha (agenda, lançamentos, financeiro): em vez de mandar a lista
 * inteira para o navegador a cada tela, só vêm os poucos que combinam com o que foi digitado.
 * Query: `q` (parte do nome, em qualquer ordem, ou dígitos do CPF/telefone) e `inactive=1` para incluir inativos.
 */
export async function GET(request: NextRequest) {
  const access = await getAccess();
  const allowed = (["AGENDA", "LANCAMENTOS", "FINANCEIRO", "PACIENTES"] as const).some((m) => hasAccess(access, m));
  if (!access.user || !allowed) return NextResponse.json({ error: "Sem acesso" }, { status: 403 });

  const q = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
  const includeInactive = request.nextUrl.searchParams.get("inactive") === "1";
  if (q.length < 2) return NextResponse.json([]);

  const digits = q.replace(/\D/g, "");
  const conditions: Prisma.Sql[] = [];
  if (digits.length >= 3 && digits.length >= q.replace(/\s/g, "").length - 2) {
    // praticamente só números: CPF ou telefone
    conditions.push(Prisma.sql`("cpf" LIKE ${`%${digits}%`} OR "phone" LIKE ${`%${digits}%`} OR "phone2" LIKE ${`%${digits}%`})`);
  } else {
    for (const word of q.split(/\s+/).filter(Boolean).slice(0, 6)) {
      const pattern = accentPattern(word);
      conditions.push(Prisma.sql`("name" ~* ${pattern} OR "socialName" ~* ${pattern})`);
    }
  }
  if (!includeInactive) conditions.push(Prisma.sql`"active" = true`);

  const rows = await db.$queryRaw<{ id: string; name: string; healthPlanId: string | null; fixedNumber: number | null; fixedCents: number | null }[]>(Prisma.sql`
    SELECT p."id", p."name", p."healthPlanId",
      (SELECT e."number" FROM "Engagement" e WHERE e."patientId" = p."id" AND e."billingMode" = 'MONTHLY' AND e."monthlyScope" = 'PATIENT'
         AND e."ownership" = 'CLINIC' AND e."status" = 'ACTIVE' AND e."unitPriceCents" > 0 ORDER BY e."createdAt" LIMIT 1) AS "fixedNumber",
      (SELECT e."unitPriceCents" FROM "Engagement" e WHERE e."patientId" = p."id" AND e."billingMode" = 'MONTHLY' AND e."monthlyScope" = 'PATIENT'
         AND e."ownership" = 'CLINIC' AND e."status" = 'ACTIVE' AND e."unitPriceCents" > 0 ORDER BY e."createdAt" LIMIT 1) AS "fixedCents"
    FROM "Patient" p
    WHERE ${Prisma.join(conditions, " AND ")}
    ORDER BY "name" ASC
    LIMIT ${LIMIT + 1}
  `);

  return NextResponse.json(
    rows.slice(0, LIMIT).map((p) => ({
      value: p.id,
      label: p.name,
      meta: { planId: p.healthPlanId, fixedNumber: p.fixedNumber == null ? null : String(p.fixedNumber), fixedCents: p.fixedCents == null ? null : String(p.fixedCents) },
    })),
    { headers: { "Cache-Control": "no-store", "X-More": rows.length > LIMIT ? "1" : "0" } },
  );
}
