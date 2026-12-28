import { config } from './src/config.js';
import { connect, disconnect } from './src/db.js';
import { seed } from './src/seed.js';
import { createApp } from './src/app.js';

await connect();
if (config.seedSamples) await seed();
const server = createApp().listen(config.port, '0.0.0.0', () => console.log(`${config.name} is running at ${config.siteUrl}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(async () => { await disconnect(); process.exit(0); }));
