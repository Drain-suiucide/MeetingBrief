import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import {
  instructions,
  InvalidBrief,
  numbered,
  output,
  verify,
} from "./analysis";

export const gatewayModel = "openai/gpt-5";

export function gatewayToken(headers: Pick<Headers, "get">) {
  if (process.env.USE_VERCEL_GATEWAY !== "true") return undefined;
  if (process.env.VERCEL === "1") {
    const token = headers.get("x-vercel-oidc-token");
    if (token) return token;
  }
  return process.env.VERCEL_OIDC_TOKEN?.trim();
}

export async function viaGateway(
  source: string,
  signal: AbortSignal,
  token: string,
) {
  const client = new OpenAI({
    apiKey: token,
    baseURL: "https://ai-gateway.vercel.sh/v1",
    timeout: 90_000,
    maxRetries: 0,
  });
  const result = await client.chat.completions.create(
    {
      model: gatewayModel,
      reasoning_effort: "minimal",
      max_completion_tokens: 5000,
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: numbered(source) },
      ],
      response_format: zodResponseFormat(output, "meeting"),
    },
    { signal },
  );
  const choice = result.choices?.[0];
  if (choice?.finish_reason !== "stop" || !choice.message.content)
    throw new InvalidBrief(
      "GPT-5 не завершила ответ. Попробуйте сократить текст встречи.",
    );
  return Response.json(verify(source, JSON.parse(choice.message.content)));
}
