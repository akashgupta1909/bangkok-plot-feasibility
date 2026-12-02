// Shared rule-engine types. Pure data, no UI or map code.

/** T = read in legal text, S = secondary source, A = our assumption or interpretation. */
export type Status = 'T' | 'S' | 'A';

export interface Ruled<T> {
  value: T;
  source: string; // clause reference, e.g. "MR33 cl.2"
  status: Status;
  note?: string;
}

export const ruled = <T>(value: T, source: string, status: Status, note?: string): Ruled<T> =>
  note === undefined ? { value, source, status } : { value, source, status, note };

export type EdgeKind = 'neighbour' | 'road' | 'water';

export interface WaterInfo {
  /** Width of the water body in metres; ignored if lakeOrSea. */
  width: number;
  lakeOrSea: boolean;
}

export interface EdgeTag {
  kind: EdgeKind;
  roadId?: string; // for kind = 'road'
  water?: WaterInfo; // for kind = 'water'
}

export interface Road {
  id: string;
  /** Right-of-way width W, metres (2-100). */
  width: number;
  /** "Open to public use". */
  isPublic: boolean;
  /** "Continues to another road of the same width class". */
  continues: boolean;
  /** Width prefilled from map road class, not typed by the user. */
  widthIsGuess?: boolean;
}

export type UseType = 'condo' | 'office' | 'hotel' | 'retail';
export type RetailKind = 'shopping_centre' | 'single_occupier';

export interface Assumptions {
  lowGroundFloor: number; // 3.3
  lowTypicalFloor: number; // 2.8
  lowTypicalFloorMax: number; // 3.2
  towerGroundFloor: number; // 4.5
  towerFloor: Record<UseType, number>; // residential 3.2, office 4.0, hotel 3.2, retail 4.5
  parkingFloor: number; // 3.0
  parapet: number; // 1.2
  coreHeight: number; // 3.5
  coreShare: number; // 0.08 of top plate
  sellableShare: Record<UseType, number>;
  useAreaShare: number; // 0.85 of gross non-parking, for office/retail parking rates
  condoUnitGross: number; // 45
  hotelRoomGross: number; // 40
  parkingGrossPerSpace: number; // 35
  personsPerUnit: number; // 2
  minPlate: number; // 150
  minWing: number; // 8
  /** Deepest floor plate, window to window (daylight); 0 = no limit. */
  maxPlateDepth: Record<UseType, number>;
  grassBlockPermeable: boolean; // false
}

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  lowGroundFloor: 3.3,
  lowTypicalFloor: 2.8,
  lowTypicalFloorMax: 3.2,
  towerGroundFloor: 4.5,
  towerFloor: { condo: 3.2, office: 4.0, hotel: 3.2, retail: 4.5 },
  parkingFloor: 3.0,
  parapet: 1.2,
  coreHeight: 3.5,
  coreShare: 0.08,
  sellableShare: { condo: 0.75, office: 0.8, hotel: 0.65, retail: 0.7 },
  useAreaShare: 0.85,
  condoUnitGross: 45,
  hotelRoomGross: 40,
  parkingGrossPerSpace: 35,
  personsPerUnit: 2,
  minPlate: 150,
  minWing: 8,
  maxPlateDepth: { condo: 25, hotel: 25, office: 45, retail: 0 },
  grassBlockPermeable: false,
};

/** Facts about one building that decide which distances apply. */
export interface BuildingFacts {
  /** Ground to roof slab (23 m / 15 m classes). */
  hSlab: number;
  /** Road level to highest part incl. parapet and core (height plane, 9 m and 15 m bands). */
  hTop: number;
  storeys: number;
  /** Total floor area of the building incl. basements, parking and balconies. */
  area: number;
}
