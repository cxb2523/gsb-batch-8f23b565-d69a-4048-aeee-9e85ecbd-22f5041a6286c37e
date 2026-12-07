import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineRoom, defineServer } from 'colyseus';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { MatchRoom } from './MatchRoom';
import { metrics } from './metrics';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '0.0.0.0';
const STATIC_DIR = process.env.STATIC_DIR
  ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../dist');

const server = defineServer({
  transport: new WebSocketTransport({
    maxPayload: 16 * 1024,
    perMessageDeflate: false,
    pingInterval: 3_000,
    pingMaxRetries: 3,
  }),
  rooms: {
    hookblast: defineRoom(MatchRoom)
      .filterBy(['kind'])
      .sortBy({ clients: -1 }),
  },
  express: (app) => {
    app.get('/api/health', (_req, res) => {
      res.json({ ok: true, service: 'hookblast-match-server', transport: 'colyseus', ...metrics.snapshot() });
    });
    app.get('/api/metrics', (_req, res) => {
      res.json(metrics.snapshot());
    });

    if (existsSync(STATIC_DIR)) app.use(express.static(STATIC_DIR));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const index = path.join(STATIC_DIR, 'index.html');
      if (!existsSync(index)) return res.status(503).json({ ok: false, error: 'Static assets not built (missing dist/)' });
      return res.sendFile(index);
    });
  },
  greet: false,
});

await server.listen(PORT, HOST);
console.log(`[hookblast-server] listening on http://${HOST}:${PORT}`);
console.log(`[hookblast-server] Colyseus room: hookblast`);
console.log(`[hookblast-server] static dir: ${STATIC_DIR}`);
