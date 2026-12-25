import { BUCKETS, type Bucket, type Scorecard } from "@scoring";
import { useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation } from "react-router";
import type { BallMessage, Prediction } from "../../api/types";
import { runs } from "../../live/describe";
import { bucketLabel, openOver, outcomeOf, overInProgress, overKey, type OverRef } from "../../live/predictions";
import type { usePredictions } from "../../live/usePredictions";

const RULES = "Right bucket 10 points, next to it 3. Closes when the over starts.";
const pointsText = (n: number) => (n === 0 ? "No points" : `+${n} points`);

function overName(o: OverRef, gameNo: number, currentInnings: number | undefined): string {
  if (o.gameNo !== gameNo) return `Next game, over ${o.over + 1}`;
  if (currentInnings !== undefined && o.innings !== currentInnings) return `2nd innings, over ${o.over + 1}`;
  return `Over ${o.over + 1}`;
}

/** The fan's last word on an over already decided: locked now, or its result. */
function Status({ prediction, gameNo, balls, scorecard }: { prediction: Prediction; gameNo: number; balls: readonly BallMessage[]; scorecard: Scorecard }) {
  const outcome = outcomeOf(prediction, gameNo, balls, scorecard);
  const name = `Over ${prediction.over + 1}`;
  const picked = bucketLabel(prediction.bucket);
  if (outcome.state === "locked") {
    return (
      <p className="kb-predict__note">
        {name}: you picked {picked}. Locked. The over is being bowled.
      </p>
    );
  }
  if (outcome.state === "scored") {
    return (
      <p className="kb-predict__result">
        {name} went for {runs(outcome.runs)}. You picked {picked}.{" "}
        <span className="kb-predict__points">{pointsText(outcome.points)}</span>
      </p>
    );
  }
  return null;
}

/** Predict the runs in the next over (design system: PredictionPicker). */
export function PredictCard({
  gameNo,
  balls,
  scorecard,
  signedIn,
  predictions,
}: {
  gameNo: number;
  balls: readonly BallMessage[];
  scorecard: Scorecard;
  signedIn: boolean;
  predictions: ReturnType<typeof usePredictions>;
}) {
  const location = useLocation();
  const [choice, setChoice] = useState<{ key: string; bucket: Bucket } | null>(null);
  const bucketRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const open = openOver(gameNo, balls, scorecard);
  const { mine } = predictions;

  // The most recent decided over the fan predicted: the one in progress, else the last scored.
  const inProgress = overInProgress(gameNo, balls, scorecard);
  const decided = [...mine.values()]
    .filter((p) => p.gameNo === gameNo)
    .filter((p) => {
      const s = outcomeOf(p, gameNo, balls, scorecard).state;
      return s === "locked" || s === "scored";
    })
    .sort((a, b) => b.innings - a.innings || b.over - a.over);
  const status = (inProgress && mine.get(overKey(inProgress))) || decided[0];

  if (!open) {
    return status ? (
      <section className="kb-predict" aria-label="Predictions">
        <Status prediction={status} gameNo={gameNo} balls={balls} scorecard={scorecard} />
      </section>
    ) : null;
  }

  const key = overKey(open);
  const picked = mine.get(key);
  const selected = picked?.bucket ?? (choice?.key === key ? choice.bucket : null);
  const headingId = "predict-heading";
  const name = overName(open, gameNo, scorecard.innings.at(-1)?.innings);
  const busy = predictions.submitting === key;
  const error = predictions.error?.key === key ? predictions.error.message : null;

  // Radio group keys: arrows move the choice, as the ARIA pattern expects.
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step || picked) return;
    event.preventDefault();
    const focused = bucketRefs.current.findIndex((el) => el === document.activeElement);
    const from = focused >= 0 ? focused : selected ? BUCKETS.indexOf(selected) : step > 0 ? -1 : 0;
    const next = (from + step + BUCKETS.length) % BUCKETS.length;
    setChoice({ key, bucket: BUCKETS[next]! });
    bucketRefs.current[next]?.focus();
  }

  return (
    <section className="kb-predict" aria-labelledby={headingId}>
      <div aria-live="polite">
        {status && <Status prediction={status} gameNo={gameNo} balls={balls} scorecard={scorecard} />}
      </div>
      <h2 className="kb-heading" id={headingId}>
        {picked ? `${name}: you picked ${bucketLabel(picked.bucket)}` : `${name}: how many runs?`}
      </h2>
      <div className="kb-predict__buckets" role="radiogroup" aria-labelledby={headingId} aria-disabled={picked ? true : undefined} onKeyDown={onKeyDown}>
        {BUCKETS.map((bucket, i) => (
          <button
            key={bucket}
            ref={(el) => {
              bucketRefs.current[i] = el;
            }}
            className="kb-bucket"
            role="radio"
            type="button"
            aria-checked={selected === bucket}
            tabIndex={selected ? (selected === bucket ? 0 : -1) : i === 0 ? 0 : -1}
            disabled={Boolean(picked) || busy}
            onClick={() => setChoice({ key, bucket })}
          >
            {bucketLabel(bucket)}
          </button>
        ))}
      </div>
      {!signedIn ? (
        <Link className="kb-button kb-button--primary kb-button--block" to="/login" state={{ from: location.pathname }}>
          Log in to predict
        </Link>
      ) : picked ? null : (
        <button
          className="kb-button kb-button--primary kb-button--block"
          type="button"
          disabled={!selected || busy}
          onClick={() => selected && void predictions.predict(open, selected)}
        >
          {busy ? "Locking in…" : selected ? `Lock in ${bucketLabel(selected)}` : "Pick a bucket"}
        </button>
      )}
      {error && (
        <p className="kb-field__error" role="alert">
          {error}
        </p>
      )}
      <p className="kb-predict__note">{picked ? "Locked in. Scored when the over ends." : RULES}</p>
    </section>
  );
}
