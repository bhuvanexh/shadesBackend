import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import redis from './config/redis.js';
import routes from './routes/index.js';
import errorHandler from './middlewares/errorHandler.js';
import { corsOrigin, nodeEnv, trustProxy } from './config/env.js';
import { mountPreviews } from './modules/previews/previews.js';

const app = express();
// The real visitor IP behind Caddy (and later Cloudflare), so per-IP limits are per visitor.
app.set('trust proxy', trustProxy);

// Card images are shown cross-origin by the web app, so CORP must allow it. CSP is off: the API
// serves JSON and PNGs, and the built SPA (when served from here) loads Mapbox workers and tiles.
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    // Google's sign-in popup must be able to talk back to this page; Helmet's default
    // (same-origin) leaves it stuck on a white screen.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  }),
);
app.use(cors({ origin: corsOrigin, credentials: true }));
app.use(morgan(nodeEnv === 'production' ? 'combined' : 'dev'));
// gzip responses over 1 kB: the People dots payload is mostly repeated text (spec §17 budget).
app.use(compression({ threshold: 1024 }));
// AI drafts (Phase 31) carry pasted screenshots (shrunk in the browser; admin only).
app.use('/api/v1/admin/drafts', express.json({ limit: '16mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// Global rate limit
app.use(
  rateLimit({
    // Redis is optional for local development. The in-memory store is sufficient
    // for a single local API process; production keeps the shared Redis store.
    ...(nodeEnv === 'production'
      ? { store: new RedisStore({ sendCommand: (...args) => redis.call(...args) }) }
      : {}),
    windowMs: 60 * 1000,
    max: 300,
  }),
);

app.get('/api/v1/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use('/api/v1', routes);
// Link previews for /u, /i, /e (and, in production, the built frontend). Spec §11.4.
mountPreviews(app);

app.use((req, res) => res.status(404).json({ success: false, message: 'Route not found' }));
app.use(errorHandler);

export default app;
