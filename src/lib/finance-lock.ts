import "server-only";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

/**
 * Senha de acesso ao Fluxo de caixa e ao Painel financeiro. Vale para todos, inclusive o administrador: depois de
 * entrar no sistema, quem abre essas telas ainda precisa digitar a senha do financeiro. A senha fica guardada (hash) nos
 * parâmetros do financeiro e, depois de digitada, vale por 1 hora neste navegador.
 */

const FINANCE_COOKIE = "bosque_fin";
const TTL_SECONDS = 60 * 60;

function secret() {
  const value = process.env.AUTH_SECRET;
  if (!value || value.length < 32) throw new Error("AUTH_SECRET precisa ter ao menos 32 caracteres");
  return new TextEncoder().encode(value);
}

export const MIN_FINANCE_PASSWORD = 6;

export async function financePasswordIsSet() {
  const s = await db.financeSettings.findUnique({ where: { id: "singleton" }, select: { financePasswordHash: true } });
  return !!s?.financePasswordHash;
}

export async function checkFinancePassword(plain: string) {
  const s = await db.financeSettings.findUnique({ where: { id: "singleton" }, select: { financePasswordHash: true } });
  return !!s?.financePasswordHash && bcrypt.compare(plain, s.financePasswordHash);
}

export async function saveFinancePassword(plain: string) {
  const financePasswordHash = await bcrypt.hash(plain, 12);
  await db.financeSettings.upsert({
    where: { id: "singleton" },
    update: { financePasswordHash },
    create: { id: "singleton", financePasswordHash },
  });
}

/** Libera o financeiro para este usuário neste navegador por 1 hora. */
export async function openFinance(userId: string) {
  const token = await new SignJWT({ scope: "finance" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${TTL_SECONDS}s`)
    .sign(secret());
  (await cookies()).set(FINANCE_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: TTL_SECONDS,
  });
}

export async function closeFinance() {
  (await cookies()).delete(FINANCE_COOKIE);
}

async function isOpen(userId: string) {
  const token = (await cookies()).get(FINANCE_COOKIE)?.value;
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, secret());
    return payload.sub === userId && payload.scope === "finance";
  } catch {
    return false;
  }
}

/** Só o endereço do próprio financeiro vale como destino depois da senha. */
export const safeFinancePath = (next: string | undefined | null) =>
  next && /^\/financeiro\/[a-z0-9\-/]*(\?[^\\]*)?$/i.test(next) && !next.startsWith("//") ? next : "/financeiro/painel";

/**
 * Para as telas protegidas: administrador logado que já digitou a senha do financeiro (ou ainda precisa criá-la).
 * Sem isso, vai para a tela de senha e volta para cá depois.
 */
export async function requireFinanceAccess(path: string) {
  const user = await requireAdmin();
  if (!(await financePasswordIsSet()) || !(await isOpen(user.id))) {
    redirect(`/financeiro/acesso?next=${encodeURIComponent(path)}`);
  }
  return user;
}

// ── limite de tentativas: 5 erradas trancam por 5 minutos (por usuário, na memória do servidor)
const attempts = new Map<string, { count: number; until: number }>();
const MAX_ATTEMPTS = 5;
const LOCK_MS = 5 * 60_000;

export function lockedOut(userId: string) {
  const a = attempts.get(userId);
  if (!a || a.until <= Date.now()) return 0;
  return Math.ceil((a.until - Date.now()) / 60_000);
}

export function registerFailure(userId: string) {
  const a = attempts.get(userId);
  // depois que a tranca acaba, a contagem recomeça
  const count = a && !(a.until > 0 && a.until <= Date.now()) ? a.count + 1 : 1;
  attempts.set(userId, { count, until: count >= MAX_ATTEMPTS ? Date.now() + LOCK_MS : 0 });
}

export function clearFailures(userId: string) {
  attempts.delete(userId);
}
