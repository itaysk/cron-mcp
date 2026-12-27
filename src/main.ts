#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createCronEvents } from './events.js';
import { createHttp } from './http.js';
import { createServer } from './server.js';

const USAGE = `Usage: cron-mcp [--http [--host 127.0.0.1] [--port 3000]]

Serves MCP over stdio, or over HTTP with --http.
Set CRON_MCP_TOKEN to require a bearer token over HTTP and turn webhooks on.`;

const { values } = readArgs();

if (values.help) {
  console.log(USAGE);
} else if (values.http) {
  const token = process.env.CRON_MCP_TOKEN || undefined;
  if (token === undefined && !['127.0.0.1', '::1', 'localhost'].includes(values.host)) {
    console.error('Set CRON_MCP_TOKEN to listen on anything but localhost.');
    process.exit(1);
  }
  createHttp({ token }).listen(Number(values.port), values.host, () => {
    console.error(`cron-mcp: http://${values.host}:${values.port}/mcp (webhooks ${token ? 'on' : 'off'})`);
  });
} else {
  const events = createCronEvents();
  serveStdio(() => createServer(events));
}

function readArgs() {
  try {
    return parseArgs({
      options: {
        help: { type: 'boolean', short: 'h', default: false },
        http: { type: 'boolean', default: false },
        host: { type: 'string', default: '127.0.0.1' },
        port: { type: 'string', default: '3000' },
      },
    });
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : error}\n\n${USAGE}`);
    process.exit(1);
  }
}
