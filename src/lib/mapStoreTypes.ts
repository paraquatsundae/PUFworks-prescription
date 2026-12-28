export interface OrchardBlock {
  id: string;
  name: string;
  cultivar: string;
  density: string;
  irrigation: string;
  areaHa?: number;
  geojson: any;
  updatedAt?: string;
}
