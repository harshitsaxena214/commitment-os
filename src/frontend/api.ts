import { makeInvoke } from '@forge/bridge';
import type { ResolverDefinitions } from '../shared/contracts';

/**
 * Typed resolver client for UI Kit components.
 *
 *   const result = await invoke('getImpactForEpic', { epicKey });
 *   if (result.ok) { ... result.data ... } else { ... result.error.message ... }
 *
 * Resolver names, payloads and responses are checked against src/shared/contracts.ts.
 */
export const invoke = makeInvoke<ResolverDefinitions>();
