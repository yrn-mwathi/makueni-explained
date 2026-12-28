const env = process.env;
export const config = {
  name: 'Makueni Explained',
  tagline: 'Water, farming, markets and health in Makueni County, in plain words.',
  // Readers must be able to see who is behind the blog. The footer names the publisher and links to /about, which says who they are.
  publisher: 'Team Makueni',
  publisherIs: 'part of the Philip Kaloki Campaign',
  // Changes with every release, so browsers never pair new pages with old styles.
  version: (env.RENDER_GIT_COMMIT || String(Date.now())).slice(0, 13),
  topics: ['Water', 'Farming', 'Markets', 'Health', 'Nduani', 'Polls', 'Track record', 'Biography', 'News'],
  production: env.NODE_ENV === 'production',
  port: Number(env.PORT) || 3000,
  siteUrl: (env.SITE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ''),
  // Until LAUNCHED=true the site shows a test notice and asks search engines to stay away.
  launched: env.LAUNCHED === 'true'
};
