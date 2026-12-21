import { makeResolver } from '@forge/resolver';
import type { ResolverDefinitions } from '../shared/contracts';
import { handlers } from './handlers';

/** Forge function `resolver` (manifest) -> index.handler. Serves every UI module. */
export const handler = makeResolver<ResolverDefinitions>(handlers);
