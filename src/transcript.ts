import { input } from "./analysis";

const maxBytes = 130_000;

export async function readTranscript(request: Request) {
  const fail = (status: number, error: string) =>
    Response.json({ error }, { status });
  const tooLarge = () => fail(413, "Сократите текст до 20 000 символов.");
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    return fail(415, "Ожидается JSON.");
  if (Number(request.headers.get("content-length")) > maxBytes)
    return tooLarge();

  // A streaming request may not have a Content-Length header.
  const reader = request.body?.getReader();
  if (!reader) return fail(400, "Введите текст встречи.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let json = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {});
        return tooLarge();
      }
      json += decoder.decode(value, { stream: true });
    }
    const result = input.safeParse(JSON.parse(json + decoder.decode()));
    return result.success
      ? result.data.text
      : fail(400, "Введите текст встречи до 20 000 символов.");
  } catch {
    return fail(400, "Не удалось прочитать текст встречи. Повторите запрос.");
  } finally {
    reader.releaseLock();
  }
}
