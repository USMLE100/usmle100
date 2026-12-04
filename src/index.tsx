import { sha256Hex } from './lib/auth';
import { videoLinkSeconds } from './lib/content';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv, Env } from './lib/types';
import { launchCheck } from './routes/launchcheck';
import { syncImports } from './lib/zoom';
import { syncDurations } from './lib/catalog';
import { pruneLoginAttempts } from './lib/ratelimit';
import { pruneResetTokens } from './lib/reset';
import { zoom } from './routes/zoom';
import { loadUser, pruneSessions, readOnlyGuard, sameOrigin } from './lib/auth';
import { loadShell } from './lib/shell';
import { ensureMigrated } from './lib/migrate';
import { checkDatabase, ensureStagingOwner, isProduction, LIVE_BUNNY_LIBRARY_ID, markDatabase, maskEmail, safeEnv } from './lib/environment';
import { publicRoutes } from './routes/public';
import { portal } from './routes/portal';
import { admin } from './routes/admin';
import { learn } from './routes/learn';
import { content } from './routes/content';
import { library } from './routes/library';
import { community } from './routes/community';
import { account } from './routes/account';
import { play } from './routes/play';
import { passkeyRoutes } from './routes/passkeys';
import { casesAdmin, casesStudent } from './routes/cases';
import { escalateCases } from './lib/cases';
import { webinars, webinarAdmin } from './routes/webinars';
import { security } from './routes/security';
import { freeAdmin } from './routes/freeAdmin';
import { studentsAdmin } from './routes/students';
import { accountGate } from './lib/gate';
import { pruneAudit } from './lib/audit';
import { emailStaffAlerts, retryNotices, syncMarketing } from './lib/messaging';
import { PublicLayout } from './views/layout';
import { knownPathCheck } from './lib/knownPath';

const app = new Hono<AppEnv>();

// Production with SITE_URL set: pages viewed on any other address (www., the workers.dev address) move to the main
// one, because passkeys and sign-in cookies only work on the address they were made on. Webhooks and other
// non-GET requests are left alone so Stripe and Zoom keep working whatever address they were given.
// Production: never serve the site over plain http (a first visit typed without "https" was answered unencrypted).
app.use('*', async (c, next) => {
  const u = new URL(c.req.url);
  if (isProduction(c.env) && u.protocol === 'http:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
    if (c.req.method === 'GET' || c.req.method === 'HEAD') return c.redirect('https://' + u.host + u.pathname + u.search, 301);
    return c.text('Please use https.', 400);
  }
  await next();
});

app.use('*', async (c, next) => {
  if (isProduction(c.env) && c.env.SITE_URL && (c.req.method === 'GET' || c.req.method === 'HEAD')) {
    const want = new URL(c.env.SITE_URL);
    const url = new URL(c.req.url);
    if (url.host !== want.host && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      return c.redirect(want.origin + url.pathname + url.search, 301);
    }
  }
  await next();
});

