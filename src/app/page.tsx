import { headers } from "next/headers";
import { gatewayToken } from "../gateway";
import { routerModel } from "../router";
import Workspace from "./workspace";
export const dynamic = "force-dynamic";
export default async function Page() {
  const label = gatewayToken(await headers())
    ? "Vercel AI Gateway · GPT-5"
    : process.env.OPENROUTER_API_KEY?.trim()
      ? routerModel() === "auto"
        ? "OpenRouter · Авто (бесплатно)"
        : "OpenRouter · " + routerModel()
      : process.env.OPENAI_API_KEY
        ? "OpenAI"
        : "";
  return <Workspace label={label} />;
}
