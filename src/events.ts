import { EventsError, EventsExtension, type EventsOptions } from '@modelcontextprotocol/server/ext/events';
import { z } from 'zod';
import { formatLocal, parseMoment, parseSchedule } from './schedule.js';

export const CRON_EVENT = 'cron.fired';
export const ONCE_EVENT = 'cron.once';

/** Poll clients check in at least this often, so that a machine that slept notices soon after it wakes. */
const MAX_POLL_WAIT_MS = 5 * 60_000;

export const scheduleFields = {
  cron: z
    .string()
    .describe('Five-field cron expression (minute hour day-of-month month day-of-week), such as "0 9 * * MON-FRI", or a nickname such as "@daily".'),
  timezone: z
    .string()
    .default('UTC')
    .describe('IANA time zone the expression is read in, such as "Asia/Jerusalem". Set it to the user\'s zone when they give a local time.'),
};

const note = z
  .string()
  .max(2000)
  .optional()
  .describe('Returned unchanged in every event. Use it to record what the schedule is for.');

/** Reports a bad expression or zone as an ordinary argument error, wherever the fields are used. */
export function checkSchedule(args: { cron: string; timezone: string }, ctx: z.RefinementCtx): void {
  reportIssue(ctx, () => parseSchedule(args.cron, args.timezone));
}

function reportIssue(ctx: z.RefinementCtx, parse: () => unknown): void {
  try {
    parse();
  } catch (error) {
    ctx.addIssue({ code: 'custom', message: error instanceof Error ? error.message : String(error) });
  }
}

const cronInput = z
  .object({
    ...scheduleFields,
    note,
    catchUp: z
      .enum(['latest', 'all'])
      .default('latest')
      .describe(
        'What to deliver after a gap in which several runs were missed: only the latest, with a count of the others, or every one.',
      ),
  })
  .superRefine(checkSchedule);

const cronPayload = z.object({
  scheduledAt: z.iso.datetime().describe('When this run was due, in UTC.'),
  localTime: z.string().describe('The same moment in the time zone of the schedule.'),
  cron: z.string(),
  timezone: z.string(),
  note: z.string().optional(),
  missedRuns: z.number().int().describe('Earlier runs that were missed and folded into this event.'),
  nextAt: z.iso.datetime().nullable().describe('When the schedule fires next, in UTC.'),
});

const onceInput = z
  .object({
    at: z
      .string()
      .describe('When to fire, in ISO 8601: a local time such as "2026-12-28T09:00" with `timezone`, or one with a UTC offset.'),
    timezone: z
      .string()
      .optional()
      .describe('IANA time zone, such as "Asia/Jerusalem". Required when `at` has no UTC offset.'),
    note,
  })
  .superRefine((args, ctx) => reportIssue(ctx, () => parseMoment(args.at, args.timezone)));

const oncePayload = z.object({
  scheduledAt: z.iso.datetime().describe('When the event was due, in UTC. It can be delivered later than this if the client was away.'),
  localTime: z.string().describe('The same moment in the time zone of the subscription, or in UTC without one.'),
  note: z.string().optional(),
});

/**
 * A schedule is a pure function of time, so the server keeps no list of
 * schedules and runs no timer per schedule. The subscription's arguments are
 * the schedule and its cursor is a clock reading. "What happened since the
 * cursor?" is computed, and has the same answer after a restart or on another
 * replica.
 */
export function createCronEvents(options: EventsOptions & { now?: () => number } = {}): EventsExtension {
  const { now = Date.now, ...eventsOptions } = options;
  const events = new EventsExtension({
    checkIntervalMs: 1000,
    // A nextPollMs is capped at half of this.
    pollSubscriptionTtlMs: 3 * MAX_POLL_WAIT_MS,
    ...eventsOptions,
  });

  events.registerEvent(CRON_EVENT, {
    description:
      'Fires on a cron schedule that the subscriber chooses. Subscribing creates the schedule and ending the subscription removes it.',
    inputSchema: cronInput,
    payloadSchema: cronPayload,
    check(ctx, args, cursor) {
      const current = now();
      const schedule = parseSchedule(args.cron, args.timezone);
      if (cursor === null) {
        return { events: [], cursor: toCursor(current), nextPollMs: pollWait(current, schedule.next(current)) };
      }

      const since = fromCursor(cursor);
      // The clock was set back: wait for it to catch up, and repeat nothing.
      if (since > current) return { events: [], cursor };

      const oldest = ctx.maxAgeMs === undefined ? since : Math.max(since, current - ctx.maxAgeMs);
      const { runs, truncated } = schedule.between(oldest, current);

      const page = args.catchUp === 'all' ? runs.slice(0, ctx.maxEvents) : runs.slice(-1);
      const hasMore = args.catchUp === 'all' && runs.length > page.length;

      return {
        events: page.map((run) => {
          const following = schedule.next(run);
          return {
            // The same run always has the same id, so replays deduplicate.
            eventId: toCursor(run),
            timestamp: toCursor(run),
            data: {
              scheduledAt: toCursor(run),
              localTime: formatLocal(run, args.timezone),
              cron: args.cron,
              timezone: args.timezone,
              ...(args.note === undefined ? {} : { note: args.note }),
              missedRuns: args.catchUp === 'all' ? 0 : runs.length - 1,
              nextAt: following === null ? null : toCursor(following),
            },
          };
        }),
        cursor: toCursor(hasMore ? page.at(-1)! : current),
        hasMore,
        truncated: truncated || oldest > since,
        nextPollMs: pollWait(current, schedule.next(current)),
      };
    },
  });

  events.registerEvent(ONCE_EVENT, {
    description:
      'Fires once, at a time in the future that the subscriber chooses. Nothing follows it, so end the subscription when it arrives.',
    inputSchema: onceInput,
    payloadSchema: oncePayload,
    check(ctx, args, cursor) {
      const current = now();
      const due = parseMoment(args.at, args.timezone);
      if (cursor === null) {
        // Only a new subscription has no cursor. It would wait forever.
        if (due <= current) {
          throw new EventsError('invalidParams', `${toCursor(due)} has already passed. It is now ${toCursor(current)}.`);
        }
        return { events: [], cursor: toCursor(current), nextPollMs: pollWait(current, due) };
      }

      const since = fromCursor(cursor);
      if (since > current) return { events: [], cursor };

      const oldest = ctx.maxAgeMs === undefined ? since : Math.max(since, current - ctx.maxAgeMs);
      const fires = due > oldest && due <= current;
      return {
        events: fires
          ? [
              {
                eventId: toCursor(due),
                timestamp: toCursor(due),
                data: {
                  scheduledAt: toCursor(due),
                  localTime: formatLocal(due, args.timezone ?? 'UTC'),
                  ...(args.note === undefined ? {} : { note: args.note }),
                },
              },
            ]
          : [],
        cursor: toCursor(current),
        truncated: oldest > since,
        nextPollMs: pollWait(current, due > current ? due : null),
      };
    },
  });

  return events;
}

/** The server knows when the next event is, so polling need not guess. */
function pollWait(current: number, next: number | null): number {
  return next === null ? MAX_POLL_WAIT_MS : Math.min(MAX_POLL_WAIT_MS, next - current);
}

const toCursor = (time: number) => new Date(time).toISOString();

function fromCursor(cursor: string): number {
  const time = Date.parse(cursor);
  if (Number.isNaN(time)) throw new EventsError('invalidParams', 'The cursor is not one that this server issued');
  return time;
}
