// Designs, as generated and as re-measured by the checker.
import type { Region } from '../geometry/clip';
import type { Band } from '../geometry/envelope';
import type { UseType } from '../rules/types';

export type FloorUse = UseType | 'parking' | 'lobby';

export interface DesignFloor {
  storey: number; // 1 = ground, -1 = first basement
  base: number;
  top: number; // top of walls (next slab level)
  region: Region; // floor plate outline incl. balconies
  use: FloorUse;
  /** Part of the plate that is balcony (drawn, counted in G and footprint). */
  balcony: Region;
  /** Floor area used for parking (bays, aisles, ramps), and spaces it holds. */
  parkingArea: number;
  spaces: number;
}

export interface DesignBuilding {
  id: string;
  name: string;
  /** Floors from lowest basement up. */
  floors: DesignFloor[];
  /** Roof slab level (H_slab). */
  roof: number;
  parapet: number; // parapet height above roof slab
  core: { region: Region; height: number }; // on the roof
  /** Podium storeys (tower scheme), for colour. */
  podiumStoreys: number;
  /** Ground-floor ramp and drive, kept off the permeable area. */
  drive: Region;
  /** Parking spaces provided. */
  spaces: number;
  /** Design regime: strict rules applied to this building. */
  strict: boolean;
}

export interface CheckRow {
  id: string;
  rule: string;
  required: string;
  actual: string;
  pass: boolean;
  source: string;
  status: 'T' | 'S' | 'A';
  building?: string;
}

export interface ScheduleRow {
  building: string;
  storey: number;
  label: string;
  use: FloorUse;
  gross: number;
  sellable: number;
  spaces: number;
}

export type DesignKind = 'A' | 'B' | 'C';

export interface Design {
  id: string; // e.g. "A-bar"
  kind: DesignKind;
  name: string;
  variant: string;
  band: Band;
  buildings: DesignBuilding[];
  checks: CheckRow[];
  pass: boolean;
  schedule: ScheduleRow[];
  G: number;
  far: number;
  sellable: number;
  footprint: number;
  openSpace: number;
  permeable: number;
  fireLanes: Region;
  /** 12 m access strips of strict buildings (MR33 cl.2 para 3). */
  accessStrips: Region;
  permeableRegion: Region;
  units?: number;
  rooms?: number;
  summary: string;
  warnings: string[];
  parkingRequired: number;
  /** All driveways (kept off the permeable area). */
  drives: Region;
}

export interface BlockedDesign {
  kind: DesignKind;
  name: string;
  reason: string;
}
