import { test } from "node:test";
import assert from "node:assert/strict";
import { input, verify } from "../src/analysis";
import { editedBrief, example, sample, plainText } from "../src/brief";
import { POST } from "../src/app/api/brief/route";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

delete process.env.VERCEL_OIDC_TOKEN;
delete process.env.USE_VERCEL_GATEWAY;

test("reject empty, whitespace and oversized input", () => {
  for (const text of ["", " \n ", "a".repeat(20001)])
    assert.equal(input.safeParse({ text }).success, false);
});
const modelReply = {
  summary: sample.summary,
  tasks: sample.tasks.map(({ title, owner, deadline }, i) => ({
    title,
    owner,
    deadline,
    sources: [i === 2 ? 5 : 4],
  })),
};
test("sample quotes and explicit deadline survive", () => {
  const data = verify(example, modelReply);
  assert.equal(plainText(data), plainText(sample));
  data.tasks.forEach((task, i) => {
    assert.ok(task.quote.includes(sample.tasks[i].quote));
    for (const { start, text } of task.evidence)
      assert.equal(example.slice(start, start + text.length), text);
  });
});
test("release day outside task quote is removed", () => {
  const tasks = modelReply.tasks.map((t) => ({ ...t, deadline: "в пятницу" }));
  assert.equal(verify(example, { ...sample, tasks }).tasks[0].deadline, null);
});
test("no invented owner, even as a substring", () => {
  const task = { ...modelReply.tasks[0], owner: "ня" };
  assert.equal(
    verify(example, { ...sample, tasks: [task] }).tasks[0].owner,
    null,
  );
});
test("reject ungrounded quote and malformed responses", () => {
  assert.throws(() => verify("Добрый день", modelReply));
  assert.throws(() => verify(example, {}));
});
test("no actions", () => {
  const data = verify("Привет", { summary: "Приветствие", tasks: [] });
  assert.match(plainText(data), /не обсуждались/);
});
function request(text: string) {
  return new Request("http://localhost/api/brief", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
}
test("API rejects blank input before calling model", async () =>
  assert.equal((await POST(request("  "))).status, 400));
test("SDK round trip against a local Responses API stub", async (t) => {
  let sent: unknown;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    sent = JSON.parse(body);
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: JSON.stringify(modelReply),
                annotations: [],
              },
            ],
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
  });
  process.env.OPENAI_BASE_URL =
    "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/v1";
  process.env.OPENAI_API_KEY = "test";
  delete process.env.OPENROUTER_API_KEY;
  const response = await POST(request(example));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), verify(example, modelReply));
  assert.equal(
    (sent as { text: { format: { strict: boolean } } }).text.format.strict,
    true,
  );
});

