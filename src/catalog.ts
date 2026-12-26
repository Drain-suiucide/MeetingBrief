import { z } from "zod";

export const outputBudget = 8192;
const entry = z.object({
  id: z.string().regex(/^[a-z0-9._-]+\/[a-z0-9._:-]+:free$/i),
  pricing: z.object({ prompt: z.literal("0"), completion: z.literal("0") }),
  architecture: z.object({ output_modalities: z.array(z.string()) }),
  context_length: z.number(),
  top_provider: z
    .object({ max_completion_tokens: z.number().nullish() })
    .nullish(),
  supported_parameters: z.array(z.string()),
});

export function eligibleModels(data: unknown, sourceBytes: number) {
  const ids = new Set<string>();
  if (!Array.isArray(data)) return [];
  for (const row of data) {
    const parsed = entry.safeParse(row);
    if (!parsed.success) continue;
    const m = parsed.data;
    if (
      m.context_length >= sourceBytes + outputBudget + 3000 &&
      (m.top_provider?.max_completion_tokens ?? Infinity) >= outputBudget &&
      m.architecture.output_modalities.includes("text") &&
      m.supported_parameters.includes("structured_outputs") &&
      m.supported_parameters.includes("response_format")
    )
      ids.add(m.id);
  }
  return [...ids];
}

// Stable preference among models that already passed the price and schema checks.
const priority = [
  "prime-intellect/intellect-4:free",
  "z-ai/glm-5.3:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "particle-ai/particle-1:free",
];

function rank(id: string) {
  if (/^(openai|deepseek|anthropic)\//.test(id)) return -1;
  const index = priority.indexOf(id);
  return index === -1 ? priority.length : index;
}

export function orderedModels(ids: string[]) {
  return ids
    .filter((id) => id !== "liquid/lfm-3-1.7b:free")
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export async function candidates(source: string, signal: AbortSignal) {
  const response = await fetch("https://openrouter.ai/api/v1/models", {
    next: { revalidate: 300 },
    signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
  });
  if (!response.ok) throw Error("Catalog unavailable");
  const { data } = await response.json();
  const pool = eligibleModels(data, Buffer.byteLength(source));
  const ids = orderedModels(pool).slice(0, 6);
  const capabilities = new Map<string, string[]>();
  for (const row of data) {
    const checked = entry.safeParse(row);
    if (checked.success)
      capabilities.set(checked.data.id, checked.data.supported_parameters);
  }
  return ids.map((id) => ({
    id,
    reasoning: capabilities.get(id)?.includes("reasoning") ?? false,
  }));
}
