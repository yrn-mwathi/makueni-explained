import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { one, getSettings } from './db.js';
import { html } from './html.js';
import { site, layout } from './public.js';
import { admin } from './admin.js';
import { sameOrigin } from './auth.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'"], fontSrc: ["'self'"], scriptSrc: ["'self'"], imgSrc: ["'self'", 'https:', 'blob:'], frameAncestors: ["'none'"], upgradeInsecureRequests: config.production ? [] : null } },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
  }));
  if (!config.launched) app.use((req, res, next) => { res.set('X-Robots-Tag', 'noindex'); next(); });
  app.get('/healthz', async (req, res) => { await one('SELECT 1'); res.send('ok'); });
  app.use(express.static('public', { maxAge: config.production ? '1h' : 0 }));
  app.use(sameOrigin);
  app.use(express.urlencoded({ extended: false, limit: '300kb' }));
  app.use('/admin', admin);
  app.use(site);
  app.use(async (req, res) => {
    res.status(404).send(layout({ title: 'Page not found', settings: await getSettings(), body: html`<div class="prose page"><h1>We couldn’t find that page</h1><p>It may have moved or been taken down. <a href="/">See all posts</a></p></div>` }));
  });
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const code = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (code === 500) console.error(err);
    res.status(code).send(code === 413 ? 'That is too large.' : code === 500 ? 'Something went wrong on our side. Please try again.' : 'Bad request.');
  });
  return app;
}
