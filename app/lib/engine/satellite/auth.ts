/**
 * Copernicus Data Space (Sentinel Hub) OAuth, client_credentials grant.
 * Reads SH_CLIENT_ID / SH_CLIENT_SECRET from the environment. The token is
 * cached in memory until shortly before it expires. Credentials and tokens
 * are never logged.
 */
export const TOKEN_URL =
  "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token";

export class SatelliteConfigError extends Error {}
export class SatelliteApiError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

let cached: { token: string; expiresAt: number } | null = null;

export function clearTokenCache() {
  cached = null;
}

export async function getToken(fetchImpl: typeof fetch = fetch): Promise<string> {
  if (cached && Date.now() < cached.expiresAt) return cached.token;
  const id = process.env.SH_CLIENT_ID;
  const secret = process.env.SH_CLIENT_SECRET;
  if (!id || !secret) {
    throw new SatelliteConfigError(
      "Missing Copernicus credentials: set SH_CLIENT_ID and SH_CLIENT_SECRET in app/.env.local",
    );
  }
  const res = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
  });
  if (!res.ok) {
    throw new SatelliteApiError(
      res.status === 401 || res.status === 400
        ? `Copernicus login failed (${res.status}): check SH_CLIENT_ID / SH_CLIENT_SECRET`
        : `Copernicus token request failed (${res.status})`,
      res.status,
    );
  }
  const body = (await res.json()) as { access_token: string; expires_in: number };
  // Refresh 60 s early so a token never expires mid-request.
  cached = { token: body.access_token, expiresAt: Date.now() + Math.max(0, body.expires_in - 60) * 1000 };
  return cached.token;
}