import { eligibleModels } from "../src/catalog";
const entry = {
  id: "z-ai/glm-5.3:free",
  pricing: { prompt: "0", completion: "0" },
  architecture: { output_modalities: ["text"] },
  context_length: 32000,
  supported_parameters: ["structured_outputs", "response_format"],
};
const catalog = [
  entry,
  { ...entry, id: "vendor/other:free" },
  { ...entry, id: "new/model:free" },
];
test("filter missing schema, fees, short context, aliases, duplicates", () => {
  assert.deepEqual(
    eligibleModels(
      [
        entry,
        entry,
        { ...entry, id: "v/paid" },
        { ...entry, id: "v/b:free", pricing: { prompt: "0", completion: "1" } },
        { ...entry, id: "v/c:free", supported_parameters: [] },
        { ...entry, id: "v/d:free", context_length: 512 },
        { ...entry, id: "~v/model:free" },
      ],
      500,
    ),
    [entry.id],
  );
});
test("OpenRouter uses a free model, strict schema and verified output", async (t) => {
  process.env.OPENROUTER_API_KEY = "test";
  process.env.VERCEL_OIDC_TOKEN = "unused-token";
  t.after(() => {
    delete process.env.VERCEL_OIDC_TOKEN;
  });
  process.env.OPENROUTER_MODEL = "z-ai/glm-5.3:free";
  let called = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (String(url).endsWith("/models"))
      return Response.json({ data: catalog });
    called++;
    assert.equal(String(url), "https://openrouter.ai/api/v1/chat/completions");
    const body = JSON.parse(String(init.body));
    assert.ok(body.models.includes("new/model:free"));
    assert.ok(
      body.models.length === 3 &&
        body.models.every((id: string) => id.endsWith(":free")),
    );
    assert.equal(body.response_format.json_schema.strict, true);
    assert.equal(body.provider.max_price.prompt, 0);
    return Response.json({
      model: "new/model:free",
      choices: [
        {
          finish_reason: "stop",
          message: { content: JSON.stringify(modelReply) },
        },
      ],
    });
  });
  const response = await POST(request(example));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), verify(example, modelReply));
  assert.equal(response.headers.get("X-Meeting-Model"), "new/model:free");
  assert.equal(called, 1);
});
test("no paid request without explicit opt in", async (t) => {
  process.env.OPENROUTER_API_KEY = "test";
  process.env.OPENROUTER_MODEL = "openai/gpt-5.4";
  process.env.OPENROUTER_ALLOW_PAID = "false";
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  assert.equal((await POST(request(example))).status, 403);
  assert.equal(fetch.mock.callCount(), 0);
});
test("OpenRouter 429 daily limit and retry hint without sensitive data", async (t) => {
  process.env.OPENROUTER_MODEL = "z-ai/glm-5.3:free";
  process.env.OPENROUTER_API_KEY = "test";
  t.mock.method(globalThis, "fetch", async (url: string) =>
    String(url).endsWith("/models")
      ? Response.json({ data: catalog })
      : Response.json(
          {
            error: {
              message: "free-models-per-day private details",
              code: 429,
            },
          },
          { status: 429, headers: { "Retry-After": "120" } },
        ),
  );
  const response = await POST(request(example));
  assert.equal(response.status, 429);
  const message = (await response.json()).error;
  assert.match(message, /Дневной лимит.*2 мин/);
  assert.doesNotMatch(message, /private/);
});
test("empty catalog never triggers inference", async (t) => {
  process.env.OPENROUTER_MODEL = "auto";
  process.env.OPENROUTER_API_KEY = "test";
  const fn = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: [] }),
  );
  assert.equal((await POST(request(example))).status, 503);
  assert.equal(fn.mock.callCount(), 1);
});

test("editing preserves evidence, clears optional fields and updates copied text", () => {
  const original = verify(example, {
    ...modelReply,
    tasks: [modelReply.tasks[2]],
  });
  const fields = new FormData();
  fields.set("summary", " Итоги ");
  fields.set("title-0", " Уточнить список ");
  fields.set("owner-0", " ");
  fields.set("deadline-0", "");
  const edited = editedBrief(original, fields);
  assert.deepEqual(edited.tasks[0], {
    ...original.tasks[0],
    title: "Уточнить список",
    owner: null,
    deadline: null,
  });
  assert.equal(original.tasks[0].owner, "Лена");
  assert.equal(plainText(edited), "Итоги\n\nЗадачи\n• Уточнить список");
  fields.set("owner-0", "Ира");
  fields.set("deadline-0", "завтра");
  assert.match(
    plainText(editedBrief(edited, fields)),
    /Ира — Уточнить список — завтра/,
  );
  assert.deepEqual(editedBrief({ summary: "", tasks: [] }, fields), {
    summary: "Итоги",
    tasks: [],
  });
});

import OpenAI from "openai";
import { viaRouter } from "../src/router";

