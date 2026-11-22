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
import { corsOrigin, nodeEnv } from './config/env.js';

const app = express();

app.use(helmet());
app.use(cors({ origin: corsOrigin, credentials: true }));
app.use(morgan('dev'));
// gzip responses over 1 kB: the People dots payload is mostly repeated text (spec §17 budget).
app.use(compression({ threshold: 1024 }));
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

app.use((req, res) => res.status(404).json({ success: false, message: 'Route not found' }));
app.use(errorHandler);

export default app;
