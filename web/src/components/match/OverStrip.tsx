import { useLayoutEffect, useRef } from "react";
import { BALLS_PER_OVER, totalRuns, type Scorecard } from "@scoring";
import type { BallMessage } from "../../api/types";
import { chipKind, chipLabel, chipName, runs } from "../../live/describe";

/** The current over as ball chips (design system: OverStrip). */
export function OverStrip({ balls, scorecard }: { balls: readonly BallMessage[]; scorecard: Scorecard }) {
  const last = balls.at(-1);
  // An over with extras can be wider than a phone: keep the newest ball in view.
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [last?.seq]);
  if (!last) return null;
  const over = balls.filter((b) => b.innings === last.innings && b.over_no === last.over_no);
  const legal = over.filter((b) => b.is_legal).length;
  const inningsDone = scorecard.innings.at(-1)?.complete ?? false;
  const toCome = inningsDone ? 0 : Math.max(BALLS_PER_OVER - legal, 0);
  const label = `Over ${last.over_no + 1}`;

  return (
    <div className="kb-over">
      <span className="kb-over__label">{label}</span>
      <ol className="kb-over__balls" ref={list} aria-label={`${label} so far`}>
        {over.map((ball, i) => (
          <li
            key={ball.seq}
            className={`kb-ball kb-ball--${chipKind(ball)}${i === over.length - 1 ? " kb-ball--new" : ""}`}
            aria-label={chipName(ball)}
          >
            {chipLabel(ball)}
          </li>
        ))}
        {Array.from({ length: toCome }, (_, i) => (
          <li key={`to-come-${i}`} className="kb-ball kb-ball--pending" aria-label="Ball to come" />
        ))}
      </ol>
      <span className="kb-over__total">{runs(over.reduce((sum, b) => sum + totalRuns(b), 0))}</span>
    </div>
  );
}
