"use client";
import { useState, useRef } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  LoaderCircle,
  Quote,
  RotateCcw,
  X,
  BookOpen,
  Pencil,
  Plus,
  CalendarDays,
} from "lucide-react";
import {
  Brief,
  editedBrief,
  example,
  sample,
  limit,
  plainText,
} from "../brief";

function invalidResponse(status: number) {
  return `Сервер вернул неожиданный ответ (HTTP ${status}). Расшифровка осталась на странице. Повторите запрос.`;
}

const quiet =
  "Лена: Сколько человек уже попробовали новую версию?\n\nИлья: Вчера было сорок, сегодня уже шестьдесят.\n\nЛена: Отлично, спасибо за новости.";
export default function Workspace({ label }: { label: string }) {
  const live = Boolean(label);
  const [used, setUsed] = useState("");
  const source = useRef<HTMLElement>(null);
  const [text, setText] = useState("");
  const [result, setResult] = useState<Brief | null>(null);
  const [editing, setEditing] = useState(false);
  const [modified, setModified] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const [demo, setDemo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, select] = useState(-1);
  const [copy, setCopy] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLElement>(null);

  function change(value: string) {
    setEditing(false);
    setModified(false);
    setUsed("");
    setText(value);
    setError("");
    setResult(null);
    select(-1);
    setDemo(false);
    setCopy("");
  }
  function show(data: Brief, preview = false) {
    setResult(data);
    setDemo(preview);
    requestAnimationFrame(() => {
      if (window.innerWidth < 800)
        panel.current?.scrollIntoView({ block: "start" });
    });
  }
  async function submit() {
    if (busy) return;
    if (
      modified &&
      !confirm("Составить резюме заново? Ручные правки будут потеряны.")
    )
      return;
    if (!text.trim()) {
      setError("Вставьте текст встречи, чтобы получить резюме.");
      area.current?.focus();
      return;
    }
    if (!live) return;
    change(text);
    setBusy(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 120_000);
    let status: number | undefined;
    try {
      const response = await fetch("/api/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
      status = response.status;
      const data = await response.json();
      if (
        !response.ok &&
        typeof data?.error === "string" &&
        data.error.trim()
      ) {
        setError(data.error);
      } else if (
        response.ok &&
        typeof data?.summary === "string" &&
        Array.isArray(data.tasks)
      ) {
        setUsed(response.headers.get("X-Meeting-Model") || "");
        show(data);
      } else {
        setError(invalidResponse(status));
      }
    } catch (error) {
      if (controller.signal.aborted) {
        setError(
          "Сервер не завершил запрос за две минуты. Расшифровка осталась на странице. Повторите запрос позже.",
        );
      } else if (error instanceof SyntaxError && status !== undefined) {
        setError(invalidResponse(status));
      } else {
        setError(
          "Соединение с сервером MeetingBrief прервалось. Проверьте, запущен ли сервер, и нажмите «Повторить запрос». Обновлять страницу не нужно.",
        );
      }
    } finally {
      window.clearTimeout(timer);
      setBusy(false);
    }
  }
  async function copyAll() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(plainText(result));
      setCopy("Скопировано");
    } catch {
      setCopy("Выделите текст вручную");
    }
    setTimeout(() => setCopy(""), 2400);
  }
  function replaceAllowed() {
    if (editing || modified)
      return confirm("Заменить встречу и удалить ручные правки?");
    return !text.trim() || demo || confirm("Заменить текущую расшифровку?");
  }
  function openDemo(value: string) {
    if (demo && value === text) return;
    if (!replaceAllowed()) return;
    change(value);
    show(
      value === example
        ? sample
        : {
            summary:
              "За день число участников тестирования выросло с 40 до 60.",
            tasks: [],
          },
      true,
    );
    if (value === example) select(0);
  }
  function edit(value: string) {
    if (
      value &&
      (editing || modified) &&
      !confirm("Изменить расшифровку? Итоги и ручные правки будут удалены.")
    )
      return;
    change(value);
    requestAnimationFrame(() => area.current?.focus());
  }
  function finishEditing() {
    setEditing(false);
    requestAnimationFrame(() => editButton.current?.focus());
  }
  function download() {
    if (!result) return;
    const md =
      "# Резюме встречи\n\n" +
      result.summary +
      "\n\n## Задачи\n\n" +
      (result.tasks
        .map(
          (t) =>
            "- [ ] " +
            [t.title, t.owner, t.deadline].filter(Boolean).join(" — "),
        )
        .join("\n") || "Задачи не обсуждались.");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([md], { type: "text/markdown;charset=utf-8" }),
    );
    link.download = "meeting-brief.md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const quote = result?.tasks[selected]?.quote;
  const offset = text.length - text.trimStart().length;
  const evidence =
    result?.tasks[selected]?.evidence?.map((p) => ({
      ...p,
      start: p.start + offset,
    })) ?? (quote ? [{ start: text.indexOf(quote), text: quote }] : []);
  function highlighted() {
    const nodes = [];
    let cursor = 0;
    for (const part of evidence) {
      nodes.push(
        text.slice(cursor, part.start),
        <mark key={part.start}>{part.text}</mark>,
      );
      cursor = part.start + part.text.length;
    }
    return [...nodes, text.slice(cursor)];
  }
  function toggle(i: number) {
    select(i === selected ? -1 : i);
    requestAnimationFrame(() => {
      const box = source.current,
        mark = box?.querySelector("mark");
      if (box && mark) box.scrollTop = mark.offsetTop - box.clientHeight / 2;
    });
  }
  return (
    <main>
      <header>
        <strong>
          <svg width="37" height="36" viewBox="0 0 38 36" aria-hidden="true">
            <path
              fill="currentColor"
              d="M1 3h16v15L6 31H1l6-14H1zm20 0h16v15L26 31h-5l6-14h-6z"
            />
          </svg>
          MeetingBrief
        </strong>
        <button
          disabled={busy}
          onClick={() => {
            if (replaceAllowed()) edit("");
          }}
        >
          <Plus />
          Новая встреча
        </button>
      </header>
      <div className="hero">
        <h1>
          Итоги <i>встречи</i>
        </h1>
        <div className="examples">
          <span>
            <BookOpen />
            Примеры
          </span>
          <button
            disabled={busy}
            aria-pressed={demo && text === example}
            onClick={() => openDemo(example)}
          >
            Релиз продукта
          </button>
          <button
            disabled={busy}
            aria-pressed={demo && text === quiet}
            onClick={() => openDemo(quiet)}
          >
            Без задач
          </button>
        </div>
      </div>
      <div className="grid">
        <section className="paper">
          <div className="bar">
            <h2>Расшифровка</h2>
            {!live ? null : result ? (
              <button onClick={() => edit(text)}>
                <Pencil />
                Изменить
              </button>
            ) : (
              text && (
                <button disabled={busy} onClick={() => edit("")}>
                  <X />
                  Очистить
                </button>
              )
            )}
          </div>
          {result ? (
            <article ref={source} tabIndex={0}>
              {highlighted()}
            </article>
          ) : (
            <textarea
              aria-label="Расшифровка"
              ref={area}
              value={text}
              readOnly={busy || !live}
              onChange={(e) => change(e.target.value)}
              placeholder={
                !live
                  ? "Выберите пример выше. Для обработки своей расшифровки нужен ключ API на сервере."
                  : "Вставьте разговор целиком…\n\nОставьте имена говорящих, если они есть. Так проще понять, кто за что отвечает."
              }
            />
          )}
          <div className="meta">
            <span>
              {live
                ? used
                  ? "OpenRouter · " + used
                  : label
                : "Демо · без подключения к API"}
            </span>
            <span>{text.length.toLocaleString("ru")} / 20 000</span>
          </div>
          {text.length > limit && (
            <p role="alert">Сократите текст до 20 000 символов.</p>
          )}
          {error && <p role="alert">{error}</p>}
          {!live ? (
            <button
              className="primary"
              onClick={() => openDemo(text === example ? quiet : example)}
            >
              {text === example ? "Пример без задач" : "Посмотреть пример"}
              <ArrowRight />
            </button>
          ) : (
            <button
              className="primary"
              onClick={submit}
              disabled={busy || editing || text.length > limit}
            >
              {busy ? (
                <>
                  Разбираем встречу
                  <LoaderCircle className="spin" />
                </>
              ) : error && text.trim() ? (
                <>
                  Повторить запрос
                  <RotateCcw />
                </>
              ) : (
                <>
                  Составить резюме
                  <ArrowRight />
                </>
              )}
            </button>
          )}
        </section>
        <section className="note" ref={panel} aria-live="polite">
          <div className="bar">
            <h2>Резюме встречи</h2>
            {demo && (
              <small>{modified ? "Пример с правками" : "Готовый пример"}</small>
            )}
            {result && !editing && (
              <button
                ref={editButton}
                onClick={() => {
                  setCopy("");
                  setEditing(true);
                }}
              >
                <Pencil />
                Редактировать
              </button>
            )}
          </div>
          {result ? (
            <>
              {editing ? (
                <form
                  className="editor"
                  onKeyDown={(event) => {
                    if (
                      event.key === "Escape" &&
                      !event.nativeEvent.isComposing
                    )
                      finishEditing();
                  }}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    const next = editedBrief(result, new FormData(form));
                    const missing = next.tasks.findIndex((task) => !task.title);
                    if (!next.summary || missing >= 0) {
                      const field = form.elements.namedItem(
                        !next.summary ? "summary" : "title-" + missing,
                      ) as HTMLInputElement | HTMLTextAreaElement;
                      field.setCustomValidity(
                        "Введите текст. Одних пробелов недостаточно.",
                      );
                      field.reportValidity();
                      return;
                    }
                    setResult(next);
                    setModified(true);
                    finishEditing();
                  }}
                  onInput={(event) => {
                    const field = event.target;
                    if (
                      field instanceof HTMLInputElement ||
                      field instanceof HTMLTextAreaElement
                    )
                      field.setCustomValidity("");
                  }}
                >
                  <label>
                    Резюме
                    <textarea
                      autoFocus
                      required
                      rows={4}
                      name="summary"
                      defaultValue={result.summary}
                    />
                  </label>
                  {result.tasks.map((task, i) => (
                    <fieldset key={i}>
                      <legend>Задача {i + 1}</legend>
                      <label>
                        Формулировка
                        <textarea
                          required
                          rows={2}
                          name={"title-" + i}
                          defaultValue={task.title}
                        />
                      </label>
                      <div className="details">
                        <label>
                          Ответственный
                          <input
                            name={"owner-" + i}
                            defaultValue={task.owner ?? ""}
                            placeholder="Не указан"
                          />
                        </label>
                        <label>
                          Срок
                          <input
                            name={"deadline-" + i}
                            defaultValue={task.deadline ?? ""}
                            placeholder="Не указан"
                          />
                        </label>
                      </div>
                      <button
                        type="button"
                        aria-expanded={selected === i}
                        onClick={() => toggle(i)}
                      >
                        <Quote />
                        {selected === i ? "Скрыть цитату" : "Цитата"}
                      </button>
                      {selected === i && <blockquote>{task.quote}</blockquote>}
                    </fieldset>
                  ))}
                  <footer>
                    <button type="submit">
                      <Check />
                      Сохранить
                    </button>
                    <button type="button" onClick={finishEditing}>
                      Отмена
                    </button>
                  </footer>
                </form>
              ) : (
                <>
                  <p className="summary">{result.summary}</p>
                  <h2>
                    Задачи <b>{result.tasks.length}</b>
                  </h2>
                  {!result.tasks.length && (
                    <p>На встрече задачи не обсуждались.</p>
                  )}
                  {result.tasks.map((t, i) => (
                    <div className="task" key={i}>
                      <button
                        aria-expanded={selected === i}
                        onClick={() => toggle(i)}
                      >
                        <span className="num">
                          {String(i + 1).padStart(2, "0")}
                        </span>
                        <span>
                          {t.title}
                          <span className="person">
                            {t.owner && <span>{t.owner}</span>}
                            {t.deadline && (
                              <span>
                                <CalendarDays />
                                {t.deadline}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="cite">
                          <Quote />
                          {selected === i ? "Скрыть" : "Цитата"}
                        </span>
                      </button>
                      {selected === i && <blockquote>{t.quote}</blockquote>}
                    </div>
                  ))}
                  <footer>
                    <button onClick={copyAll}>
                      {copy === "Скопировано" ? <Check /> : <Copy />}
                      {copy || "Копировать"}
                    </button>
                    <button onClick={download}>
                      <Download />
                      Markdown
                    </button>
                  </footer>
                </>
              )}
            </>
          ) : (
            <div className="empty">
              <svg
                viewBox="0 0 300 145"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path
                  strokeDasharray="5 6"
                  d="M9 112C74 150 139 57 87 61S89 164 189 74"
                />
                <path
                  fill="#fffdf3"
                  d="M148 55L275 12 224 112 201 78 187 97 185 70Z"
                />
                <path d="M185 70L275 12 201 78 187 97 194 74 275 12" />
                <path d="M201 78L224 112 275 12" fill="#bdd2ff" />
                <path d="M135 40l-13-10m29 1-3-15m-20 41-17-1" />
              </svg>
              <h3>
                {busy ? "Сверяем договорённости…" : "Кто что взял на себя?"}
              </h3>
              <p>
                {busy
                  ? "Сверяем задачи с расшифровкой. Это может занять до двух минут."
                  : "Здесь появятся решения и задачи. Нажмите на задачу, чтобы увидеть исходную реплику."}
              </p>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