test("auto retries a timeout only with unused free models", async (t) => {
  process.env.OPENROUTER_MODEL = "auto";
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: [...catalog, { ...entry, id: "another/model:free" }],
    }),
  );
  const attempts: string[][] = [];
  t.mock.method(
    OpenAI.prototype,
    "post",
    async (
      _path: string,
      {
        body,
        timeout,
      }: { body: { models?: string[]; model: string }; timeout: number },
    ) => {
      attempts.push(body.models ?? [body.model]);
      if (attempts.length === 1) {
        assert.ok(timeout > 40000 && timeout <= 47500);
        throw new OpenAI.APIConnectionTimeoutError();
      }
      return {
        model: body.model ?? body.models?.[0],
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(modelReply) },
          },
        ],
      };
    },
  );
  const result = await viaRouter(example, new AbortController().signal, "test");
  assert.deepEqual(await result.json(), verify(example, modelReply));
  assert.deepEqual(
    attempts.map((group) => group.length),
    [2, 2],
  );
  assert.equal(new Set(attempts.flat()).size, 4);
  assert.equal(result.headers.get("X-Meeting-Model"), attempts[1][0]);
});

test("fixed free model gets a longer timeout without retry or demo fallback", async (t) => {
  process.env.OPENROUTER_MODEL = entry.id;
  process.env.OPENROUTER_FALLBACK = "false";
  t.after(() => {
    delete process.env.OPENROUTER_FALLBACK;
  });
  const post = t.mock.method(
    OpenAI.prototype,
    "post",
    async (_path: string, { timeout }: { timeout: number }) => {
      assert.ok(timeout > 90000 && timeout <= 95000);
      throw new OpenAI.APIConnectionTimeoutError();
    },
  );
  await assert.rejects(
    viaRouter(example, new AbortController().signal, "test"),
    OpenAI.APIConnectionTimeoutError,
  );
  assert.equal(post.mock.callCount(), 1);
});

test("provider 429 switches once to unused free models and respects rate limits", async (t) => {
  process.env.OPENROUTER_MODEL = "auto";
  const requestGroups: string[][] = [];
  let message = "provider busy";
  let metadata: Record<string, string> = { provider_name: "test" };
  let headers: Record<string, string> = {};
  let recover = true;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (String(url).endsWith("/models"))
      return Response.json({
        data: [...catalog, { ...entry, id: "spare/model:free" }],
      });
    const body = JSON.parse(String(init.body));
    requestGroups.push(body.models ?? [body.model]);
    assert.deepEqual(body.provider.max_price, { prompt: 0, completion: 0 });
    if (recover && requestGroups.length === 2)
      return Response.json({
        model: body.model ?? body.models?.[0],
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(modelReply) },
          },
        ],
      });
    return Response.json(
      { error: { message, metadata, code: 429 } },
      { status: 429, headers },
    );
  });
  const run = () => viaRouter(example, new AbortController().signal, "test");
  assert.deepEqual(await (await run()).json(), verify(example, modelReply));
  assert.deepEqual(
    requestGroups.map((g) => g.length),
    [2, 2],
  );
  assert.equal(new Set(requestGroups.flat()).size, 4);
  recover = false;
  async function limited(count: number) {
    requestGroups.length = 0;
    await assert.rejects(run(), { status: 429 });
    assert.equal(requestGroups.length, count);
  }
  await limited(2);
  headers = { "Retry-After": "120" };
  await limited(1);
  headers = { "x-should-retry": "false" };
  await limited(1);
  headers = { "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 120) };
  await limited(1);
  headers = {};
  message = "free-models-per-day";
  await limited(1);
  message = "requests per minute";
  await limited(1);
  message = "unknown";
  metadata = {};
  await limited(1);
});

