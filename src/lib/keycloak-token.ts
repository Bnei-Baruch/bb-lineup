import keycloak from "@/lib/keycloak";

/** The signed-in person's token for routes that check who is asking (src/lib/server-auth.ts). */
export async function authHeaders(): Promise<Record<string, string>> {
  await keycloak.updateToken(30).catch(() => {});
  return keycloak.token ? { Authorization: `Bearer ${keycloak.token}` } : {};
}
