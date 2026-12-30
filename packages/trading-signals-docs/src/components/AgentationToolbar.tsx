'use client';

import {lazy, Suspense} from 'react';
import {z} from 'zod';

/** Where the `agentation` server from `.mcp.json` listens. */
const SERVER_URL = 'http://localhost:4747';

/** Imported in development only, which keeps the library out of the deployed site. */
const Agentation =
  process.env.NODE_ENV === 'development'
    ? lazy(async () => ({default: (await import('agentation')).Agentation}))
    : null;

/**
 * Wakes a Claude Code session started with `npm run claude`, which then reads the notes from the
 * server. Throwing makes the Send button show that nobody got them.
 */
async function sendToAgent(output: string) {
  const pending = await fetch(`${SERVER_URL}/pending`);
  const [note] = z
    .object({annotations: z.array(z.object({sessionId: z.string()}))})
    .parse(await pending.json()).annotations;
  if (!note) {
    throw new Error('All notes are already handled.');
  }
  // The server only accepts the signal for a session, but the agent reads the open notes of all pages.
  const response = await fetch(`${SERVER_URL}/sessions/${note.sessionId}/action`, {
    body: JSON.stringify({output}),
    headers: {'Content-Type': 'application/json'},
    method: 'POST',
  });
  const {delivered} = z.object({delivered: z.object({sseListeners: z.number()})}).parse(await response.json());
  if (delivered.sseListeners === 0) {
    throw new Error('No agent is listening. Start Claude Code with `npm run claude`.');
  }
}

/** Lets you annotate elements of the site in the browser for a coding agent, which reads the notes through `agentation-mcp`. */
export function AgentationToolbar() {
  return (
    Agentation && (
      <Suspense>
        <Agentation endpoint={SERVER_URL} onSubmit={sendToAgent} />
      </Suspense>
    )
  );
}
