import type { ReactNode } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { Button } from "@/components/ui";

const BARS = ["h-8 bg-info/45", "h-12 bg-info/45", "h-10 bg-info/45", "h-[72px] bg-info", "h-[60px] bg-info"];
const LINES = ["w-1/2 bg-crimson", "w-full bg-line-strong", "w-11/12 bg-line-strong", "w-full bg-line-strong", "w-2/3 bg-line-strong"];
const STEPS = ["border-ok", "border-info", "border-warn"];

const EXAMPLES: { title: string; from: string; draft: string; art: ReactNode }[] = [
  {
    title: "Sales dashboard",
    from: "From a spreadsheet in your folder",
    draft: "Make a sales dashboard as a swatch from the spreadsheet in this folder. Show the total, the change from last month, a chart by month and the best sellers. Ask me which file to use if there is more than one.",
    art: (
      <div className="flex items-end gap-2">
        {BARS.map((c, i) => (
          <span key={i} className={`w-9 rounded-[3px] ${c}`} />
        ))}
      </div>
    ),
  },
  {
    title: "Weekly report",
    from: "From this week’s changes",
    draft: "Make a weekly report as a swatch from the last 7 days of changes in this project. Say what changed and why it matters in plain words, then what is still open.",
    art: (
      <div className="grid w-44 gap-2.5">
        {LINES.map((c, i) => (
          <span key={i} className={`h-2 rounded-full ${c}`} />
        ))}
      </div>
    ),
  },
  {
    title: "How it works diagram",
    from: "From your code or notes",
    draft: "Make a diagram as a swatch that shows how this project works: the main parts, what each one does and how they talk to each other. Keep it to one screen.",
    art: (
      <div className="flex items-center gap-2.5">
        {STEPS.map((c, i) => (
          <span key={c} className="flex items-center gap-2.5">
            {i > 0 && <CaretRight size={12} className="text-dim" />}
            <span className={`h-9 w-12 rounded-md border-2 ${c}`} />
          </span>
        ))}
      </div>
    ),
  },
];

export function SwatchExamples({ onMake }: { onMake(draft: string): void }) {
  return (
    <section aria-label="Examples to start from" className="grid gap-3">
      <h2 className="text-ui font-semibold">Examples to start from</h2>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4">
        {EXAMPLES.map((e) => (
          <article key={e.title} className="overflow-hidden rounded-[12px] border border-line bg-panel">
            <div className="grid h-36 place-items-center bg-elev" aria-hidden="true">
              {e.art}
            </div>
            <div className="grid justify-items-start gap-0.5 p-4">
              <h3 className="text-ui font-semibold">{e.title}</h3>
              <p className="text-caption text-dim">{e.from}</p>
              <Button size="sm" className="mt-2" aria-label={`Make one like this: ${e.title}`} onClick={() => onMake(e.draft)}>
                Make one like this
              </Button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
