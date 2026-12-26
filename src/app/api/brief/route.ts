import { gatewayToken, viaGateway } from "../../../gateway";
import { viaRouter, rateMessage } from "../../../router";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import {
  input,
  instructions,
  output,
  verify,
  numbered,
  InvalidBrief,
} from "../../../analysis";

export const maxDuration = 110;
const fail = (status: number, error: string) =>
  Response.json({ error }, { status });
const attempts = new Map<string, number[]>();

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return fail(415, "Ожидается JSON.");
  if (Number(request.headers.get("content-length")) > 130000)
    return fail(413, "Сократите текст до 20 000 символов.");
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return fail(400, "Введите текст встречи до 20 000 символов.");
  const token = gatewayToken(request.headers);
  const routerKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!token && !routerKey && !process.env.OPENAI_API_KEY)
    return fail(
      503,
      "На сервере не настроен ключ API. Пока доступен готовый пример.",
    );

  const ip = request.headers.get("x-real-ip") || "local";
  const cutoff = Date.now() - 60000;
  for (const [key, timestamps] of attempts)
    if (timestamps.at(-1)! < cutoff) attempts.delete(key);
  const recent = (attempts.get(ip) || []).filter((t) => t > cutoff);
  if (recent.length >= 6)
    return fail(429, "Много запросов. Повторите через минуту.");
  attempts.set(ip, [...recent, Date.now()]);

  const source = parsed.data.text;
  try {
    if (token) return await viaGateway(source, request.signal, token);
    if (routerKey) return await viaRouter(source, request.signal, routerKey);
    const client = new OpenAI({ timeout: 45000, maxRetries: 0 });
    const result = await client.responses.parse(
      {
        model: process.env.OPENAI_MODEL || "gpt-5.4",
        store: false,
        instructions,
        input: numbered(source),
        max_output_tokens: 5000,
        text: { format: zodTextFormat(output, "meeting") },
      },
      { signal: request.signal },
    );
    if (result.status !== "completed")
      return fail(
        502,
        "Не удалось завершить разбор. Попробуйте сократить текст.",
      );
    return Response.json(verify(source, result.output_parsed));
  } catch (error) {
    if (error instanceof InvalidBrief) return fail(502, error.message);
    if (error instanceof SyntaxError)
      return fail(502, "Модель вернула повреждённый JSON. Повторите запрос.");
    if (error instanceof OpenAI.APIConnectionTimeoutError)
      return fail(
        504,
        "Модель не успела ответить. Расшифровка осталась на странице. Повторите запрос или разделите встречу на части.",
      );
    if (error instanceof OpenAI.APIError) {
      if (
        token &&
        error.status === 403 &&
        error.type === "customer_verification_required"
      )
        return fail(
          503,
          "Генерация пока недоступна. Владельцу приложения нужно подтвердить аккаунт Vercel для доступа к GPT-5.",
        );
      if (error.status === 429)
        return fail(
          429,
          token
            ? "Vercel AI Gateway временно ограничил запросы. Повторите позже."
            : routerKey
              ? rateMessage(error)
              : "OpenAI временно ограничил запросы. Повторите позже.",
        );
      if (error.status === 401)
        return fail(
          503,
          token
            ? "Не удалось авторизоваться в Vercel AI Gateway. Проверьте настройки проекта."
            : "Сервис отклонил API-ключ. Проверьте настройки сервера.",
        );
      if (error.status === 402)
        return fail(
          503,
          "Для этой модели недостаточно средств или исчерпана квота.",
        );
      if (error.status === 404 || error.status === 400)
        return fail(
          503,
          "Модель недоступна с текущими настройками. Проверьте её в каталоге.",
        );
    }
    if (error instanceof OpenAI.APIError)
      return fail(503, "Сервис обработки сейчас недоступен. Повторите позже.");
    return fail(502, "Не удалось обработать ответ сервиса. Повторите запрос.");
  }
}
