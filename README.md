# cron-mcp

An MCP server that wakes an agent on a cron schedule, or once at a time you choose. It is an experiment with [MCP events](https://github.com/modelcontextprotocol/ext-events/blob/main/specification/beta/events/events.mdx), the beta extension that lets a client subscribe to things that happen on a server.

It offers two events, a tool and a skill:

- `cron.fired` fires on a cron schedule.
- `cron.once` fires once, at a specific time.
- `preview_schedule` lists the next times a cron expression fires.
- `scheduling` teaches the agent when and how to use the rest.

## Try it in Claude Code

You need Node.js 22 or later, and Claude Code 2.1.345 or later. MCP events are in beta there, with [requirements](https://code.claude.com/docs/en/mcp#subscribe-to-events-from-an-mcp-server) for your account, session and permission mode.

```bash
git clone https://github.com/itaysk/cron-mcp
cd cron-mcp
npm install
claude mcp add cron -- node "$PWD/dist/main.js"
CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1 claude
```

Then ask: `Subscribe to cron.fired every minute, and tell me a one-line joke each time it fires.`

## Recurring: `cron.fired`

Subscribing to `cron.fired` creates a schedule, and ending the subscription removes it.

| Argument | Meaning |
| --- | --- |
| `cron` | Five fields, such as `0 9 * * MON-FRI`, or a nickname such as `@daily` |
| `timezone` | IANA zone the expression is read in. Default `UTC` |
| `note` | Optional text, returned in every event |
| `catchUp` | After a gap, deliver only the `latest` missed run with a count of the others (default), or `all` of them |

Each event carries `scheduledAt`, `localTime`, `cron`, `timezone`, `note`, `missedRuns` and `nextAt`. After a gap, the server looks back over at most 1,000 runs.

## One time: `cron.once`

For example: `Subscribe to cron.once at 15:30 today, and then summarize what changed on this branch.`

| Argument | Meaning |
| --- | --- |
| `at` | ISO 8601 date and time: local, such as `2026-12-28T09:00`, or with a UTC offset. Precise to the second |
| `timezone` | IANA zone. Required when `at` has no offset |
| `note` | Optional text, returned in the event |

The event carries `scheduledAt`, `localTime` and `note`. Subscribing to a time that has passed is refused. If the time comes while the client is away, the event is delivered when the client resumes from its cursor.

## The skill

The server delivers [`scheduling`](skills/scheduling/SKILL.md) itself, through the [Skills extension](https://modelcontextprotocol.io/extensions/skills/overview), so there is nothing else to install. In Claude Code it appears as `/cron:scheduling` if you added the server as `cron`. MCP skills [need version 2.1.331 or later](https://code.claude.com/docs/en/mcp#use-skills-from-mcp-servers), and are off by default on Team and Enterprise plans until January 21, 2027. Clients without the extension can read the skill as the resource `skill://scheduling/SKILL.md`, which the server's instructions point to.

## Over HTTP

```bash
node dist/main.js --http --port 3000                         # localhost only; poll and push
CRON_MCP_TOKEN=... node dist/main.js --http --host 0.0.0.0   # bearer token; adds webhooks
```

The endpoint is `/mcp`. Put TLS in front of it before you expose it. Webhook subscriptions are held in memory for up to an hour, so after a restart they resume when the client next refreshes them.

## How it works

The server stores no schedules, and for poll and push it holds nothing that matters after a restart. A cron schedule is a pure function of time, so the subscription's arguments are the schedule, and its cursor is a clock reading. When a client asks what happened since its cursor, the server works out which runs fall between then and now. The answer is the same after a restart.

The code is in [`src/schedule.ts`](src/schedule.ts) (cron arithmetic) and [`src/events.ts`](src/events.ts) (the events).

## What this shows about events in the harness

Most event sources tell the agent something it could not know, such as that a build failed. A clock tells it nothing new. Take the information out of an event, and what is left is the part the harness does.

**An event is a reason to run.** Tools let the model act during a turn. An event starts a turn. The server can say that a moment has come, but the harness decides whether to wake the model, in which conversation, with what permissions and on whose budget. Claude Code, for example, stops responding after 20 responses to events without a message from you.

**Who owns the clock depends on the delivery mode.**

- With poll, the harness needs a timer of its own to poll with. The server replies with the wait until the next run, so it is a calculator that tells the harness when to set its alarm.
- With push, the server keeps the time, but only while the harness holds a stream open.
- With webhook, the server can reach a harness that has nothing running, as long as something is listening at the callback URL. This is the only mode in which an outside scheduler does what the harness could not do alone.

**The schedule belongs to the client.** The protocol has no method to list subscriptions on the server. If the harness forgets a subscription, the schedule is gone. In Claude Code, a subscription ends with the session, so this server does not give you a job that outlives it.

**An event is data, and a scheduled prompt is an instruction.** A built-in scheduler, such as `/loop` in Claude Code, stores a prompt and runs it as a prompt. The `note` here may hold the same words, but it comes back through a server, and the spec says to treat event payloads as untrusted. So the instruction has to stay in the conversation where the user gave it, and the event only says "now". If that conversation is lost, the tick arrives without its meaning.

**Missed events need a policy.** A laptop that slept for eight hours has missed 480 one-minute runs. Replaying them would wake the model 480 times for nothing. The protocol offers cursors and `maxAgeMs`, but only the source knows that old ticks are worthless while old build failures may not be. That is why `catchUp` is an argument of this event.

**A subscription has no natural end.** `cron.once` has nothing more to say after it fires, but the protocol gives a server no way to report that a subscription is complete. It can only end one with an error. So the subscription stays open and silent until the client ends it, and the event's description asks the agent to do that.

For a schedule alone, the harness's own scheduler is the better tool. Events are worth having when the source knows something the harness doesn't. A natural next step is a condition on the schedule, such as "every five minutes, but only wake me if this page changed", so that the server does the checking and the model runs only when there is something to do.

## Development

```bash
npm test
npm run typecheck
```

The tests run the official MCP client against the server over poll, push and webhook.
