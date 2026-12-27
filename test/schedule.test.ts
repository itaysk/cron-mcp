import { describe, expect, it } from 'vitest';
import { MAX_BACKLOG, parseMoment, parseSchedule } from '../src/schedule.js';

const at = (iso: string) => Date.parse(iso);
const iso = (runs: number[]) => runs.map((run) => new Date(run).toISOString());

describe('parseSchedule', () => {
  it.each([
    ['not cron', 'UTC'],
    ['* * * * * *', 'UTC'],
    ['0 9 * * *', 'Mars/Olympus'],
    ['0 0 30 2 *', 'UTC'],
  ])('rejects %s in %s', (cron, timezone) => {
    expect(() => parseSchedule(cron, timezone)).toThrow();
  });

  it('excludes the start of the interval and includes its end', () => {
    const { runs } = parseSchedule('0 * * * *', 'UTC').between(at('2026-01-01T01:00:00Z'), at('2026-01-01T03:00:00Z'));
    expect(iso(runs)).toEqual(['2026-01-01T02:00:00.000Z', '2026-01-01T03:00:00.000Z']);
  });

  it('keeps local time across a daylight saving change', () => {
    const { runs } = parseSchedule('0 9 * * *', 'America/New_York').between(
      at('2026-03-07T00:00:00Z'),
      at('2026-03-09T00:00:00Z'),
    );
    expect(iso(runs)).toEqual(['2026-03-07T14:00:00.000Z', '2026-03-08T13:00:00.000Z']);
  });

  it('keeps the newest runs of a long backlog', () => {
    const until = at('2026-02-01T00:00:00Z');
    const { runs, truncated } = parseSchedule('* * * * *', 'UTC').between(at('2026-01-01T00:00:00Z'), until);
    expect(truncated).toBe(true);
    expect(runs).toHaveLength(MAX_BACKLOG);
    expect(runs.at(-1)).toBe(until);
    expect(runs[0]).toBe(until - (MAX_BACKLOG - 1) * 60_000);
  });
});

describe('parseMoment', () => {
  it.each([
    ['2027-07-01T09:00', 'Asia/Jerusalem', '2027-07-01T06:00:00.000Z'],
    ['2027-07-01T09:00:00+02:00', undefined, '2027-07-01T07:00:00.000Z'],
    ['2027-07-01T09:00:00Z', 'Asia/Jerusalem', '2027-07-01T09:00:00.000Z'],
  ])('reads %s in %s', (when, timezone, expected) => {
    expect(new Date(parseMoment(when, timezone)).toISOString()).toBe(expected);
  });

  it.each([
    ['2027-07-01T09:00', undefined],
    ['2027-02-30T09:00', 'UTC'],
    ['2027-07-01T09:00', 'Mars/Olympus'],
    ['0 9 * * *', 'UTC'],
    ['tomorrow', 'UTC'],
  ])('rejects %s in %s', (when, timezone) => {
    expect(() => parseMoment(when, timezone)).toThrow();
  });
});
