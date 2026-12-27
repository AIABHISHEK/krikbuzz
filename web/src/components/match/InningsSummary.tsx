import type { SummaryMessage } from "../../api/types";

/** An innings summary: a line and 3 highlights. Used in the ball feed and the scorecard. */
export function InningsSummary({ summary, title }: { summary: SummaryMessage; title: string }) {
  return (
    <section className="kb-summary" aria-label={title}>
      <h3 className="kb-summary__title">{title}</h3>
      <p className="kb-summary__line">{summary.summary}</p>
      <ul className="kb-summary__highlights">
        {summary.highlights.map((h) => (
          <li key={h}>{h}</li>
        ))}
      </ul>
    </section>
  );
}
