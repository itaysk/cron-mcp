import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createServer as createHttpServer, type Server } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { EventsClientExtension, type EventSubscription } from '@modelcontextprotocol/client/ext/events';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttp } from '../src/http.js';

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

async function listen(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function connect(origin: string, events: EventsClientExtension, token?: string) {
  const client = new Client(
    { name: 'test', version: '1' },
    { versionNegotiation: { mode: 'auto' }, extensions: [events] },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      requestInit: token ? { headers: { Authorization: `Bearer ${token}` } } : {},
    }),
  );
  cleanup.push(() => client.close());
  return client;
}

async function first(subscription: EventSubscription) {
  for await (const event of subscription) return event;
  throw new Error('The subscription ended without an event');
}

// A cursor from the past makes a run due at once, so no test waits for the clock.
const anHourAgo = () => new Date(Date.now() - 3_600_000).toISOString();
const everyMinute = { name: 'cron.fired', arguments: { cron: '* * * * *', note: 'check the build' } };

describe('over HTTP', () => {
  it.each(['poll', 'push'] as const)('delivers a run by %s, folding missed ones together', async (delivery) => {
    const events = new EventsClientExtension();
    await connect(await listen(createHttp()), events);
    const event = await first(await events.subscribe({ ...everyMinute, delivery, cursor: anHourAgo() }));
    expect(event.data).toMatchObject({ note: 'check the build', timezone: 'UTC' });
    expect(event.data.missedRuns).toBeGreaterThanOrEqual(58);
    expect(event.eventId).toBe(event.data.scheduledAt);
  });

  it('delivers every missed run with catchUp "all"', async () => {
    const events = new EventsClientExtension();
    await connect(await listen(createHttp()), events);
    const subscription = await events.subscribe({
      name: 'cron.fired',
      arguments: { cron: '* * * * *', catchUp: 'all' },
      delivery: 'poll',
      cursor: new Date(Date.now() - 150 * 60_000).toISOString(),
    });
    const ids: string[] = [];
    for await (const event of subscription) if (ids.push(event.eventId) === 149) break;
    expect(new Set(ids).size).toBe(149);
    expect(ids).toEqual([...ids].sort());
  });

  it('refuses a bad schedule when subscribing', async () => {
    const events = new EventsClientExtension();
    await connect(await listen(createHttp()), events);
    await expect(events.subscribe({ name: 'cron.fired', arguments: { cron: '0 0 30 2 *' } })).rejects.toMatchObject({
      kind: 'invalidParams',
    });
  });

  it('delivers by webhook to an authenticated client', async () => {
    let handle: ((request: Request) => Promise<Response>) | undefined;
    const receiver = await listen(
      createHttpServer(toNodeHandler({ fetch: (request) => handle!(request) })),
    );
    const events = new EventsClientExtension({ webhook: { url: `${receiver}/hook` } });
    handle = events.createWebhookHandler();
    const origin = await listen(createHttp({ token: 'secret', events: { trustedOrigins: [receiver] } }));
    await connect(origin, events, 'secret');

    const subscription = await events.subscribe({ ...everyMinute, delivery: 'webhook', cursor: anHourAgo() });
    expect(subscription.deliveryMode).toBe('webhook');
    expect((await first(subscription)).data.note).toBe('check the build');
  });

  it('offers no webhooks without a token, and rejects a wrong one', async () => {
    const events = new EventsClientExtension();
    await connect(await listen(createHttp()), events);
    expect((await events.list()).events[0]?.delivery).not.toContain('webhook');

    const guarded = await listen(createHttp({ token: 'secret' }));
    const response = await fetch(`${guarded}/mcp`, { method: 'POST', headers: { Authorization: 'Bearer wrong' } });
    expect(response.status).toBe(401);
  });

  it('previews a schedule', async () => {
    const client = await connect(await listen(createHttp()), new EventsClientExtension());
    const result = await client.callTool({
      name: 'preview_schedule',
      arguments: { cron: '0 9 * * MON', timezone: 'Asia/Jerusalem', count: 2 },
    });
    expect((result.content as { text: string }[])[0]?.text).toMatch(/^.+\(Monday, .+09:00.+\)\n.+\(Monday, .+\)$/);
  });
});
