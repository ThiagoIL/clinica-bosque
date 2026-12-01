import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Baixa a extensão do navegador "WhatsApp da Clínica" (pasta extensao-whatsapp do projeto) em um .zip, para instalar no
 * Chrome ou no Edge (ver as instruções em Cadastros > Mensagens do WhatsApp). Exige estar logado.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new Response("Não autenticado", { status: 401 });

  const dir = path.join(process.cwd(), "extensao-whatsapp");
  const zip = new JSZip();
  const folder = zip.folder("extensao-whatsapp")!; // ao extrair, já vem dentro de uma pasta
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isFile()) folder.file(entry.name, await readFile(path.join(dir, entry.name)));
  }
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="extensao-whatsapp-clinica.zip"',
      "Cache-Control": "private, no-store",
    },
  });
}