app.use(
  '*',
  secureHeaders({
    referrerPolicy: 'strict-origin-when-cross-origin',
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ['https://fonts.gstatic.com'],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://challenges.cloudflare.com', 'https://assets.mediadelivery.net'],
      frameSrc: ['https://iframe.mediadelivery.net', 'https://challenges.cloudflare.com'],
      connectSrc: ["'self'", 'https://challenges.cloudflare.com'],
      workerSrc: ["'self'", 'blob:'],
      imgSrc: ["'self'", 'data:', 'https:'],
      formAction: ["'self'", 'https://checkout.stripe.com'],
    },
  }),
);
app.use('*', async (c, next) => {
  // A preview must never touch the production database (lib/environment): checked before any migration runs.
  const refuse = await checkDatabase(c.env);
  if (refuse) return c.text(refuse, 503);
  await ensureMigrated(c.env.DB);
  await markDatabase(c.env);
  await ensureStagingOwner(c.env);
  await next();
  if (!isProduction(c.env)) c.header('X-Robots-Tag', 'noindex, nofollow');
});
// Staging only: what this Preview is connected to, so it can be checked from a phone. Never shows a key.
app.get('/__staging', async (c) => {
  if (isProduction(c.env)) return c.notFound();
  const e = c.env;
  const owner = await e.DB.prepare('SELECT email FROM users WHERE is_owner = 1').first<{ email: string }>();
  const status = {
    staging_owner: owner ? maskEmail(owner.email) : 'none yet (the first account to sign up becomes the staging owner)',
    environment: e.ENVIRONMENT ?? null,
    database: 'development (checked before this page loaded)',
    stripe: e.STRIPE_SECRET_KEY ? (e.STRIPE_SECRET_KEY.startsWith('rk_test_') ? 'test mode (restricted key)' : 'test mode') : 'not set',
    stripe_webhook: e.STRIPE_WEBHOOK_SECRET ? 'set' : 'not set',
    bunny: !e.BUNNY_LIBRARY_ID
      ? 'off'
      : e.BUNNY_LIBRARY_ID === LIVE_BUNNY_LIBRARY_ID
        ? `live library ${e.BUNNY_LIBRARY_ID}, playback only (changes blocked)` + (e.BUNNY_TOKEN_KEY ? ', token key set' : ', token key MISSING: videos will not play')
        : `staging library ${e.BUNNY_LIBRARY_ID}` + (e.BUNNY_API_KEY ? ' (API key set)' : '') + (e.BUNNY_TOKEN_KEY ? ', token key set' : ', token key missing'),
    video_link_minutes: videoLinkSeconds(e) / 60,
    zoom: e.ZOOM_CLIENT_SECRET || e.ZOOM_WEBHOOK_SECRET ? 'on (owner opted in)' : 'off',
    email: e.RESEND_API_KEY && e.EMAIL_FROM ? 'on' : 'off',
    sms: e.TWILIO_AUTH_TOKEN ? 'on' : 'off',
    marketing_sync: 'off',
    // Counts only (no names): lets a sandbox test be checked without the Stripe dashboard.
    purchases: {
      enrollments: Object.fromEntries((await e.DB.prepare('SELECT status, COUNT(*) AS n FROM enrollments GROUP BY status').all<{ status: string; n: number }>()).results.map((r) => [r.status, r.n])),
      course_book: Object.fromEntries((await e.DB.prepare('SELECT status, COUNT(*) AS n FROM book_purchases GROUP BY status').all<{ status: string; n: number }>()).results.map((r) => [r.status, r.n])),
      refunds_handled: (await e.DB.prepare('SELECT COUNT(*) AS n FROM stripe_refunds').first<{ n: number }>())?.n ?? 0,
      disputes: (await e.DB.prepare('SELECT COUNT(*) AS n FROM stripe_disputes').first<{ n: number }>())?.n ?? 0,
    },
    cohorts: (await e.DB.prepare('SELECT name, start_date FROM cohorts ORDER BY id').all<{ name: string; start_date: string }>()).results.map((r) => `${r.name} (Day 1 ${r.start_date})`),
    // Video test (anonymous): which lectures have a video, and what the player reported for recent viewings.
    lectures_with_video: (await e.DB.prepare("SELECT l.day_number, l.status, c.name AS cohort FROM lectures l JOIN cohorts c ON c.id = l.cohort_id WHERE COALESCE(l.bunny_video_id, '') <> '' ORDER BY l.id DESC LIMIT 5").all<{ day_number: number; status: string; cohort: string }>()).results.map((r) => `${r.cohort} Day ${r.day_number} (${r.status})`),
    recent_viewings: (
      await e.DB.prepare('SELECT item, kind, started_at, last_beat_at, duration, watched_seconds, counted, counted_reason FROM view_sessions ORDER BY created_at DESC LIMIT 5').all<{
        item: string; kind: string; started_at: number | null; last_beat_at: number | null; duration: number | null; watched_seconds: number; counted: number; counted_reason: string | null;
      }>()
    ).results.map((v) => ({
      video: v.item,
      kind: v.kind,
      playback_started: !!v.started_at,
      watched: `${Math.round(v.watched_seconds)}s` + (v.duration ? ` of ${Math.round(v.duration)}s (${Math.round((100 * v.watched_seconds) / v.duration)}%)` : ', length not reported'),
      counted_as_view: v.counted ? `yes (${v.counted_reason ?? ''})` : 'not yet (counts at 65% or after 24 h)',
      last_progress_report: v.last_beat_at ? new Date(v.last_beat_at * 1000).toISOString().slice(0, 19) + 'Z' : 'none',
    })),
    // What the lecture player last heard from Bunny's player (staging only): shows which step fails if progress isn't counted.
    player_diagnostics: JSON.parse((await e.DB.prepare("SELECT value FROM settings WHERE key = 'staging_player_diag'").first<{ value: string }>())?.value ?? 'null'),
    // Sign-in history and active locks (staging only, masked): shows exactly why a sign-in was refused.
    sign_in_log: await (async () => {
      const tag = async (ip: string | null) => (ip ? 'net-' + (await sha256Hex('staging:' + ip)).slice(0, 6) : 'none');
      const rows = (await e.DB.prepare("SELECT at, action, detail, ip FROM audit_log WHERE action LIKE 'signin.%' ORDER BY id DESC LIMIT 15").all<{ at: string; action: string; detail: string | null; ip: string | null }>()).results;
      return Promise.all(rows.map(async (r) => {
        let d: any = {};
        try { d = JSON.parse(r.detail ?? '{}'); } catch {}
        return { at: r.at.slice(0, 19), what: r.action.replace('signin.', ''), account: d.email ? maskEmail(d.email) : null, lock: d.lock ?? undefined, network: await tag(r.ip) };
      }));
    })(),
    active_sign_in_locks: await (async () => {
      const t = Math.floor(Date.now() / 1000);
      const rows = (await e.DB.prepare("SELECT key, failures, locked_until FROM login_attempts WHERE (key LIKE 'email:%' OR key LIKE 'ip:%') AND locked_until > ?").bind(t).all<{ key: string; failures: number; locked_until: number }>()).results;
      const held = (await e.DB.prepare('SELECT email FROM account_locks WHERE unlocked_at IS NULL').all<{ email: string }>()).results.map((r) => ({ account: maskEmail(r.email), lock: 'until an admin unlocks it' }));
      return [
        ...(await Promise.all(rows.map(async (r) => ({
          [r.key.startsWith('ip:') ? 'network' : 'account']: r.key.startsWith('ip:') ? 'net-' + (await sha256Hex('staging:' + r.key.slice(3))).slice(0, 6) : maskEmail(r.key.slice(6)),
          failures: r.failures,
          minutes_left: Math.ceil((r.locked_until - t) / 60),
        })))),
        ...held,
      ];
    })(),
    recent_stripe_events: JSON.parse((await e.DB.prepare("SELECT value FROM settings WHERE key = 'staging_stripe_log'").first<{ value: string }>())?.value ?? '[]'),
  };
  return c.body(JSON.stringify(status, null, 2), 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
});
app.use('*', loadUser);
app.use('*', sameOrigin);
// The read-only Assistant account can never change anything (lib/auth).
app.use('*', readOnlyGuard);
// Top-bar and menu data (study streak, lecture progress) for signed-in page views.
app.use('*', async (c, next) => {
  const user = c.get('user');
  if (user && c.req.method === 'GET') c.set('shell', { ...(await loadShell(c.env.DB, user.id, c.get('enrollment')?.cohort_id ?? null)), enrolled: !!c.get('enrollment') });
  await next();
});

// Suspension, emergency lockdown, warnings and the student agreement (lib/gate).
app.use('*', accountGate);

// A mistyped address shows "Page not found" instead of the sign-in page (lib/knownPath). Known addresses carry on as before.
let isKnownPath: ((p: string) => boolean) | null = null;
app.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
  isKnownPath ??= knownPathCheck(app.routes);
  if (!isKnownPath(c.req.path)) return c.notFound();
  return next();
});

