import { createPublicKey, verify } from "crypto";
import { NextRequest, NextResponse } from "next/server";

// The other write routes trust the shared x-api-token, which every browser has. The messages routes take
// files, so they also check who is asking: the person's own Keycloak token, its signature and its roles.

const MESSAGE_ROLES = ["lineup_messages", "lineup_admin"];
const KEYS_TTL_MS = 60 * 60_000;
const KEYS_RETRY_MS = 30_000;
let keys: { at: number; byKid: Map<string, JsonWebKey> } | null = null;

const issuer = () =>
  `${(process.env.NEXT_PUBLIC_KEYCLOAK_URL ?? "").replace(/\/+$/, "")}/realms/${process.env.NEXT_PUBLIC_KEYCLOAK_REALM}`;

async function keyFor(kid: string): Promise<JsonWebKey | undefined> {
  const age = keys ? Date.now() - keys.at : Infinity;
  // an unknown key id means Keycloak may have rotated its keys: look again, but not on every bad token
  if (!keys || age > KEYS_TTL_MS || (!keys.byKid.has(kid) && age > KEYS_RETRY_MS)) {
    const res = await fetch(`${issuer()}/protocol/openid-connect/certs`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Keycloak keys: ${res.status}`);
    const body = (await res.json()) as { keys: (JsonWebKey & { kid?: string; use?: string })[] };
    keys = { at: Date.now(), byKid: new Map(body.keys.filter((k) => k.kid && k.kty === "RSA" && k.use !== "enc").map((k) => [k.kid as string, k])) };
  }
  return keys.byKid.get(kid);
}

interface Claims {
  iss?: string; exp?: number; nbf?: number; azp?: string; typ?: string;
  realm_access?: { roles?: string[] };
  name?: string; preferred_username?: string; email?: string;
}

export async function verifyToken(token: string): Promise<Claims | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header: { alg?: string; kid?: string };
  let claims: Claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!header || !claims || header.alg !== "RS256" || !header.kid) return null;
  const jwk = await keyFor(header.kid);
  if (!jwk) return null;
  const good = verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: { ...jwk }, format: "jwk" }), Buffer.from(parts[2], "base64url"));
  if (!good) return null;
  const now = Date.now() / 1000;
  if (claims.iss !== issuer() || claims.azp !== process.env.NEXT_PUBLIC_KEYCLOAK_CLIENT_ID) return null;
  if (typeof claims.exp !== "number" || claims.exp < now - 10) return null;
  if (typeof claims.nbf === "number" && claims.nbf > now + 30) return null;
  return claims;
}

/** The signed-in person's name when they may edit messages; otherwise the response to send back. */
export async function requireMessageEditor(req: NextRequest): Promise<{ name: string } | NextResponse> {
  const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
  let claims: Claims | null;
  try {
    claims = token ? await verifyToken(token) : null;
  } catch (e) {
    console.error("[messages] could not check the sign-in", e);
    return NextResponse.json({ error: "לא ניתן לבדוק את ההרשאה כרגע, כדאי לנסות שוב" }, { status: 503 });
  }
  if (!claims) return NextResponse.json({ error: "צריך להתחבר מחדש" }, { status: 401 });
  if (!(claims.realm_access?.roles ?? []).some((r) => MESSAGE_ROLES.includes(r))) {
    return NextResponse.json({ error: "אין לך הרשאה לערוך הודעות" }, { status: 403 });
  }
  return { name: claims.name || claims.preferred_username || claims.email || "" };
}
