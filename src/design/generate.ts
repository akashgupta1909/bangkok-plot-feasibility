// Design generator (spec section 5). Filled in after the map milestone.
import type { RoadRun, Site } from '../geometry/envelope';
import type { Envelope, Input } from '../engine/types';
import type { BlockedDesign, Design } from './types';

export interface GenContext {
  site: Site;
  runs: RoadRun[];
  input: Input;
  envelopes: Envelope[];
  coarse: boolean;
}

export function generateDesigns(_ctx: GenContext): { designs: Design[]; blocked: BlockedDesign[]; noDesignReason?: string } {
  return { designs: [], blocked: [] };
}
