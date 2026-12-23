import {rmSync} from 'node:fs';
import {once} from 'node:events';
import {connect, createServer, type Server, type Socket} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {z} from 'zod';
import {logger} from '../logger.js';
import {messageOf} from './runControlAction.js';

/**
 * Next to the process rather than in the database directory: during a deploy the old and the new bot
 * share that directory, and the old one would take the socket of the new one with it when it stops.
 */
export const getSocketPath = () =>
  process.env.TYPEDTRADER_CONTROL_SOCKET?.trim() || path.join(tmpdir(), 'typedtrader.sock');

const ReplySchema = z.discriminatedUnion('ok', [
  z.object({ok: z.literal(true), result: z.unknown()}),
  z.object({error: z.string(), ok: z.literal(false)}),
]);

/**
 * Everything the other side sends until it is done. Not `text()` of `node:stream/consumers`, which
 * closes the whole socket once it has read it, before an answer can go back.
 */
async function readAll(socket: Socket): Promise<string> {
  let received = '';
  socket.setEncoding('utf8').on('data', (chunk: string) => {
    received += chunk;
  });
  await once(socket, 'end');
  return received;
}

/**
 * Answers one JSON action per connection on a Unix socket. It asks for no password and opens no
 * network port: only the user running the bot can open the file, and that user can read its keys anyway.
 */
export function listenForControl(run: (json: unknown) => Promise<unknown>, socketPath = getSocketPath()): Server {
  const server = createServer({allowHalfOpen: true}, async socket => {
    socket.on('error', error => logger.warn({err: error}, 'Control connection failed'));
    let reply: z.input<typeof ReplySchema>;
    try {
      const json: unknown = JSON.parse(await readAll(socket));
      logger.info({action: json}, 'Running control action');
      reply = {ok: true, result: await run(json)};
    } catch (error) {
      reply = {error: messageOf(error), ok: false};
    }
    socket.end(JSON.stringify(reply));
  });
  server.on('error', error => logger.error({err: error, socketPath}, 'Control socket is not available'));

  // A bot that was killed leaves its socket behind, and nothing can listen on it again.
  rmSync(socketPath, {force: true});
  // The mask closes the moment between creating the file and restricting it.
  const mask = process.umask(0o177);
  try {
    server.listen(socketPath);
  } finally {
    process.umask(mask);
  }
  return server;
}

/** Sends one action to the running bot and answers with its result. Throws what the bot refused it with. */
export async function sendControlAction(json: string, socketPath = getSocketPath()): Promise<unknown> {
  const socket = connect({allowHalfOpen: true, path: socketPath});
  socket.end(json);
  const reply = ReplySchema.parse(JSON.parse(await readAll(socket)));
  if (!reply.ok) {
    throw new Error(reply.error);
  }
  return reply.result;
}
