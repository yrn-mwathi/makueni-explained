# Makueni Explained

A blog about water, farming, markets and health in Makueni County, with an admin side for writing, reviewing and publishing posts. Published by Team Makueni, part of the Philip Kaloki Campaign.

Node.js, Express and PostgreSQL. Pages are built on the server, so there is no build step.

## Put it on Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/yrn-mwathi/makueni-explained)

`render.yaml` creates the website and its database, both on free plans.

1. Open the button above and approve the two services.
2. When the site is live, visit `/admin` straight away and register. The first person to register becomes the admin.
3. Everyone who registers after that waits until an approver lets them in under **Settings**.

Free databases on Render expire after 30 days, so move to a paid database (or another PostgreSQL server) before the real launch.

## Run it on your computer

```
npm install
npm run dev
```

Open http://localhost:3000. Without `DATABASE_URL` it uses a small built-in database in `data/`. Run the tests with `npm test`.

## Settings

| Variable | What it does |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Used until the cPanel variables below are all set. |
| `DATABASE_SSL` | `true` if the database needs an encrypted connection from outside its network. |
| `SSH_KEY_SEED` | A long random secret. The key for reaching a cPanel database is made from it. |
| `SSH_HOST`, `SSH_PORT`, `SSH_USER`, `SSH_FINGERPRINT` | The cPanel server, and its SHA256 host key fingerprint. |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | The PostgreSQL database on cPanel. |
| `NOTIFY_EMAIL` | Who first gets the emails about new questions and sign-ups. Change it later under **Settings**. |
| `LAUNCHED` | `true` removes the test notice and lets search engines in. |
| `SITE_URL` | The blog's own address, once it has a domain. |

## Keeping the database on cPanel

Shared hosting only accepts database connections from inside the server, so the blog opens an SSH tunnel to it.

1. On start, the blog logs a line beginning `Database access key:`. Add the rest of that line to `~/.ssh/authorized_keys` on cPanel. It only allows reaching the database port, not files or a shell.
2. Set the `SSH_*` and `DB_*` variables above. Once all are set, the blog uses that database instead of `DATABASE_URL`.

The name, topics and publisher line are in `src/config.js`. The WhatsApp number, contact email, second-person review and team are under **Settings** in the admin.

## Emails about new questions and sign-ups

`cpanel/notify.py` runs on cPanel as a scheduled job. It reads what is new straight from the database and sends it with cPanel's own mail server. Run it once with `--setup` to give it the database password, and with `--test` to send a test email.

## How publishing works

- **Writers** write posts and send them for review. **Approvers** also approve, publish and manage settings.
- A post can't be published without a source.
- With "A second person must approve every post" on, nobody can approve their own last change.
- Editing a live post doesn't change what readers see until the new version is published.

## Before launch

- Publish the first posts.
- Set up email sending if subscribers should get new posts. The blog only collects addresses.
- Set `SITE_URL` and `LAUNCHED=true`.