test("site launch: recover first-person commitments and highlight exact speaker labels", () => {
  const text = [
    "Мария: По дизайну практически всё готово. Осталось доработать мобильную версию главной страницы. Я закончу её до пятницы.",
    "Дмитрий: Отлично. Тогда я займусь интеграцией платёжной системы. Думаю, справлюсь до 10 января.",
    "Алексей: Отлично. Ещё нужно согласовать рекламный бюджет с финансовым отделом. Этим займусь я.",
    "Дмитрий: Нам также необходимо настроить резервное копирование базы данных.",
    "Алексей: Согласен, это обязательно нужно сделать. Ответственного определим завтра.",
  ].join("\r\n\r\n");
  const data = verify(text, {
    summary: "Запуск сайта",
    tasks: [
      {
        title: "Мобильная версия",
        owner: null,
        deadline: "до пятницы",
        sources: [2, 3],
      },
      {
        title: "Платёжная система",
        owner: "Дмитрий",
        deadline: "до 10 января",
        sources: [5, 6],
      },
      {
        title: "Бюджет",
        owner: "Этим займусь я",
        deadline: null,
        sources: [8, 9],
      },
      {
        title: "Резервное копирование",
        owner: null,
        deadline: null,
        sources: [10, 11, 12],
      },
    ],
  });
  assert.deepEqual(
    data.tasks.map((t) => t.owner),
    ["Мария", "Дмитрий", "Алексей", null],
  );
  assert.deepEqual(
    data.tasks.map((t) => t.deadline),
    ["до пятницы", "до 10 января", null, null],
  );
  for (const task of data.tasks) {
    let end = 0;
    for (const part of task.evidence) {
      assert.ok(part.start >= end);
      end = part.start + part.text.length;
      assert.equal(text.slice(part.start, end), part.text);
    }
    if (task.owner) assert.ok(task.quote.includes(task.owner + ":"));
  }
});

test("do not infer an owner from suggestions, questions, unsigned lines or conflicting speakers", () => {
  for (const [text, sources] of [
    ["Анна: Я ещё могу подготовить презентацию.", [1]],
    ["Мария: Я проверю форму?", [1]],
    ["Иван: Проверим форму.\nЭтим займусь я.", [2]],
    ["Анна: Я проверю форму.\nБорис: Я проверю форму.", [1, 2]],
    ["Я займусь интеграцией.", [1]],
  ] as const) {
    const result = verify(text, {
      summary: "План",
      tasks: [{ title: "Задача", owner: "я", deadline: null, sources }],
    });
    assert.equal(result.tasks[0].owner, null);
  }
});
test("Gateway uses GPT-5 with strict schema and never falls back to another provider", async (t) => {
  process.env.USE_VERCEL_GATEWAY = "true";
  process.env.VERCEL_OIDC_TOKEN = "test-oidc";
  process.env.OPENROUTER_API_KEY = "test-router";
  t.after(() => {
    delete process.env.VERCEL_OIDC_TOKEN;
  });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(
      String(url),
      "https://ai-gateway.vercel.sh/v1/chat/completions",
    );
    assert.equal(
      new Headers(init.headers).get("authorization"),
      "Bearer test-oidc",
    );
    const payload = JSON.parse(String(init.body));
    assert.equal(payload.model, "openai/gpt-5");
    assert.equal(payload.response_format.json_schema.strict, true);
    if (calls === 3)
      return Response.json(
        {
          error: { message: "private", type: "customer_verification_required" },
        },
        { status: 403 },
      );
    if (calls === 2)
      return Response.json({ error: { message: "private" } }, { status: 402 });
    return Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: { content: JSON.stringify(modelReply) },
        },
      ],
    });
  });
  const run = () => {
    const r = request(example);
    r.headers.set("x-real-ip", "192.0.2.10");
    return POST(r);
  };
  assert.deepEqual(await (await run()).json(), verify(example, modelReply));
  const failed = await run();
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /private|test-oidc/);
  const blocked = await run();
  assert.equal(blocked.status, 503);
  assert.match((await blocked.json()).error, /подтвердить аккаунт Vercel/);
  assert.equal(calls, 3);
});

import { gatewayToken } from "../src/gateway";

test("only Vercel deployments trust platform OIDC headers", (t) => {
  const previous = process.env.VERCEL;
  process.env.USE_VERCEL_GATEWAY = "true";
  t.after(() => {
    delete process.env.USE_VERCEL_GATEWAY;
  });
  t.after(() => {
    if (previous === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous;
  });
  const headers = new Headers({ "x-vercel-oidc-token": "deployment-oidc" });
  delete process.env.VERCEL;
  assert.equal(gatewayToken(headers), undefined);
  process.env.VERCEL = "1";
  assert.equal(gatewayToken(headers), "deployment-oidc");
});
