import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  deriveStudioIntegrationStates,
  getIntegrationCatalogEntry,
  integrationCatalog,
  listIntegrationCatalogEntries,
} from "../src/index.js";
import {
  lightweightIntegrationCatalog,
} from "../src/lightweight.js";
import type { IntegrationCatalogProviderId } from "../src/catalog.js";

const packageRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

describe("integration catalog", () => {
  it("offers a lightweight metadata-only catalog entrypoint", () => {
    expect(lightweightIntegrationCatalog).toHaveLength(integrationCatalog.length);
    expect(Object.keys(lightweightIntegrationCatalog[0] ?? {}).sort()).toEqual([
      "category", "id", "importPath", "manifestExport", "name", "packageName", "provider", "trustLevel",
    ]);
  });
  it("lists metadata-only catalog entries with normalized coverage and readiness fields", () => {
    expect(integrationCatalog.length).toBeGreaterThan(0);
    expect(integrationCatalog.every((entry) => entry.packageName && entry.implementation.sdkPackage)).toBe(true);
    expect(integrationCatalog.every((entry) => entry.adapterCoverage.scope && entry.implementation.documentationPath)).toBe(true);
    expect(integrationCatalog.every((entry) => Array.isArray(entry.readiness.credentialRequirements))).toBe(true);
    expect(listIntegrationCatalogEntries({ category: "voice" }).length).toBeGreaterThan(0);
  });

  it("does not expose duplicate capability/provider-object rows", () => {
    for (const entry of integrationCatalog) {
      const keys = entry.capabilities.map((capability) => [
        capability.capability,
        capability.providerObjects.map((providerObject) => providerObject.kind).sort().join(","),
      ].join(":"));
      expect(new Set(keys).size, entry.id).toBe(keys.length);
    }
  });

  it("uses current hyphenated provider categories in catalog queries", () => {
    const contactCenterEntries = listIntegrationCatalogEntries({ category: "contact-center" });

    expect(contactCenterEntries).toHaveLength(12);
    expect(listIntegrationCatalogEntries({ category: "contact_center" })).toHaveLength(12);
    expect(listIntegrationCatalogEntries({ category: "Contact Center" })).toHaveLength(12);
    expect(contactCenterEntries.every((entry) => entry.packageName.startsWith("@cognidesk/integration-contact-center-"))).toBe(true);
  });

  it("separates catalog availability from target installation and readiness", () => {
    const twilio = getIntegrationCatalogEntry("voice.twilio");
    if (!twilio) throw new Error("voice.twilio catalog entry is missing");

    const states = deriveStudioIntegrationStates({
      catalog: [twilio],
      targetProviderPackages: [{ id: "voice.twilio", packageName: "@cognidesk/integration-voice-twilio" }],
      providerReadiness: [{ providerPackageId: "voice.twilio", status: "ready" }],
      credentialStatuses: [{ providerPackageId: "voice.twilio", requirementId: "twilio-account", state: "configured" }],
    });

    expect(states[0]).toMatchObject({
      providerPackageId: "voice.twilio",
      catalog: { state: "available" },
      installation: { state: "installed" },
      readiness: { state: "ready" },
    });
  });

  it("prefers split provider package imports for migrated enterprise service clouds", () => {
    expect(getIntegrationCatalogEntry("ticketing.oracle-service")).toMatchObject({
      importPath: "@cognidesk/integration-ticketing-oracle-service/manifest",
      packageName: "@cognidesk/integration-ticketing-oracle-service",
      implementation: {
        strategy: "provider-rest-adapter",
        runtimePackage: "@cognidesk/integration-ticketing-oracle-service",
        manifestSource: "integrations/ticketing/oracle-service/src/manifest.ts",
        manifestSourceKind: "manifest-only",
      },
    });
    expect(getIntegrationCatalogEntry("ticketing.pega-customer-service")).toMatchObject({
      importPath: "@cognidesk/integration-ticketing-pega-customer-service/manifest",
      packageName: "@cognidesk/integration-ticketing-pega-customer-service",
      implementation: {
        strategy: "provider-rest-adapter",
        runtimePackage: "@cognidesk/integration-ticketing-pega-customer-service",
        manifestSource: "integrations/ticketing/pega-customer-service/src/manifest.ts",
        manifestSourceKind: "manifest-only",
      },
    });
    expect(getIntegrationCatalogEntry("ticketing.sap-service-cloud")).toMatchObject({
      importPath: "@cognidesk/integration-ticketing-sap-service-cloud/manifest",
      packageName: "@cognidesk/integration-ticketing-sap-service-cloud",
      implementation: {
        strategy: "support-workflow-adapter",
        runtimePackage: "@cognidesk/integration-ticketing-sap-service-cloud",
        manifestSource: "integrations/ticketing/sap-service-cloud/src/manifest.ts",
        manifestSourceKind: "manifest-only",
      },
    });
  });

  it("keeps migrated enterprise service clouds on split package catalog entries", () => {
    const migratedProviders = [
      {
        id: "ticketing.oracle-service",
        importPath: "@cognidesk/integration-ticketing-oracle-service/manifest",
        packageName: "@cognidesk/integration-ticketing-oracle-service",
      },
      {
        id: "ticketing.pega-customer-service",
        importPath: "@cognidesk/integration-ticketing-pega-customer-service/manifest",
        packageName: "@cognidesk/integration-ticketing-pega-customer-service",
      },
      {
        id: "ticketing.sap-service-cloud",
        importPath: "@cognidesk/integration-ticketing-sap-service-cloud/manifest",
        packageName: "@cognidesk/integration-ticketing-sap-service-cloud",
      },
    ] as const;

    for (const provider of migratedProviders) {
      expect(getIntegrationCatalogEntry(provider.id)).toMatchObject({
        importPath: provider.importPath,
        packageName: provider.packageName,
        implementation: {
          manifestSourceKind: "manifest-only",
          runtimePackage: provider.packageName,
        },
      });
    }
  });

  it("keeps catalog entries on split provider manifest imports", () => {
    expect(integrationCatalog.every((entry) => entry.importPath === `${entry.packageName}/manifest`)).toBe(true);
    expect(integrationCatalog.every((entry) => entry.packageName.startsWith("@cognidesk/integration-"))).toBe(true);
    expect(integrationCatalog.every((entry) => entry.implementation.manifestSourceKind === "manifest-only")).toBe(true);
  });

  it("does not import provider runtime packages from catalog source or build output", async () => {
    const files = [
      "src/index.ts",
      "src/catalog.ts",
      "src/catalog.generated.ts",
      "src/studio.ts",
      "dist/index.js",
      "dist/chunk-*.js",
    ];
    const contents = await Promise.all(files.map((file) => readPossiblyGlobbed(file)));
    const joined = contents.join("\n");

    expect(joined).not.toMatch(/from\s+["']@cognidesk\/integrations/);
    expect(joined).not.toMatch(/import\(\s*["']@cognidesk\/integrations/);
    expect(joined).not.toMatch(/from\s+["']@cognidesk\/core/);
    expect(joined).not.toMatch(/from\s+["']openai/);
  });
});

// Compile-time regression: generated IDs must remain literals rather than widening to string.
type IsWideString<T> = string extends T ? true : false;
const catalogIdMustRemainLiteral: IsWideString<IntegrationCatalogProviderId> = false;
void catalogIdMustRemainLiteral;

async function readPossiblyGlobbed(file: string): Promise<string> {
  if (!file.includes("*")) return readFile(path.join(packageRoot, file), "utf8").catch(() => "");
  const [prefix = "", suffix = ""] = file.split("*");
  const directory = path.dirname(path.join(packageRoot, prefix));
  const basenamePrefix = path.basename(prefix);
  const entries = await import("node:fs/promises").then((fs) => fs.readdir(directory)).catch(() => []);
  const matches = entries.filter((entry) => entry.startsWith(basenamePrefix) && entry.endsWith(suffix));
  const contents = await Promise.all(matches.map((entry) => readFile(path.join(directory, entry), "utf8")));
  return contents.join("\n");
}
