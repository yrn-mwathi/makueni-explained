const env = process.env;
export const config = {
  name: 'Makueni Explained',
  tagline: 'Water, farming, markets and health in Makueni County, in plain words.',
  // Readers must be able to see who is behind the blog. Shown in the footer and on /about.
  publisher: 'the Philip Kaloki Campaign',
  topics: ['Water', 'Farming', 'Markets', 'Health', 'Nduani'],
  production: env.NODE_ENV === 'production',
  port: Number(env.PORT) || 3000,
  siteUrl: (env.SITE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ''),
  // Until LAUNCHED=true the site shows a test notice and asks search engines to stay away.
  launched: env.LAUNCHED === 'true',
  setupCode: env.SETUP_CODE || '',
  seedSamples: env.SEED_SAMPLES === 'true'
};
