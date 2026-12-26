import "@fontsource/pt-serif/400.css";
import "@fontsource/pt-serif/400-italic.css";
import "@fontsource-variable/manrope";
import "./style.css";
export const metadata = {
  title: "MeetingBrief — Итоги встречи",
  description: "Резюме и задачи с цитатами из разговора",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
