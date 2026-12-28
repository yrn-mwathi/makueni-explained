#!/usr/bin/env python3
"""Emails new questions and subscribers from the blog. Runs on cPanel every few minutes.

  notify.py --db NAME --user NAME --sender ADDRESS            send anything new
  notify.py ... --setup                                       ask for the database password once and keep it
  notify.py ... --test                                        send one test email

The address it writes to is "Send new questions and sign-ups to" in the blog's Settings.
Works with Python 3.6 and needs only psql and sendmail.
"""
import argparse, fcntl, getpass, json, os, re, subprocess, sys
from email.message import EmailMessage

HOME = os.path.expanduser('~/.makueni-explained')
PASSFILE = os.path.join(HOME, 'pgpass')
SENDMAIL = os.environ.get('SENDMAIL', '/usr/sbin/sendmail')
ADDRESS = re.compile(r'^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$')
BATCH = 50


def query(args, sql):
    env = dict(os.environ, PGPASSFILE=PASSFILE, PGCONNECT_TIMEOUT='15', PGCLIENTENCODING='UTF8')
    run = subprocess.run(['psql', '-X', '-A', '-t', '-q', '-w', '-v', 'ON_ERROR_STOP=1', '-h', args.host, '-p', args.port,
                          '-U', args.user, '-d', args.db, '-c', sql], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if run.returncode:
        raise RuntimeError('database: ' + run.stderr.decode('utf-8', 'replace').strip())
    return run.stdout.decode('utf-8').strip()


def recipient(args):
    to = query(args, "SELECT value FROM settings WHERE key = 'notify_email'")
    return to if ADDRESS.match(to) else ''


def send(args, to, subject, body):
    msg = EmailMessage()
    msg['From'] = 'Makueni Explained <%s>' % args.sender
    msg['To'] = to
    msg['Subject'] = subject
    msg.set_content(body)
    run = subprocess.run([SENDMAIL, '-i', '-f', args.sender, '--', to], input=msg.as_bytes(), stderr=subprocess.PIPE)
    if run.returncode:
        raise RuntimeError('sendmail: ' + run.stderr.decode('utf-8', 'replace').strip())


def fetch(args, table, columns):
    return json.loads(query(args, "SELECT coalesce(json_agg(r), '[]') FROM (SELECT %s, to_char(created_at AT TIME ZONE 'Africa/Nairobi', "
                                  "'DD Mon YYYY, HH24:MI') AS at FROM %s WHERE notified_at IS NULL ORDER BY id LIMIT %d) r" % (columns, table, BATCH)))


def mark(args, table, found):
    if found:
        query(args, 'UPDATE %s SET notified_at = now() WHERE id IN (%s)' % (table, ','.join(str(int(r['id'])) for r in found)))


def count(n, word):
    return '%d new %s%s' % (n, word, '' if n == 1 else 's')


def notify(args):
    to = recipient(args)
    if not to:
        return 'No address is set in Settings, so nothing was sent.'
    questions = fetch(args, 'questions', 'id, body, ward, topic')
    people = fetch(args, 'subscribers', 'id, email')
    if not questions and not people:
        return ''
    parts = []
    if questions:
        parts.append('NEW QUESTIONS\n\n' + '\n\n'.join('%s\n(%s)' % (q['body'], ', '.join(x for x in (q['topic'], q['ward'], q['at']) if x)) for q in questions))
    if people:
        parts.append('NEW SUBSCRIBERS\n\n' + '\n'.join('%s (%s)' % (p['email'], p['at']) for p in people))
    parts.append('See everything: %s/admin' % args.site)
    subject = ' and '.join(x for x in (questions and count(len(questions), 'question'), people and count(len(people), 'subscriber')) if x)
    send(args, to, subject + ' - Makueni Explained', '\n\n\n'.join(parts) + '\n')
    # Marked only after the mail server has accepted the email, so a failure is tried again next time.
    mark(args, 'questions', questions)
    mark(args, 'subscribers', people)
    return 'Sent: ' + subject


def setup(args):
    password = getpass.getpass('Password for %s (nothing shows while you paste): ' % args.user).strip()
    safe = password.replace('\\', '\\\\').replace(':', '\\:')
    old = os.umask(0o077)
    with open(PASSFILE + '.new', 'w') as f:
        f.write('%s:%s:%s:%s:%s\n' % (args.host, args.port, args.db, args.user, safe))
    os.umask(old)
    os.replace(PASSFILE + '.new', PASSFILE)
    query(args, 'SELECT 1')
    return 'Connected. The password is saved in %s, readable only by this account.' % PASSFILE


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--db', required=True)
    p.add_argument('--user', required=True)
    p.add_argument('--sender', required=True)
    p.add_argument('--site', default='https://makueni-explained.onrender.com')
    p.add_argument('--host', default='127.0.0.1')
    p.add_argument('--port', default='5432')
    p.add_argument('--setup', action='store_true')
    p.add_argument('--test', action='store_true')
    args = p.parse_args()
    os.makedirs(HOME, mode=0o700, exist_ok=True)
    if args.setup:
        print(setup(args))
        return
    with open(os.path.join(HOME, 'lock'), 'w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return  # the last run is still going
        if args.test:
            to = recipient(args)
            if not to:
                sys.exit('No address is set in Settings.')
            send(args, to, 'Test - Makueni Explained', 'This is a test from the Makueni Explained blog.\n\nNew questions and subscribers will arrive at this address.\nIf this landed in spam, please mark it "Not spam".\n')
            print('Test email handed to the mail server for ' + to)
            return
        done = notify(args)
        if done:
            print(done)


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, OSError) as e:
        sys.exit('Not sent. ' + str(e))
