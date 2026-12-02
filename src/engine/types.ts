// Input and output of one computation (runs in the worker).
import type { Region } from '../geometry/clip';
import type { Band, PreviewRule } from '../geometry/envelope';
import type { LngLat } from '../geometry/plot';
import type { BlockedDesign, Design } from '../design/types';
import type { Assumptions, EdgeTag, RetailKind, Road, UseType } from '../rules/types';

export interface Input {
  /** Plot corners as drawn, in order (either direction). Edge i runs from corner i to corner i+1. */
  plot: LngLat[];
  /** One tag per drawn edge. */
  edges: EdgeTag[];
  roads: Road[];
  use: UseType;
  retailKind: RetailKind;
  transit: boolean;
  zoneConfirmed: boolean;
  assumptions: Assumptions;
  /** Envelope preview with some rules switched off (display only; never changes checks). */
  preview?: { band: Band; off: PreviewRule[] };
}

export interface Floor {
  storey: number; // 1 = ground; negative = basement
  base: number; // metres above ground
  top: number; // top of walls (parapet top for the roof storey)
  region: Region; // local metres
  area: number;
}

export interface Envelope {
  band: Band;
  label: string;
  floors: Floor[];
  /** Ground-level forbidden lines per edge (setback lines), local metres. */
  groundBuildable: Region;
  maxHeight: number;
  volume: number;
}

export interface RuleRow {
  id: string;
  label: string;
  value: string;
  source: string;
  status: 'T' | 'S' | 'A';
  note?: string;
}

export interface EdgeInfo {
  index: number; // index in the normalised ring
  sourceEdge: number; // drawn edge index
  kind: EdgeTag['kind'];
  roadId?: string;
  length: number;
  a: { x: number; y: number };
  b: { x: number; y: number };
}

export interface Output {
  ok: true;
  origin: LngLat;
  ring: { x: number; y: number }[];
  plotArea: number;
  edges: EdgeInfo[];
  rules: RuleRow[];
  warnings: string[];
  notChecked: string[];
  envelopes: Envelope[];
  previewEnvelope?: Envelope;
  blocked?: string; // whole-plot block (spec 2.9)
  designs: Design[];
  blockedDesigns: BlockedDesign[];
  /** Why no design passes, and what would change it. */
  noDesignReason?: string;
  ms: number;
}

export interface Failure {
  ok: false;
  origin?: LngLat;
  message: string;
  code: string;
}

export type Result = Output | Failure;

