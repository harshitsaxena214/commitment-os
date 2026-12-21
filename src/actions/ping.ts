/**
 * Rovo action `ping` (manifest: action -> function ping-action -> index.ping).
 * Health check: proves the agent can call our backend. Always returns "pong".
 */
export const PING_RESPONSE = 'pong';

export async function ping(): Promise<string> {
  return PING_RESPONSE;
}
