import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigStore } from "./config-store.ts";
import { resolveEmbedding, toChromaEf } from "./embeddings.ts";

describe("embeddings EF mapping and matching", () => {
  it("round-trips Gemini, Cohere and Azure OpenAI profiles via toChromaEf and resolveEmbedding", () => {
    const store = new ConfigStore(mkdtempSync(join(tmpdir(), "chromadb-gui-ef-")));
    const gem = store.saveProfile({ name: "my-gemini", type: "gemini", model: "gemini-embedding-001", apiKey: "k1" });
    const coh = store.saveProfile({ name: "my-cohere", type: "cohere", model: "embed-multilingual-v3.0", apiKey: "k2" });
    const az = store.saveProfile({
      name: "my-azure",
      type: "azure-openai",
      baseUrl: "https://demo.openai.azure.com",
      model: "dep-embed",
      apiVersion: "2024-02-01",
      apiKey: "k3",
    });

    const gemEf = toChromaEf(store.getProfile(gem.id)!);
    expect(gemEf).toEqual({ type: "known", name: "google_genai", config: { api_key_env_var: "GEMINI_API_KEY", model_name: "gemini-embedding-001" } });
    expect(resolveEmbedding(store, "c1", "col-gem", gemEf).profileId).toBe(gem.id);

    const cohEf = toChromaEf(store.getProfile(coh.id)!);
    expect(cohEf.name).toBe("cohere");
    expect(resolveEmbedding(store, "c1", "col-coh", cohEf).profileId).toBe(coh.id);

    const azEf = toChromaEf(store.getProfile(az.id)!);
    expect(azEf.name).toBe("openai");
    expect(azEf.config?.api_type).toBe("azure");
    expect(resolveEmbedding(store, "c1", "col-az", azEf).profileId).toBe(az.id);
  });
});
