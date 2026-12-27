#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createCronEvents } from './events.js';
import { createHttp } from './http.js';
import { createServer } from './server.js';

const { values } = parseArgs({
  options: {
    http: { type: 'boolean', default: false },
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', default: '3000' },
  },
});

if (values.http) {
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
