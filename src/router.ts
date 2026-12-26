import { candidates, outputBudget } from "./catalog";
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import {
  instructions,
  output,
  verify,
  numbered,
  InvalidBrief,
} from "./analysis";

export function routerModel() {
  const value = process.env.OPENROUTER_MODEL?.trim() || "auto";
  if (value.endsWith(":free") && process.env.OPENROUTER_FALLBACK !== "false")
    return "auto";
  return value;
}

type RouterError = InstanceType<typeof OpenAI.APIError>;

function rateLimit(error: RouterError) {
  const data = error.error as
    | { metadata?: { provider_name?: string; provider_code?: unknown } }
    | undefined;
  if (/free-models-per-day|daily limit|requests per day/i.test(error.message))
    return "daily";
  if (/free-models-per-min|requests per minute/i.test(error.message))
    return "minute";
  if (data?.metadata?.provider_name || data?.metadata?.provider_code)
    return "provider";
  return "unknown";
}

function retryDelay(error: RouterError) {
  const retry = error.headers?.get("retry-after")?.trim();
  if (retry && /^\d+$/.test(retry)) return Number(retry);
  const date = retry ? Date.parse(retry) : NaN;
  const reset = Number(error.headers?.get("x-ratelimit-reset"));
  const until = Number.isFinite(date)
    ? date
    : reset < 1e12
      ? reset * 1000
      : reset;
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

function canSwitchModel(error: unknown) {
  if (error instanceof OpenAI.APIConnectionTimeoutError) return true;
  return (
    error instanceof OpenAI.APIError &&
    error.status === 429 &&
    rateLimit(error) === "provider" &&
    error.headers?.get("x-should-retry") !== "false" &&
    retryDelay(error) === 0
  );
}

export function rateMessage(error: RouterError) {
  const wait = retryDelay(error);
  const reason = {
    daily: "Дневной лимит OpenRouter исчерпан.",
    minute: "Исчерпан минутный лимит OpenRouter.",
    provider:
      "Поставщик модели временно ограничил запросы. Расшифровка осталась на странице.",
    unknown: "OpenRouter временно ограничил запросы.",
  }[rateLimit(error)];
  return (
    reason +
    " " +
    (wait > 0 && wait <= 86400
      ? wait < 90
        ? "Повторите через " + wait + " сек."
        : "Повторите через " + Math.ceil(wait / 60) + " мин."
      : "Попробуйте позже.")
  );
}

export async function viaRouter(
  source: string,
  signal: AbortSignal,
  key: string,
) {
  const model = routerModel();
  const free = model === "auto" || model.endsWith(":free");
  if (!free && process.env.OPENROUTER_ALLOW_PAID !== "true") {
    return Response.json(
      { error: "Платная модель отключена в настройках сервера." },
      { status: 403 },
    );
  }
  const api = new OpenAI({
    apiKey: key,
    baseURL: "https://openrouter.ai/api/v1",
    maxRetries: 0,
  });
  const input = numbered(source);
  const deadline = Date.now() + 95_000;
  let pool = [{ id: model, reasoning: false }];
  if (model === "auto") {
    try {
      pool = await candidates(input, signal);
    } catch {
      return Response.json(
        { error: "Не удалось загрузить каталог OpenRouter. Повторите позже." },
        { status: 503 },
      );
    }
    if (!pool.length)
      return Response.json(
        {
          error:
            "Нет бесплатных моделей с нужным форматом ответа и размером контекста.",
        },
        { status: 503 },
      );
  }
  async function complete(group: typeof pool, retry = false) {
    const remaining = deadline - Date.now();
    const reserve = !retry && pool.length > group.length;
    const models = group.map((m) => m.id);
    const compact = retry
      ? " Ответь кратко. Каждую задачу назови одной короткой фразой. Не пропускай поручения."
      : "";
    return api.post<OpenAI.Chat.Completions.ChatCompletion>(
      "/chat/completions",
      {
        signal,
        timeout: Math.max(1, reserve ? Math.floor(remaining / 2) : remaining),
        body: {
          ...(models.length === 1 ? { model: models[0] } : { models }),
          messages: [
            { role: "system", content: instructions + compact },
            { role: "user", content: input },
          ],
          max_tokens: free ? outputBudget : 5000,
          ...(group.every((m) => m.reasoning)
            ? { reasoning: { effort: "low" } }
            : {}),
          response_format: zodResponseFormat(output, "meeting"),
          provider: {
            require_parameters: true,
            ...(free ? { max_price: { prompt: 0, completion: 0 } } : {}),
          },
        },
      },
    );
  }

  // OpenRouter can return HTTP 200 with a truncated generation.
  let group = pool.slice(0, 3);
  let result;
  try {
    result = await complete(group);
  } catch (error) {
    if (
      !canSwitchModel(error) ||
      model !== "auto" ||
      pool.length <= group.length ||
      signal.aborted ||
      deadline - Date.now() <= 5000
    )
      throw error;
    // A failed request may have tried any model in the first group.
  }
  if (
    !result ||
    (model === "auto" &&
      result.choices?.[0]?.finish_reason === "length" &&
      !signal.aborted &&
      deadline - Date.now() > 5000)
  ) {
    const actual = result?.model?.replace(/:free$/, "");
    const others = pool.slice(group.length);
    const index = group.findIndex((m) => m.id.replace(/:free$/, "") === actual);
    if (index >= 0) others.push(...group.slice(index + 1));
    if (others.length) {
      group = others.slice(0, 3);
      result = await complete(group, true);
    }
  }
  if (!result) throw new OpenAI.APIConnectionTimeoutError();
  const choice = result.choices?.[0];
  if (choice?.finish_reason !== "stop" || !choice.message.content)
    throw new InvalidBrief(
      choice?.finish_reason === "length"
        ? "Модель остановилась до завершения резюме. Текст сохранён. Повторите запрос или разделите встречу на части."
        : "Модель не завершила ответ. Повторите запрос.",
    );
  return Response.json(verify(source, JSON.parse(choice.message.content)), {
    headers: {
      "X-Meeting-Model":
        result.model || (group.length === 1 ? group[0].id : "auto"),
    },
  });
}
