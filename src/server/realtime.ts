import type { Response } from 'express';

interface SseClient {
  id: string;
  userId: number;
  res: Response;
}

const clients = new Map<number, Set<SseClient>>();

export function registerSseClient(userId: number, clientId: string, res: Response) {
  const entry: SseClient = { id: clientId, userId, res };
  if (!clients.has(userId)) {
    clients.set(userId, new Set());
  }
  clients.get(userId)!.add(entry);

  return () => {
    const userSet = clients.get(userId);
    if (userSet) {
      userSet.delete(entry);
      if (userSet.size === 0) {
        clients.delete(userId);
      }
    }
  };
}

export function emitUserEvent(userId: number, event: string, payload: Record<string, unknown> = {}) {
  const userSet = clients.get(userId);
  if (!userSet || userSet.size === 0) return;

  const data = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
  for (const client of userSet) {
    try {
      client.res.write(`event: ${event}\ndata: ${data}\n\n`);
    } catch {
      userSet.delete(client);
    }
  }
}

export function broadcastSystemEvent(event: string, payload: Record<string, unknown> = {}) {
  const data = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
  for (const userSet of clients.values()) {
    for (const client of userSet) {
      try {
        client.res.write(`event: ${event}\ndata: ${data}\n\n`);
      } catch {
        // Ignore broken streams
      }
    }
  }
}
