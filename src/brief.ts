export const limit = 20000;
export type Task = {
  title: string;
  owner: string | null;
  deadline: string | null;
  quote: string;
  evidence?: { start: number; text: string }[];
};
export type Brief = { summary: string; tasks: Task[] };

export function editedBrief(original: Brief, fields: FormData): Brief {
  const read = (name: string) => String(fields.get(name) ?? "").trim();
  return {
    summary: read("summary"),
    tasks: original.tasks.map((task, i) => ({
      ...task,
      title: read("title-" + i),
      owner: read("owner-" + i) || null,
      deadline: read("deadline-" + i) || null,
    })),
  };
}

export const example = [
  "Лена: Первую версию выпускаем в пятницу. Всем подходит?",
  "Илья: Да, давайте так. Аня подготовит макет, Борис проверит форму.",
  "Лена: Я до среды отправлю список клиентов.",
  "Илья: Может, ещё добавим оплату по QR?",
  "Лена: Пока отложим. Вернёмся к этому после запуска.",
].join("\n\n");

export const sample: Brief = {
  summary:
    "Первую версию выпустят в пятницу. К вопросу об оплате по QR вернутся после запуска.",
  tasks: [
    {
      title: "Подготовить макет",
      owner: "Аня",
      deadline: null,
      quote: "Аня подготовит макет",
    },
    {
      title: "Проверить форму",
      owner: "Борис",
      deadline: null,
      quote: "Борис проверит форму.",
    },
    {
      title: "Отправить список клиентов",
      owner: "Лена",
      deadline: "до среды",
      quote: "Лена: Я до среды отправлю список клиентов.",
    },
  ],
};

export function plainText(brief: Brief) {
  const tasks = brief.tasks.map((t) =>
    [t.owner, t.title, t.deadline].filter(Boolean).join(" — "),
  );
  return (
    brief.summary +
    "\n\n" +
    (tasks.length
      ? "Задачи\n• " + tasks.join("\n• ")
      : "Задачи не обсуждались.")
  );
}
