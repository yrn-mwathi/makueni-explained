# Makueni Explained

A blog about water, farming, markets and health in Makueni County, with an admin side for writing, reviewing and publishing posts. Published by the Philip Kaloki Campaign.

Node.js, Express and PostgreSQL. Pages are built on the server, so there is no build step.

## Put it on Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/yrn-mwathi/makueni-explained)

`render.yaml` creates the website and its database, both on free plans.

1. Open the button above and approve the two services.
2. When the site is live, open the web service on Render, go to **Environment** and copy `SETUP_CODE`.
3. Visit `/admin` on the new site, paste the code and create your account. This works once.

Free databases on Render expire after 30 days, so move to a paid database (or another PostgreSQL server) before the real launch.

## Run it on your computer

```
npm install
SETUP_CODE=anything SEED_SAMPLES=true npm run dev
```

Open http://localhost:3000. Without `DATABASE_URL` it uses a small built-in database in `data/`. Run the tests with `npm test`.

## Settings

| Variable | What it does |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Required in production. |
| `DATABASE_SSL` | `true` if the database needs an encrypted connection from outside its network. |
| `SETUP_CODE` | Needed once, to create the first account. |
| `SEED_SAMPLES` | `true` adds sample posts to an empty database. |
| `LAUNCHED` | `true` removes the test notice and lets search engines in. |
| `SITE_URL` | The blog's own address, once it has a domain. |

The name, topics and publisher line are in `src/config.js`. The WhatsApp number, contact email, second-person review and team are under **Settings** in the admin.

## How publishing works

- **Writers** write posts and send them for review. **Approvers** also approve, publish and manage settings.
- A post can't be published without a source.
- With "A second person must approve every post" on, nobody can approve their own last change.
- Editing a live post doesn't change what readers see until the new version is published.

## Before launch

- Have the campaign approve or replace the sample posts.
- Set up email sending if subscribers should get new posts. The blog only collects addresses.
- Set `SITE_URL` and `LAUNCHED=true`.
