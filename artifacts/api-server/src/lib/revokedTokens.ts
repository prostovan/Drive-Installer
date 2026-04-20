/**
 * In-memory store of revoked JWT tokens.
 * When a session is terminated, the token is added here.
 * requireAuth checks this before passing the request through.
 *
 * Note: cleared on server restart — that's acceptable because
 * a server restart makes all connected clients re-connect anyway.
 */
const revokedSet = new Set<string>();

export function revokeToken(token: string): void {
  revokedSet.add(token);
}

export function isTokenRevoked(token: string): boolean {
  return revokedSet.has(token);
}
