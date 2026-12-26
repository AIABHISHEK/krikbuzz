import { useEffect, useState } from "react";

/** Seconds left until `until`, ticking once a second; 0 when it has passed. */
export function useCountdown(until: number | null, now: () => number) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now()) / 1000));
}
