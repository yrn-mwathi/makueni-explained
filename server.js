import { config } from './src/config.js';
import { connect, disconnect, clearSamples, one } from './src/db.js';
import { createApp } from './src/app.js';

await connect();
await clearSamples();
const n = await one(`SELECT (SELECT count(*)::int FROM posts) AS posts, (SELECT count(*)::int FROM questions) AS questions, (SELECT count(*)::int FROM subscribers) AS subscribers, (SELECT count(*)::int FROM users) AS accounts`);
console.log(`In the database: ${n.posts} posts, ${n.questions} questions, ${n.subscribers} subscribers, ${n.accounts} accounts`);
const server = createApp().listen(config.port, '0.0.0.0', () => console.log(`${config.name} is running at ${config.siteUrl}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(async () => { await disconnect(); process.exit(0); }));
