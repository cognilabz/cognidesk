import { lightweightIntegrationCatalogEntries } from "./lightweight.generated.js";

export interface LightweightIntegrationCatalogEntry {
  id: string;
  category: string;
  provider: string;
  packageName: string;
  importPath: string;
  manifestExport: string;
  name: string;
  trustLevel: string;
}

export const lightweightIntegrationCatalog = lightweightIntegrationCatalogEntries;
export type LightweightIntegrationCatalogProviderId = typeof lightweightIntegrationCatalogEntries[number]["id"];

const lightweightCatalogById: ReadonlyMap<string, LightweightIntegrationCatalogEntry> = new Map(
  lightweightIntegrationCatalog.map((entry) => [entry.id, entry]),
);

export function getLightweightIntegrationCatalogEntry(id: string): LightweightIntegrationCatalogEntry | undefined {
  return lightweightCatalogById.get(id);
}
