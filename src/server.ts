import { McpServer } from '@modelcontextprotocol/server';
import type { EventsExtension } from '@modelcontextprotocol/server/ext/events';
import { z } from 'zod';
import { checkSchedule, CRON_EVENT, ONCE_EVENT, scheduleFields } from './events.js';
import { formatLocal, parseSchedule } from './schedule.js';
import { SKILL_URI, skills } from './skills.js';

export function createServer(events: EventsExtension): McpServer {
  const server = new McpServer(
    { name: 'cron-mcp', version: '0.1.0' },
    {
      extensions: [events, skills],
      instructions: `Subscribe to the ${CRON_EVENT} event to be woken on a cron schedule, or to ${ONCE_EVENT} to be woken once at a specific time. Before you schedule anything, load the skill at ${SKILL_URI}, which explains when and how to use this server.`,
    },
  );

  server.registerTool(
    'preview_schedule',
    {
      title: 'Preview a cron schedule',
      description: `Lists the next times a cron expression fires, without subscribing. Use it to check an expression before subscribing to ${CRON_EVENT}.`,
      inputSchema: z
        .object({ ...scheduleFields, count: z.number().int().min(1).max(20).default(5) })
        .superRefine(checkSchedule),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ cron, timezone, count }) => {
      const schedule = parseSchedule(cron, timezone);
      const lines: string[] = [];
      let run = schedule.next(Date.now());
      while (run !== null && lines.length < count) {
        lines.push(`${new Date(run).toISOString()} (${formatLocal(run, timezone)})`);
        run = schedule.next(run);
      }
      return { content: [{ type: 'text', text: lines.join('\n') }] };
    },
  );

  return server;
}
