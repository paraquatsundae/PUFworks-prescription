export interface OrchardBlock {
  id: string;
  name: string;
  cultivar: string;
  density: string;
  irrigation: string;
  areaHa?: number;
  geojson: any;
  /** RTK base station this paddock is worked from. */
  rtkStationId?: string | null;
  updatedAt?: string;
}
