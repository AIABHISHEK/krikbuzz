import type { LeaderboardResponse, LeaderboardRow } from "../../api/types";

function Row({ row }: { row: LeaderboardRow }) {
  return (
    <li className={row.you ? "kb-board__row kb-board__row--me" : "kb-board__row"} aria-current={row.you ? "true" : undefined}>
      <span className="kb-board__rank">{row.rank}</span>
      <span>
        {row.name}
        {row.you && <span className="kb-board__you">You</span>}
      </span>
      <span className="kb-board__points" aria-label={`${row.points} points`}>
        {row.points}
      </span>
    </li>
  );
}

/** Fans ranked by points for this game (design system: Leaderboard). */
export function Leaderboard({ data }: { data: LeaderboardResponse }) {
  if (data.leaderboard.length === 0) {
    return (
      <div className="kb-empty">
        <h2 className="kb-heading">No points yet</h2>
        <p className="kb-empty__text">Predict the next over to get on the board.</p>
      </div>
    );
  }
  const pinMe = data.me && !data.leaderboard.some((r) => r.you);
  return (
    <section aria-labelledby="board-heading">
      <h2 className="kb-heading board__heading" id="board-heading">
        Game {data.gameNo} leaderboard
      </h2>
      <ol className="board__list" aria-labelledby="board-heading">
        {data.leaderboard.map((row) => (
          <Row key={`${row.rank}-${row.name}`} row={row} />
        ))}
      </ol>
      {pinMe && (
        <ol className="board__list board__list--me" aria-label="Your place">
          <Row row={data.me!} />
        </ol>
      )}
    </section>
  );
}