app.route('/', publicRoutes);
app.route('/', account);
app.route('/zoom', zoom);
app.route('/admin', launchCheck);
app.route('/admin', security);
app.route('/admin', freeAdmin);
app.route('/admin', casesAdmin);
app.route('/admin', studentsAdmin);
app.route('/admin', webinarAdmin);
app.route('/admin', admin);
app.route('/admin', content);
app.route('/', passkeyRoutes);
app.route('/', casesStudent);
app.route('/', play);
app.route('/', webinars);
app.route('/', portal);
app.route('/', learn);
app.route('/', library);
app.route('/', community);

// "Not found" is never kept by the browser or Cloudflare, so a page added later shows up straight away.
app.notFound((c) => {
  c.header('Cache-Control', 'no-store');
  return c.html(
    <PublicLayout title="Page not found" user={c.get('user') ?? null}>
      <main class="wrap page" style="text-align:center;padding-top:72px;padding-bottom:96px">
        <div class="eyebrow">404</div>
        <h1 style="margin:10px 0 12px">We can’t find that page</h1>
        <p class="muted" style="margin-bottom:22px">The link may be old or mistyped.</p>
        <div class="cta-row">
          <a class="btn btn-primary" href={c.get('user') ? '/dashboard' : '/'}>{c.get('user') ? 'Back to the portal' : 'Go to the home page'}</a>
          <a class="btn btn-outline" href="/programs">Explore Programs</a>
        </div>
      </main>
    </PublicLayout>,
    404,
  );
});
app.onError((err, c) => {
  console.error(err);
  return c.text('Something went wrong. Please try again.', 500);
});

export default {
  // Previews get a fenced-off copy of the settings: no live Stripe key, Zoom or marketing sync (lib/environment).
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => app.fetch(req, safeEnv(env), ctx),
  /** Every few minutes: link Zoom recordings that Bunny has copied and put finished ones live. */
  async scheduled(_event: ScheduledController, rawEnv: Env, ctx: ExecutionContext) {
    const env = safeEnv(rawEnv);
    ctx.waitUntil(
      checkDatabase(env).then(async (refuse) => refuse ? undefined : ensureMigrated(env.DB).then(() => markDatabase(env)).then(() => Promise.all([syncImports(env).then(() => syncDurations(env)), pruneLoginAttempts(env.DB), pruneResetTokens(env.DB), pruneAudit(env.DB), retryNotices(env).catch(console.error), emailStaffAlerts(env).catch(console.error), syncMarketing(env).catch(console.error), escalateCases(env.DB).catch(console.error), pruneSessions(env.DB).catch(console.error)]))),
    );
  },
};
