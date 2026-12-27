import { Cron } from 'croner';

/** How many missed runs are looked back over before older ones are dropped. */
export const MAX_BACKLOG = 1000;

export interface Schedule {
  /** The first run strictly after `after`, or null if there is none. */
  next(after: number): number | null;
  /**
   * The runs in the interval (after, until], oldest first. Keeps the newest
   * MAX_BACKLOG; `truncated` says that older ones were left out.
   */
  between(after: number, until: number): { runs: number[]; truncated: boolean };
}

/** Throws with a readable message when the expression or the time zone is invalid, or when it never fires. */
export function parseSchedule(cron: string, timezone: string): Schedule {
  // Croner does not check the zone until it first computes a run.
  new Intl.DateTimeFormat('en', { timeZone: timezone });
  const job = new Cron(cron, { mode: '5-part', timezone, paused: true });
  if (job.nextRun() === null) throw new Error(`"${cron}" never fires`);

  const next = (after: number) => job.nextRun(new Date(after))?.getTime() ?? null;

  // previousRuns() excludes its reference time, and runs fall on whole minutes,
  // so one second later includes a run at exactly `until`.
  const newest = (until: number) =>
    job
      .previousRuns(MAX_BACKLOG, new Date(until + 1000))
      .map((run) => run.getTime())
      .reverse();

  return {
    next,
    between(after, until) {
      const runs: number[] = [];
      for (let run = next(after); run !== null && run <= until; run = next(run)) {
        if (runs.length === MAX_BACKLOG) return { runs: newest(until), truncated: true };
        runs.push(run);
      }
      return { runs, truncated: false };
    },
  };
}

/**
 * Reads a date and time such as "2026-12-28T09:00". Without a UTC offset it is
 * local to `timezone`, which is then required: a guess would be hours off.
 */
export function parseMoment(at: string, timezone?: string): number {
  if (timezone !== undefined) new Intl.DateTimeFormat('en', { timeZone: timezone });
  if (timezone === undefined && !/(Z|[+-]\d{2}:?\d{2})$/i.test(at)) {
    throw new Error(`"${at}" needs a timezone or a UTC offset`);
  }
  const moment = new Cron(at, { timezone: timezone ?? 'UTC', paused: true, allowPast: true }).getOnce();
  if (moment === null) throw new Error(`"${at}" is not an ISO 8601 date and time`);
  return moment.getTime();
}

/** For example "Monday, 28 December 2026 at 09:00 GMT+2". */
export function formatLocal(time: number, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(time);
}
