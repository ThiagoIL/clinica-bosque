import { getCurrentUser } from "@/lib/auth";
import { hasAccess, loadSnapshot } from "@/lib/access";
import { buildReportDocx, loadReport, reportFileName } from "@/lib/reports";

export const dynamic = "force-dynamic";

/** Relatório do paciente em Word. Exige sessão e acesso ao módulo Pacientes. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Não autenticado", { status: 401 });
  const snapshot = await loadSnapshot(user.id);
  if (snapshot.blocked || !hasAccess(snapshot, "PACIENTES")) return new Response("Sem permissão", { status: 403 });

  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const sp = Object.fromEntries([...new Set(query.keys())].map((k) => [k, query.getAll(k)]));
  const result = await loadReport(id, user.id, sp);
  if (!result.ok) return new Response(result.message, { status: result.status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

  const file = await buildReportDocx(result.data);
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(reportFileName(result.data))}`,
      "Cache-Control": "private, no-store",
    },
  });
}
