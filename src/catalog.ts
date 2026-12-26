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

let cursor = 0;
export async function candidates(source: string, signal: AbortSignal) {
  const response = await fetch("https://openrouter.ai/api/v1/models", {
    next: { revalidate: 300 },
    signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
  });
  if (!response.ok) throw Error("Catalog unavailable");
  const { data } = await response.json();
  const pool = eligibleModels(data, Buffer.byteLength(source));
  const preferred = pool.filter((id) =>
    /^(openai|deepseek|anthropic)\//.test(id),
  );
  const rest = pool.filter((id) => !preferred.includes(id));
  const offset = cursor++ % Math.max(1, rest.length);
  const ids = [
    ...preferred,
    ...rest.slice(offset),
    ...rest.slice(0, offset),
  ].slice(0, 6);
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
