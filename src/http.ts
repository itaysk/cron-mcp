import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { EventsOptions } from '@modelcontextprotocol/server/ext/events';
import { nodeWebhookSender } from '@modelcontextprotocol/server/ext/events/node';
import { createCronEvents } from './events.js';
import { createServer } from './server.js';

export interface HttpOptions {
  /** Callers must present this bearer token. Webhook delivery needs it, because the spec allows webhooks only for authenticated callers. */
  token?: string;
  events?: Pick<EventsOptions, 'trustedOrigins'>;
}

/** Serves MCP at /mcp. Without a token it answers only requests addressed to localhost. */
export function createHttp({ token, events: extra }: HttpOptions = {}): Server {
  const events = createCronEvents({
    ...extra,
    ...(token === undefined
      ? {}
      : {
          webhookTtlMs: 60 * 60_000,
          webhookSender: nodeWebhookSender(),
          getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
        }),
  });
  const handler = createMcpHandler(() => createServer(events));
  const handle = toNodeHandler({
    fetch: (request, options) =>
      handler.fetch(request, {
        ...options,
        ...(token === undefined ? {} : { authInfo: { token, clientId: 'token-holder', scopes: [] } }),
      }),
  });
  const validHost = localhostHostValidation();
  const validOrigin = localhostOriginValidation();

  return createHttpServer((req, res) => {
    if (new URL(req.url ?? '/', 'http://localhost').pathname !== '/mcp') {
      res.writeHead(404).end();
    } else if (token === undefined) {
      if (validHost(req, res) && validOrigin(req, res)) void handle(req, res);
    } else if (hasToken(req, token)) {
      void handle(req, res);
    } else {
      res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
    }
  });
}

function hasToken(req: IncomingMessage, token: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(req.headers.authorization ?? ''), digest(`Bearer ${token}`));
}
