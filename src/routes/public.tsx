import { Hono, type Context } from 'hono';
import type { AppEnv } from '../lib/types';
import { PublicLayout, PortalLayout, Flash, LogoMark, LogoWord, LogoTagline } from '../views/layout';
import { stagingLog } from '../lib/environment';
import { Icon } from '../views/icons';
import { createSession, destroySession, hashPassword, verifyPassword, requireUser, sha256Hex, toB64 } from '../lib/auth';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { checkDevice, deviceLabel, deviceToken, type DeviceCheck } from '../lib/devices';
import { signInRisk, RISK_TEXT } from '../lib/risk';
import { emailReady, notify, sendCode, sendEmail, smsReady, checkCode } from '../lib/messaging';
import { accountLocked, clearFailures, rateHit, unlockAccount, emailKey, ipKey, lockedFor, recordFailure } from '../lib/ratelimit';
import { MIN_PASSWORD, passwordProblem } from '../lib/passwords';
import { discoverableOptions, finishDiscoverable, hasPasskey } from '../lib/passkeys';
import { EXAMS, MARKETING_TEXT, gradYears, normalizePhone, validName } from '../lib/profile';
import { audit } from '../lib/audit';
import { consumeResetToken, createResetToken, resetTokenUser } from '../lib/reset';
import { handleDispute, handleRefund, activateEnrollment, createCheckoutSession, fulfil, fulfilBookPurchase, retrieveCheckoutSession, verifyWebhook } from '../lib/stripe';
import { BOOK_PRICE_CENTS, hasBook } from '../lib/book';
import { currentCohort, dayDate, fmtDate, money, todayUtc, ymdToUtc } from '../lib/content';
import { getSettings } from '../lib/settings';
import { enrollingCohort, enrollingLine } from '../lib/enrolling';
import { HOME_FAQ } from '../views/homeFaq';
import { CONTACT } from '../lib/contact';
import { Testimonials, WhoWeTeach } from '../views/homeSections';
import { SPLASH_FLAG_JS } from '../views/splash';

export type Pkg = { id: string; name: string; tagline: string; price_cents: number; one_on_one_sessions: number; evening_q_months: number; recommended: number };

// What each package includes. Kept in code so it is versioned with the site.
export const INCLUDES: Record<string, string[]> = {
  refresher: [
    '100-day program: 90 days of live lectures, then a 10-day exam window',
    'Live instruction on each scheduled class day',
    'Integrated review of foundational sciences and the major organ systems',
    'USMLE-style question interpretation and clinical reasoning',
    'Lecture recordings for review',
    'Group practice test during the exam window',
  ],
  companion: [
    'Everything in Refresher, plus:',
    'USMLE100 Comprehensive Course Book',
    'Discussion of commonly tested distractors and misconceptions',
    'Training in NBME-style clinical reasoning',
  ],
  complete: [
    'Everything in Companion, plus:',
    '10 private one-on-one sessions (60 min each)',
    'Personalized identification and remediation of knowledge gaps',
    'Individual NBME- and UWorld-style question breakdowns',
    'Flexible session scheduling',
  ],
  max: [
    'Everything in Complete, plus:',
    '40 private one-on-one sessions (60 min each)',
    'Comprehensive assessment of academic strengths and weaknesses',
    'Personalized study planning and preparation priorities',
    'Exam-readiness guidance and progress review',
    'Test-day strategy: pacing, breaks and exam-day organization',
  ],
};

export const INDIVIDUAL = [
  { name: 'Evening Questions', price: '$160', unit: 'per month', desc: 'Live, instructor-guided USMLE-style question review. Paid month by month.' },
  { name: 'One-on-one tutoring', price: '$49.99', unit: 'per 60-minute session', desc: 'Personalized tutoring on your own weak areas, question interpretation and clinical reasoning.' },
  { name: 'USMLE100 Course Book', price: money(BOOK_PRICE_CENTS), unit: 'one-time', desc: 'A structured companion resource supporting organized review of high-yield concepts.' },
];

export const publicRoutes = new Hono<AppEnv>();


/** Homepage FAQ (owner, 5 Nov 2026): the first 8 questions show; "See all" opens the rest in place. All 18 are always in the page. */
const FAQ_SHOWN = 8;
const faqItem = ([q, paras]: [string, string[]]) => (
  <details>
    <summary>{q}<span class="pl"><Icon name="close" size={16} /></span></summary>
    {paras.map((t) => <p>{t === 'To get started, visit our Programs page, review the current package details, and choose the option that fits your preparation needs.' ? <>To get started, visit our <a href="/programs">Programs page</a>, review the current package details, and choose the option that fits your preparation needs.</> : t}</p>)}
  </details>
);
// Without scripts every question shows and the button stays hidden.
const FAQ_MORE_JS = `(function(){var m=document.getElementById('faq-more'),b=document.getElementById('faq-all');if(!m||!b)return;
m.hidden=true;b.hidden=false;b.addEventListener('click',function(){m.hidden=false;b.setAttribute('aria-expanded','true');b.remove();
var s=m.querySelector('summary');if(s)s.focus();});})();`;

publicRoutes.get('/', async (c) => {
  const user = c.get('user');
  const settings = await getSettings(c.env.DB);
  const pkgs = (await c.env.DB.prepare('SELECT price_cents FROM packages ORDER BY price_cents LIMIT 1').all<{ price_cents: number }>()).results;
  const from = pkgs[0] ? money(pkgs[0].price_cents) : null;
  // Titles only: the videos themselves need an account (owner: register before watching anything).
  const free = (await c.env.DB.prepare('SELECT id, title, category FROM free_videos WHERE published = 1 ORDER BY sort, id LIMIT 6').all<{ id: number; title: string; category: string }>()).results;
  return c.html(
    <PublicLayout title="Physician-Led USMLE, COMLEX & CBSE Preparation" fullTitle="USMLE100 · Physician-Led USMLE, COMLEX & CBSE Preparation" user={user} legal={{ terms: !!settings.terms_text, privacy: !!settings.privacy_text, refunds: !!settings.refund_text }}>
      <section class="hero hero-dark hero-rail">
        <div class="wrap">
          {settings.student_count && <p class="join">Join <strong>{settings.student_count}</strong> students preparing with USMLE100</p>}
          <h1>Medical board prep, <em>taught live</em> by physicians.</h1>
          <p class="exams">USMLE Step 1, 2 &amp; 3 · COMLEX · CBSE</p>
          <p class="lead">Live interactive classes. One-on-one tutoring. A clear plan, so you always know what to study next.</p>
          <div class="row">
            <a class="btn btn-primary" href="/programs">Explore Programs</a>
            <a class="btn btn-ghost-light" href={user ? '/dashboard' : '/sign-up'}>{user ? 'Open portal' : 'Create account'}</a>
          </div>
        </div>
      </section>

      <WhoWeTeach />

      {/* Owner's eight points (6 Nov 2026): two columns on phones, four on computers. */}
      <ul class="trust trust-grid" aria-label="How we teach">
        <li><Icon name="route" size={20} />Individual learning plans</li>
        <li><Icon name="target" size={20} />Foundational knowledge gaps</li>
        <li><Icon name="schedule" size={20} />Time management and prioritization</li>
        <li><Icon name="replay" size={20} />Spaced repetition and active recall</li>
        <li><Icon name="chart" size={20} />Data-driven academic remediation</li>
        <li><Icon name="visibility" size={20} />Early identification and intervention</li>
        <li><Icon name="lightbulb" size={20} />Test-taking strategy</li>
        <li><Icon name="psychology" size={20} />Clinical reasoning</li>
      </ul>

      <section class="pass">
        <div class="wrap">
          <h2>A Structured Approach to Medical Board Preparation</h2>
          <ul>
            <li><Icon name="check" />Live interactive sessions taught by US physicians, where you can ask questions in real time</li>
            <li><Icon name="check" /><span><strong>Every class is recorded</strong>, so you can catch up or rewatch</span></li>
            <li><Icon name="check" />A question bank that tracks your results by system and discipline</li>
            <li><Icon name="check" />Evening question sessions and private one-on-one tutoring</li>
          </ul>
        </div>
      </section>

      <Testimonials />

      <section class="ways">
        <div class="wrap">
          <h2>Our programs</h2>
          <div class="addons">
            <a class="addon tile-green" href="/programs"><span class="ti"><Icon name="school" size={22} /></span><h3>100-Day Programs</h3><p>Live lectures, recordings and the question bank, with Evening Questions and tutoring in the larger packages.</p>{from && <span class="p">From {from} <small>one-time</small></span>}<span class="book">View programs <Icon name="arrow_forward" size={16} /></span></a>
            <a class="addon tile-sky" href="/programs#addons"><span class="ti"><Icon name="videocam" size={22} /></span><h3>Evening Questions</h3><p>Live question sessions on Monday, Wednesday and Friday evenings.</p><span class="p">$160 <small>per month</small></span><span class="book">Learn more <Icon name="arrow_forward" size={16} /></span></a>
            <a class="addon tile-warm" href={CONTACT.tutoring} target="_blank" rel="noopener noreferrer"><span class="ti"><Icon name="person" size={22} /></span><h3>One-on-one tutoring</h3><p>A private hour on your own weak areas, over Zoom.</p><span class="p">$49.99 <small>per session</small></span><span class="book">Book a session <Icon name="arrow_forward" size={16} /></span></a>
          </div>
        </div>
      </section>

      {free.length > 0 && (
        <section class="ways" id="free-lectures">
          <div class="wrap">
            <h2>Watch free lectures</h2>
            <p class="muted" style="margin-top:-8px">See how we teach before you enroll. Create a free account to watch.</p>
            <div class="addons">
              {free.map((f) => (
                <a class="addon tile-green" href={user ? `/free-lectures/${f.id}` : `/sign-up?next=${encodeURIComponent('/free-lectures/' + f.id)}`}>
                  <span class="ti"><Icon name="play" size={22} /></span>
                  <h3>{f.title}</h3>
                  <p>{f.category === 'info' ? 'About USMLE100' : f.category === 'evening' ? 'Evening Questions class' : f.category === 'sample' ? 'Sample class' : 'Free lecture'}</p>
                  <span class="p">{user ? 'Watch now' : 'Free with an account'}</span>
                </a>
              ))}
            </div>
          </div>
        </section>
      )}

      <section class="wrap home-faq">
        <h2 class="section-title">Frequently Asked Questions</h2>
        <div class="faq">
          {HOME_FAQ.slice(0, FAQ_SHOWN).map(faqItem)}
          <div class="faq-more" id="faq-more">{HOME_FAQ.slice(FAQ_SHOWN).map(faqItem)}</div>
        </div>
        <button type="button" class="btn btn-outline faq-all" id="faq-all" aria-controls="faq-more" aria-expanded="false" hidden>See all {HOME_FAQ.length} questions</button>
        <script dangerouslySetInnerHTML={{ __html: FAQ_MORE_JS }} />
      </section>

      <section class="wrap" style="padding-bottom:56px">
        <div class="cta-band">
          <h2>Begin Your Preparation With USMLE100</h2>
          <p>Compare our programs and start learning with physicians from Day 1.</p>
          <div class="cta-row">
            <a class="btn btn-primary" href="/programs">Explore Programs</a>
          </div>
          <p class="cta-small"><a href={CONTACT.whatsappGroup} target="_blank" rel="noopener noreferrer">Questions? Join our WhatsApp group</a></p>
        </div>
      </section>
    </PublicLayout>,
  );
});

/** Short line above each package name. */
export const KICKER: Record<string, string> = {
  refresher: 'Comprehensive foundational review',
  companion: 'Comprehensive learning and structured question practice',
  complete: 'Learning plus private tutoring',
  max: 'Full curriculum plus personal mentorship',
};
/** How many lines of the package list show before "Show full feature list". */
const SHOW = 4;

type Row = { label: string; cells: (string | boolean)[] };
const COMPARE: Row[] = [
  { label: '90 days of live lectures + 10-day exam window', cells: [true, true, true, true] },
  { label: 'Lecture recordings for review', cells: [true, true, true, true] },
  { label: 'USMLE-style question interpretation and clinical reasoning', cells: [true, true, true, true] },
  { label: 'Group practice test in the exam window', cells: [true, true, true, true] },
  { label: 'Live Evening Questions', cells: [false, '4 months', '4 months', '4 months'] },
  { label: 'USMLE100 Comprehensive Course Book', cells: [false, true, true, true] },
  { label: 'Private one-on-one sessions (60 min)', cells: [false, false, '10', '40'] },
  { label: 'Personalized study planning and test-day strategy', cells: [false, false, false, true] },
];

const FAQ = (p: { start: string | null }) => {
  const qa: [string, string][] = [
    ['Are these one-time payments?', 'Yes. Each package is a one-time enrollment price, not a subscription. Evening Questions bought on its own is paid month by month.'],
    ['How long is the program?', `100 days: 90 weekday lecture days, then a 10-weekday exam window.${p.start ? ` The next cohort starts on ${p.start}.` : ''}`],
    ['How long can I watch the lecture recordings?', 'Your course access, including lectures, recordings and the question bank, lasts until Day 160: 60 days after the last day of your program (Day 100).'],
    [
      'Can I download the recordings?',
      'No. Recordings stream in your portal only, and your name and account number appear on the video. Your progress is saved, so you can pause and continue where you stopped. Your account works on up to 2 registered devices, and viewing limits are set out in the Terms of Service.',
    ],
    ['How do Evening Questions work?', 'Live question sessions on Monday, Wednesday and Friday evenings. Each month covers the next 12 classes from your start date, and you can rewatch them until 2 days after the 12th class goes up. Companion, Complete and MAX include 4 months.'],
    ['How many tutoring sessions are included?', 'Complete includes 10 private one-on-one sessions and MAX includes 40, each 60 minutes. Extra sessions are $49.99 each.'],
    ['Can I buy tutoring, Evening Questions or the Course Book separately?', 'Yes: one-on-one tutoring is $49.99 per session, Evening Questions is $160 per month and the Course Book is $199. Use the buttons above to book a session or ask us.'],
  ];
  return (
    <div class="faq">
      {qa.map(([q, a]) => (
        <details>
          <summary>{q}<span class="pl"><Icon name="close" size={16} /></span></summary>
          <p>{a}</p>
        </details>
      ))}
    </div>
  );
};

publicRoutes.get('/programs', async (c) => {
  const user = c.get('user');
  const pkgs = (await c.env.DB.prepare('SELECT * FROM packages ORDER BY sort').all<Pkg>()).results;
  const settings = await getSettings(c.env.DB);
  const cohort = await currentCohort(c.env.DB);
  const start = cohort && ymdToUtc(cohort.start_date) >= todayUtc() ? fmtDate(dayDate(cohort, 1), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : null;
  const short = (n: string) => n.replace('USMLE100 MedSchool ', '');
  const enrolled = !!c.get('enrollment');
  const body = (
    <>
      <div class="page-head">
        <div class="eyebrow">Programs &amp; tuition</div>
        <h1>Our Programs</h1>
        <p>Structured live instruction, question review and one-on-one tutoring. Every package is a one-time enrollment fee.</p>
      </div>
      <div class="pkgs">
        {pkgs.map((p) => {
          const list = INCLUDES[p.id] ?? [];
          return (
            <section class={'card pkg' + (p.recommended ? ' rec' : '')}>
              {p.recommended ? <span class="badge">Recommended</span> : p.id === 'max' ? <span class="badge badge-soft">Most comprehensive</span> : null}
              {KICKER[p.id] && <div class="kick">{KICKER[p.id]}</div>}
              <h2>{p.name}</h2>
              <p class="desc">{p.tagline}</p>
              <div class="price"><b>{money(p.price_cents)}</b><span>one-time enrollment</span></div>
              {(p.one_on_one_sessions > 0 || p.evening_q_months > 0) && (
                <div class="counts">
                  {p.evening_q_months > 0 && <span><Icon name="videocam" size={18} />{p.evening_q_months} months of Evening Questions</span>}
                  {p.one_on_one_sessions > 0 && <span><Icon name="person" size={18} />{p.one_on_one_sessions} one-on-one sessions</span>}
                </div>
              )}
              <div class="checks-label">{list[0]?.startsWith('Everything') ? list[0].replace(/,? plus:$/, ', plus') : 'Core curriculum includes'}</div>
              <ul class="checks">
                {list.filter((i) => !i.startsWith('Everything')).slice(0, SHOW).map((i) => <li><Icon name="check_circle" size={20} />{i}</li>)}
              </ul>
              {list.filter((i) => !i.startsWith('Everything')).length > SHOW && (
                <details class="more">
                  <summary>Show full feature list <Icon name="down" size={18} /></summary>
                  <ul class="checks">
                    {list.filter((i) => !i.startsWith('Everything')).slice(SHOW).map((i) => <li><Icon name="check_circle" size={20} />{i}</li>)}
                  </ul>
                </details>
              )}
              {!enrolled && (
                <form method="post" action={`/enroll/${p.id}`}>
                  <button class={'btn btn-block ' + (p.recommended ? 'btn-primary' : 'btn-outline')} type="submit">Enroll in {short(p.name)}</button>
                </form>
              )}
            </section>
          );
        })}
      </div>

      <h2 class="section-title">Side-by-Side Comparison</h2>
      <div class="compare" role="region" aria-label="Package comparison" tabindex={0}>
        <table>
          <thead>
            <tr><th scope="col">Included feature</th>{pkgs.map((p) => <th scope="col">{short(p.name)}</th>)}</tr>
          </thead>
          <tbody>
            {COMPARE.map((r) => (
              <tr>
                <td>{r.label}</td>
                {pkgs.map((_, i) => {
                  const v = r.cells[i];
                  return <td>{v === true ? <Icon name="check_circle" size={22} label="Included" /> : v === false || v == null ? <span class="dash" aria-label="Not included">–</span> : v}</td>;
                })}
              </tr>
            ))}
            <tr><td><strong>Tuition (one-time)</strong></td>{pkgs.map((p) => <td><strong>{money(p.price_cents)}</strong></td>)}</tr>
          </tbody>
        </table>
      </div>

      <h2 class="section-title" id="addons">Standalone Courses &amp; Add-Ons</h2>
      <div class="addons">
        {INDIVIDUAL.map((i, k) => (
          <div class={'addon ' + ['tile-olive', 'tile-warm', 'tile-sky'][k % 3]}>
            <h3>{i.name}</h3>
            <span class="p">{i.price} <small>{i.unit}</small></span>
            <p>{i.desc}</p>
            {i.name === 'USMLE100 Course Book' ? (
              settings.contact_email && <a class="btn btn-primary" href="/buy/course-book">Buy the Course Book</a>
            ) : i.name === 'One-on-one tutoring' ? (
              <a class="btn btn-primary" href={CONTACT.tutoring} target="_blank" rel="noopener noreferrer">Book a tutoring session</a>
            ) : (
              settings.contact_email && <a class="btn btn-primary" href={`mailto:${settings.contact_email}?subject=${encodeURIComponent('USMLE100: ' + i.name)}`}>Ask about {i.name}</a>
            )}
          </div>
        ))}
      </div>

      <h2 class="section-title">Frequently Asked Questions</h2>
      <FAQ start={start} />
    </>
  );
  if (user) {
    return c.html(
      <PortalLayout shell={c.get('shell')} title="Programs" active="programs" user={user} wide>
        {body}
      </PortalLayout>,
    );
  }
  return c.html(
    <PublicLayout title="Programs" user={null} legal={{ terms: !!settings.terms_text, privacy: !!settings.privacy_text, refunds: !!settings.refund_text }}>
      <main class="wrap page stack" style="gap:20px;max-width:1000px">{body}</main>
    </PublicLayout>,
  );
});

// ---------- Terms and Privacy (text set in Admin -> Site settings) ----------

const legalPage = (title: string, key: 'terms_text' | 'privacy_text' | 'refund_text') => async (c: any) => {
  const settings = await getSettings(c.env.DB);
  const text = settings[key];
  if (!text) return c.notFound();
  return c.html(
    <PublicLayout title={title} user={c.get('user')} legal={{ terms: !!settings.terms_text, privacy: !!settings.privacy_text, refunds: !!settings.refund_text }}>
      <main class="wrap page legal">
        <h1>{title}</h1>
        {text.split(/\n\s*\n/).map((p: string) => p.trim()).filter(Boolean).map((p: string) => (p.startsWith('## ') ? <h2>{p.slice(3)}</h2> : <p>{p}</p>))}
      </main>
    </PublicLayout>,
  );
};
publicRoutes.get('/terms', legalPage('Terms of Service', 'terms_text'));
publicRoutes.get('/privacy', legalPage('Privacy Policy', 'privacy_text'));
publicRoutes.get('/refunds', legalPage('Refund Policy', 'refund_text'));

// ---------- Accounts ----------

const AuthBrand = () => (
  <aside class="auth-brand">
    <a href="/" class="lw" style="color:#fff;text-decoration:none" aria-label="USMLE100 home">
      <LogoMark size={54} light />
      <span class="lw-rule" aria-hidden="true" />
      <span class="lw-stack"><LogoWord height={34} light /><LogoTagline height={13} light /></span>
    </a>
    <h2>Everything you need for your boards, in one place.</h2>
    <ul>
      <li><Icon name="play_circle" /><span><strong>Live video lectures</strong><span>A class every weekday, recorded so you can rewatch.</span></span></li>
      <li><Icon name="quiz" /><span><strong>Question bank</strong><span>Tutor, timed and untimed tests with explanations.</span></span></li>
      <li><Icon name="videocam" /><span><strong>Evening Questions</strong><span>Live question sessions on Monday, Wednesday and Friday.</span></span></li>
      <li><Icon name="event" /><span><strong>One-on-one tutoring</strong><span>Private sessions on your weakest areas.</span></span></li>
      <li><Icon name="monitoring" /><span><strong>Progress that means something</strong><span>See what’s left, not just what exists.</span></span></li>
    </ul>
  </aside>
);

const PwField = (p: { label: string; name: string; autocomplete: string; minlength?: number }) => (
  <label class="field">
    {p.label}
    <span class="pw-wrap">
      <input type="password" name={p.name} required minlength={p.minlength} autocomplete={p.autocomplete} />
      <button type="button" class="pw-eye" aria-label="Show password" data-eye><Icon name="visibility" size={22} /></button>
    </span>
  </label>
);
const EYE_JS = `document.querySelectorAll('[data-eye]').forEach(function(b){b.addEventListener('click',function(){var i=b.previousElementSibling,show=i.type==='password';i.type=show?'text':'password';b.setAttribute('aria-label',show?'Hide password':'Show password');b.classList.toggle('on',show);});});`;

/** Students may use 2 registered devices; staff are not limited but their device is still recorded. */
async function deviceGate(c: Context<AppEnv>, userId: number, role: string, readOnly = false): Promise<DeviceCheck> {
  // The read-only Assistant is held to registered devices like a student (new devices need the owner's approval).
  if (role !== 'student' && !readOnly) return { ok: true, hash: await sha256Hex(deviceToken(c)) };
  return checkDevice(c, userId);
}
const DEVICE_MSG: Record<'new' | 'pending' | 'declined', string> = {
  new: 'This is a new device. Your account can be used on 2 registered devices and both are in use, so USMLE100 must approve replacing one. We’ve sent the request. Until it’s approved, please sign in on one of your registered devices.',
  pending: 'This device is still waiting for USMLE100 to approve it. Until then, please sign in on one of your registered devices.',
  declined: 'This device wasn’t approved for your account. Please sign in on one of your registered devices, or contact USMLE100.',
};

/** Passwordless sign-in for students who added a passkey (shown only when the browser supports passkeys). */
const SIGNIN_PASSKEY_JS = `(function(){var b=document.getElementById('pk-signin'),m=document.getElementById('pk-msg');if(!b||!window.PublicKeyCredential)return;b.hidden=false;
function b2u(x){var s='',a=new Uint8Array(x);for(var i=0;i<a.length;i++)s+=String.fromCharCode(a[i]);return btoa(s).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')}
function u2b(s){s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';var r=atob(s),a=new Uint8Array(r.length);for(var i=0;i<r.length;i++)a[i]=r.charCodeAt(i);return a.buffer}
function post(u,o){return fetch(u,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(o||{})}).then(function(r){return r.json()})}
function err(t){m.textContent=t;m.hidden=false;b.disabled=false}
b.onclick=function(){b.disabled=true;m.hidden=true;post('/sign-in/passkey/options').then(function(o){o.challenge=u2b(o.challenge);return navigator.credentials.get({publicKey:o})}).then(function(cr){var r=cr.response;
 return post('/sign-in/passkey/verify',{next:b.dataset.next,response:{id:cr.id,rawId:b2u(cr.rawId),type:cr.type,clientExtensionResults:{},response:{clientDataJSON:b2u(r.clientDataJSON),authenticatorData:b2u(r.authenticatorData),signature:b2u(r.signature),userHandle:r.userHandle?b2u(r.userHandle):undefined}}})})
 .then(function(j){if(j.ok)location.href=j.next;else err(j.error||'That passkey wasn’t accepted.')}).catch(function(e){err(e&&e.name==='NotAllowedError'?'The request was cancelled or timed out.':'That didn’t work. Please sign in with your password.')})}})();`;

const ENDED: Record<string, string> = {
  idle: 'You were signed out after 30 minutes without activity. Please sign in again.',
  expired: 'For your security, sign-ins last at most 24 hours. Please sign in again.',
  out: 'You have been signed out.',
  password: 'Your password was changed and you were signed out everywhere. Please sign in with your new password.',
  revoked: 'That sign-in was ended. Please sign in again.',
  verify: 'That sign-in was blocked because the security codes weren’t confirmed. If it was you, contact USMLE100.',
};

/** Required tick box: courts generally enforce terms (no refunds, arbitration) only when the person actively agreed. */
const AgreeSignup = () => (
  <label class="check"><input type="checkbox" name="agree" value="1" required /> <span>I am 18 or older and agree to the <a href="/terms" target="_blank">Terms</a> (including individual arbitration), <a href="/privacy" target="_blank">Privacy Policy</a> and <a href="/refunds" target="_blank">Refund Policy</a> (all sales final).</span></label>
);
/** The exact wording of the box above, stored with each acceptance as evidence. Keep the two in step. */
export const AGREE_TEXT = 'I am 18 or older and agree to the Terms (including individual arbitration), Privacy Policy and Refund Policy (all sales final).';
/** The notice shown beside every payment button, stored as evidence when the student continues to payment. */
export const CHECKOUT_TEXT = 'By continuing to payment you agree to the Terms of Service and Refund Policy: all sales are final.';

/**
 * Evidence of agreement: the exact version of each policy in force (full text kept once per version, by hash), the
 * wording the student saw, time, IP and browser. Kept outside the 24-month security log so it is never pruned.
 */
async function recordAcceptance(c: Context<AppEnv>, uid: number, context: string, wording: string) {
  const st = await getSettings(c.env.DB);
  const [th, ph, rh] = await Promise.all([st.terms_text, st.privacy_text, st.refund_text].map((t) => sha256Hex(t ?? '')));
  const keep = (hash: string, kind: string, body: string) => c.env.DB.prepare('INSERT OR IGNORE INTO policy_versions (hash, kind, body) VALUES (?, ?, ?)').bind(hash, kind, body ?? '');
  await c.env.DB.batch([
    keep(th, 'terms', st.terms_text),
    keep(ph, 'privacy', st.privacy_text),
    keep(rh, 'refund', st.refund_text),
    c.env.DB.prepare('INSERT INTO terms_acceptances (user_id, context, checkbox_text, terms_hash, privacy_hash, refund_hash, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(uid, context, wording, th, ph, rh, c.req.header('cf-connecting-ip') ?? null, (c.req.header('user-agent') ?? '').slice(0, 300)),
  ]);
  return { terms: th.slice(0, 16), privacy: ph.slice(0, 16), refund: rh.slice(0, 16) };
}

type SignupForm = { turnstile?: string; first?: string; last?: string; phone?: string; exam?: string; grad?: string; marketing?: boolean };
const AuthPage = (p: { mode: 'in' | 'up'; selfReset?: boolean; error?: string; notice?: string; email?: string; name?: string; form?: SignupForm; next?: string; user: any; contact?: string }) => (
  <PublicLayout title={p.mode === 'in' ? 'Sign in' : 'Create account'} user={p.user} plain>
    <div class="auth">
      <AuthBrand />
      <main class="auth-form">
        <h1>{p.mode === 'in' ? 'Welcome back' : 'Create your account'}</h1>
        <p class="sub">{p.mode === 'in' ? 'Sign in to pick up where you left off.' : 'Create an account, then choose your program to unlock the portal.'}</p>
        {p.notice && !p.error && <Flash kind="ok">{p.notice}</Flash>}
        {p.error && <Flash kind="error">{p.error}</Flash>}
        <form method="post" class="stack" style="gap:14px">
          {p.next && <input type="hidden" name="next" value={p.next} />}
          {p.mode === 'up' && (
            <div class="grid" style="gap:12px">
              <label class="field">First name<input type="text" name="first_name" required maxlength={60} autocomplete="given-name" value={p.form?.first ?? ''} /></label>
              <label class="field">Last name<input type="text" name="last_name" required maxlength={60} autocomplete="family-name" value={p.form?.last ?? ''} /></label>
            </div>
          )}
          <label class="field">
            Email
            <input type="email" name="email" required autocomplete="email" value={p.email ?? ''} />
          </label>
          {p.mode === 'up' && (
            <>
              <label class="field">Mobile phone<input type="tel" name="phone" required autocomplete="tel" maxlength={25} placeholder="+1 555 123 4567" value={p.form?.phone ?? ''} /><span class="muted small" style="font-weight:500">Include your country code if you’re outside the US.</span></label>
              <div class="grid" style="gap:12px">
                <label class="field">Preparing for<select name="exam" required><option value="">Choose…</option>{EXAMS.map((e) => <option value={e} selected={p.form?.exam === e}>{e}</option>)}</select></label>
                <label class="field">Graduation year<select name="grad_year" required><option value="">Choose…</option>{gradYears().map((y) => <option value={String(y)} selected={p.form?.grad === String(y)}>{y}</option>)}</select></label>
              </div>
            </>
          )}
          <PwField label="Password" name="password" autocomplete={p.mode === 'up' ? 'new-password' : 'current-password'} minlength={p.mode === 'up' ? MIN_PASSWORD : undefined} />
          {p.mode === 'up' && <span class="muted small">At least {MIN_PASSWORD} characters. A short phrase of a few words works well.</span>}
          {p.mode === 'up' && <label class="check"><input type="checkbox" name="marketing" value="1" checked={!!p.form?.marketing} /> {MARKETING_TEXT} (optional)</label>}
          {p.mode === 'up' && <AgreeSignup />}
          {p.mode === 'up' && p.form?.turnstile && (
            <>
              <div class="cf-turnstile" data-sitekey={p.form.turnstile}></div>
              <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
            </>
          )}
          {p.mode === 'in' && (
            <div class="auth-links">
              {p.selfReset ? <a href="/forgot">Forgot your password?</a> : p.contact && <a href={`mailto:${p.contact}?subject=${encodeURIComponent('USMLE100: password reset')}`}>Forgot your password?</a>}
            </div>
          )}
          <button class="btn btn-primary btn-block" type="submit">
            {p.mode === 'in' ? 'Sign in' : 'Create account'}
          </button>
        </form>
        {p.mode === 'in' && (
          <>
            <button type="button" class="btn btn-outline btn-block" id="pk-signin" data-next={p.next ?? ''} hidden>Sign in with a passkey</button>
            <p id="pk-msg" class="flash flash-error" hidden role="alert"></p>
            <script dangerouslySetInnerHTML={{ __html: SIGNIN_PASSKEY_JS }} />
            <script dangerouslySetInnerHTML={{ __html: SPLASH_FLAG_JS }} />
          </>
        )}
        {p.mode === 'in' && p.contact && !p.selfReset && (
          <p class="small muted">To reset your password, email us from the address you signed up with and we’ll send you a link.</p>
        )}
        <p class="small" style="text-align:center">
          {p.mode === 'in' ? <>New here? <a href={p.next ? `/sign-up?next=${encodeURIComponent(p.next)}` : '/sign-up'}>Create an account</a></> : <>Already have an account? <a href={p.next ? `/sign-in?next=${encodeURIComponent(p.next)}` : '/sign-in'}>Sign in</a></>}
        </p>
        <p class="small" style="text-align:center"><a href="/programs">See programs</a> · <a href="/">Home</a></p>
      </main>
    </div>
    <script dangerouslySetInnerHTML={{ __html: EYE_JS }} />
  </PublicLayout>
);

// Same-site paths only: browsers read "/\\evil.example" as another site, so backslashes and control characters are refused.
const safeNext = (n: unknown) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') && !/[\\\u0000-\u001f\u007f]/.test(n) ? n : '/dashboard');

publicRoutes.get('/sign-up', (c) => c.html(<AuthPage mode="up" user={c.get('user')} next={c.req.query('next')} form={{ turnstile: c.env.TURNSTILE_SITE_KEY }} />));

/** Cloudflare Turnstile (free bot check), only when its keys are set. */
async function humanCheck(c: Context<AppEnv>, token: unknown) {
  if (!c.env.TURNSTILE_SECRET) return true;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: c.env.TURNSTILE_SECRET, response: String(token ?? ''), remoteip: c.req.header('cf-connecting-ip') ?? '' }),
    });
    return ((await res.json()) as { success?: boolean }).success === true;
  } catch {
    return false;
  }
}
publicRoutes.post('/sign-up', async (c) => {
  const f = await c.req.parseBody();
  const first = String(f.first_name ?? '').trim().replace(/\s+/g, ' ');
  const last = String(f.last_name ?? '').trim().replace(/\s+/g, ' ');
  const email = String(f.email ?? '').trim().toLowerCase();
  const password = String(f.password ?? '');
  const phoneRaw = String(f.phone ?? '');
  const exam = String(f.exam ?? '');
  const grad = String(f.grad_year ?? '');
  const marketing = f.marketing === '1';
  const form: SignupForm = { first, last, phone: phoneRaw, exam, grad, marketing, turnstile: c.env.TURNSTILE_SITE_KEY };
  const again = (error: string, status: 400 | 429 = 400) => c.html(<AuthPage mode="up" error={error} email={email} form={form} user={null} next={typeof f.next === 'string' ? f.next : undefined} />, status);
  // Generous limit per network address, so a school network still works but bots can't flood the student list.
  const ip = c.req.header('cf-connecting-ip') ?? null;
  if (ip && !(await rateHit(c.env.DB, `signup:${ip}`, 10, 3600))) return again('Too many new accounts from your network in the last hour. Please try again later.', 429);
  if (!(await humanCheck(c, f['cf-turnstile-response']))) return again('Please complete the check that you’re not a robot.');
  if (f.agree !== '1') return again('Please confirm you are 18 or older and agree to the Terms of Service, Privacy Policy and Refund Policy.');
  if (!validName(first) || !validName(last)) return again('Please enter your first and last name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return again('Please enter a valid email.');
  const phone = normalizePhone(phoneRaw);
  if (!phone) return again('Please enter a valid mobile number. Outside the US, start with + and your country code.');
  if (!EXAMS.includes(exam)) return again('Please choose the exam you’re preparing for.');
  if (!gradYears().includes(Number(grad))) return again('Please choose your graduation year.');
  const name = `${first} ${last}`;
  const bad = await passwordProblem(password);
  if (bad) return again(bad);
  const exists = await c.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first();
  if (exists) return again('An account with that email already exists. Try signing in.');
  // Public sign-up always creates a student. Faculty and admin roles are only given by an admin (Admin -> Team).
  const { hash, salt } = await hashPassword(password);
  const source = typeof f.next === 'string' && f.next.startsWith('/free-lectures') ? 'free-lectures' : typeof f.next === 'string' && f.next.startsWith('/buy/') ? 'course-book' : typeof f.next === 'string' && f.next.startsWith('/webinars') ? 'webinar' : 'sign-up';
  const r = await c.env.DB.prepare(
    `INSERT INTO users (email, name, password_hash, password_salt, role, first_name, last_name, phone, exam, grad_year, signup_source, marketing_opt_in, marketing_consent_at, marketing_consent_text)
     VALUES (?, ?, ?, ?, 'student', ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? THEN datetime('now') END, ?)`,
  )
    .bind(email, name, hash, salt, first, last, phone, exam, Number(grad), source, marketing ? 1 : 0, marketing ? 1 : 0, marketing ? MARKETING_TEXT : null)
    .run();
  await createSession(c, Number(r.meta.last_row_id), (await deviceGate(c, Number(r.meta.last_row_id), 'student')).hash);
  await audit(c.env.DB, { actorId: Number(r.meta.last_row_id), action: 'account.created', targetUserId: Number(r.meta.last_row_id), ip: c.req.header('cf-connecting-ip') ?? null });
  const uid = Number(r.meta.last_row_id);
  const h = await recordAcceptance(c, uid, 'sign-up', AGREE_TEXT);
  await audit(c.env.DB, { actorId: uid, action: 'terms.accepted', targetUserId: uid, detail: { context: 'sign-up', age18: true, ...h }, ip: c.req.header('cf-connecting-ip') ?? null });
  // Someone who signed up for something specific (the Course Book, free lectures, a webinar) goes back to it.
  return c.redirect(typeof f.next === 'string' && /^\/(buy|free-lectures|webinars)(\/|$)/.test(f.next) ? safeNext(f.next) : '/enroll');
});

const contactEmail = async (db: D1Database) => (await getSettings(db)).contact_email || undefined;

publicRoutes.get('/sign-in', async (c) =>
  c.html(<AuthPage mode="in" next={c.req.query('next')} notice={ENDED[c.req.query('ended') ?? '']} user={c.get('user')} contact={await contactEmail(c.env.DB)} selfReset={emailReady(c.env)} />),
);
/** True when this browser's device cookie is an approved device of the account with this email. */
async function trustedDeviceFor(c: Context<AppEnv>, email: string) {
  const raw = getCookie(c, 'u100_device');
  if (!raw || !/^[A-Za-z0-9_-]{40,60}$/.test(raw)) return false;
  return !!(await c.env.DB.prepare("SELECT 1 FROM devices d JOIN users u ON u.id = d.user_id WHERE u.email = ? AND d.device_hash = ? AND d.status = 'active'")
    .bind(email, await sha256Hex(raw))
    .first());
}

publicRoutes.post('/sign-in', async (c) => {
  const f = await c.req.parseBody();
  const email = String(f.email ?? '').trim().toLowerCase();
  const password = String(f.password ?? '');
  // Cloudflare sets CF-Connecting-IP to the visitor's address; visitors cannot override it.
  const ip = c.req.header('cf-connecting-ip') ?? null;
  const contact = await contactEmail(c.env.DB);
  const lockedMsg = 'Too many sign-in attempts. This account is locked for your protection until USMLE100 unlocks it. Please contact us.';
  if (await accountLocked(c.env.DB, email)) {
    return c.html(<AuthPage mode="in" error={lockedMsg} email={email} user={null} contact={contact} />, 429);
  }
  // Two timed locks: this account (email) and this network address (IP, shared by everyone on the same Wi-Fi,
  // mobile carrier address or iCloud Private Relay). The address lock must not lock out a student who signs in from
  // a device already registered to their own account: an attacker never has that device, so guessing stays blocked.
  const emailWait = await lockedFor(c.env.DB, [emailKey(email)]);
  let ipWait = ip ? await lockedFor(c.env.DB, [ipKey(ip)]) : 0;
  if (!emailWait && ipWait > 0 && (await trustedDeviceFor(c, email))) ipWait = 0;
  const wait = Math.max(emailWait, ipWait);
  if (wait > 0) {
    await audit(c.env.DB, { action: 'signin.refused', detail: { email, lock: emailWait ? 'account' : 'network address' }, ip });
    // Refused before the password is checked, so guessing gains nothing while locked.
    const minutes = Math.max(1, Math.ceil(wait / 60));
    return c.html(<AuthPage mode="in" error={`Too many sign-in attempts. Please wait ${minutes} minute${minutes === 1 ? '' : 's'} and try again.`} email={email} user={null} contact={contact} />, 429);
  }
  const u = await c.env.DB.prepare('SELECT id, role, password_hash, password_salt, read_only FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: number; role: string; password_hash: string; password_salt: string; read_only: number }>();
  const ok = u ? await verifyPassword(password, u.password_hash, u.password_salt) : (await hashPassword(password), false);
  if (!u || !ok) {
    const nowLocked = await recordFailure(c.env.DB, email, ip);
    await audit(c.env.DB, { action: nowLocked ? 'signin.locked' : 'signin.failed', targetUserId: u?.id ?? null, detail: { email }, ip });
    if (nowLocked) return c.html(<AuthPage mode="in" error={lockedMsg} email={email} user={null} contact={contact} />, 429);
    return c.html(<AuthPage mode="in" error="That email and password don’t match." email={email} user={null} contact={contact} />, 401);
  }
  await clearFailures(c.env.DB, email);
  const where = { country: c.req.header('cf-ipcountry') ?? null, device: deviceLabel(c.req.header('user-agent') ?? '') };
  const dev = await deviceGate(c, u.id, u.role, u.read_only === 1);
  if (!dev.ok) {
    await audit(c.env.DB, { actorId: u.id, action: 'signin.device_blocked', targetUserId: u.id, detail: { ...where, reason: dev.reason }, ip });
    return c.html(<AuthPage mode="in" error={DEVICE_MSG[dev.reason]} email={email} user={null} contact={contact} />, 403);
  }
  // Risky sign-ins get an extra email/phone code check before protected content opens (when email is set up).
  const risk = u.role === 'student' ? await signInRisk(c.env.DB, u.id, where.country, !!dev.fresh) : null;
  const check = risk && emailReady(c.env) ? risk : null;
  // Staff with a passkey confirm with it after the password (phishing-resistant sign-in).
  const pk = u.role !== 'student' && (await hasPasskey(c.env.DB, u.id));
  await createSession(c, u.id, dev.hash, pk ? 'passkey' : check);
  await audit(c.env.DB, { actorId: u.id, action: 'signin.ok', targetUserId: u.id, detail: { ...where, risk, passkeyStep: pk }, ip });
  if (risk === 'new-device' || risk === 'new-country') {
    await notify(c.env, u.id, { kind: 'security', title: 'New sign-in to your account', body: `${RISK_TEXT[risk]} ${where.device}${where.country ? ` in ${where.country}` : ''}. If this wasn’t you, open My account, press “This wasn’t me” and change your password.` });
  }
  if (pk) return c.redirect('/account/passkey/sign-in?next=' + encodeURIComponent(safeNext(f.next)));
  return c.redirect(check ? '/account/check-sign-in' : safeNext(f.next));
});

// ---------- Passkey sign-in (students who added one; staff use password + passkey) ----------

publicRoutes.post('/sign-in/passkey/options', async (c) => {
  const raw = toB64(crypto.getRandomValues(new Uint8Array(24)));
  setCookie(c, 'u100_pk', raw, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', path: '/sign-in/passkey', maxAge: 300 });
  return c.json(await discoverableOptions(c, 'pre:' + (await sha256Hex(raw))));
});

publicRoutes.post('/sign-in/passkey/verify', async (c) => {
  const raw = getCookie(c, 'u100_pk');
  deleteCookie(c, 'u100_pk', { path: '/sign-in/passkey' });
  let b: any = {};
  try {
    b = await c.req.json();
  } catch {}
  const ip = c.req.header('cf-connecting-ip') ?? null;
  const fail = (error: string, status = 401) => c.json({ ok: false, error }, status as 401);
  if (!raw) return fail('The request expired. Please try again.');
  const who = await finishDiscoverable(c, 'pre:' + (await sha256Hex(raw)), b.response);
  if (!who) {
    await audit(c.env.DB, { action: 'signin.passkey_failed', ip });
    return fail('That passkey wasn’t accepted.');
  }
  const u = await c.env.DB.prepare('SELECT id, email, role FROM users WHERE id = ?').bind(who.userId).first<{ id: number; email: string; role: string }>();
  // Staff sign in with their password, then the passkey (two steps).
  if (!u || u.role !== 'student') return fail('Staff accounts sign in with their password, then the passkey.', 403);
  if (await accountLocked(c.env.DB, u.email)) return fail('This account is locked for your protection until USMLE100 unlocks it. Please contact us.', 429);
  const dev = await deviceGate(c, u.id, u.role);
  if (!dev.ok) return fail(DEVICE_MSG[dev.reason], 403);
  const country = c.req.header('cf-ipcountry') ?? null;
  const risk = await signInRisk(c.env.DB, u.id, country, !!dev.fresh);
  const check = risk && emailReady(c.env) ? risk : null;
  await createSession(c, u.id, dev.hash, check);
  await c.env.DB.prepare('UPDATE sessions SET passkey_id = ? WHERE rowid = (SELECT rowid FROM sessions WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1)').bind(who.keyId, u.id).run();
  await audit(c.env.DB, { actorId: u.id, action: 'signin.passkey', targetUserId: u.id, detail: { country, risk }, ip });
  return c.json({ ok: true, next: check ? '/account/check-sign-in' : safeNext(b.next || undefined) });
});

// ---------- Password reset (one-time links made by an admin) ----------

const ResetPage = (p: { token?: string; name?: string; error?: string; invalid?: boolean; phone?: string | null }) => (
  <PublicLayout title="Reset password" user={null} plain>
    <div class="auth">
      <AuthBrand />
      <main class="auth-form">
        <h1>Choose a new password</h1>
        {p.invalid ? (
          <>
            <Flash kind="error">This reset link has expired or has already been used.</Flash>
            <p class="small">Ask us for a new link, or <a href="/sign-in">sign in</a> if you remember your password.</p>
          </>
        ) : (
          <>
            <p class="sub">For {p.name}. This link works once and expires 1 hour after it was made.</p>
            {p.error && <Flash kind="error">{p.error}</Flash>}
            <form method="post" action="/reset-password" class="stack" style="gap:14px">
              <input type="hidden" name="token" value={p.token} />
              {p.phone && <label class="field">Code we texted to {p.phone}<input type="text" name="sms_code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required /></label>}
              <PwField label="New password" name="password" autocomplete="new-password" minlength={MIN_PASSWORD} />
              <PwField label="Type it again" name="again" autocomplete="new-password" minlength={MIN_PASSWORD} />
              <span class="muted small">At least {MIN_PASSWORD} characters. A short phrase of a few words works well.</span>
              <button class="btn btn-primary btn-block" type="submit">Save new password</button>
            </form>
          </>
        )}
      </main>
    </div>
    <script dangerouslySetInnerHTML={{ __html: EYE_JS }} />
  </PublicLayout>
);

publicRoutes.get('/reset-password', async (c) => {
  // The link's secret is in the address. The site-wide Referrer-Policy (strict-origin-when-cross-origin) means
  // other sites, such as the font server, only ever see https://<site>/ and never the path or token.
  c.header('Cache-Control', 'no-store');
  const token = c.req.query('token') ?? '';
  const u = await resetTokenUser(c.env.DB, token);
  if (!u) return c.html(<ResetPage invalid />, 400);
  // Recovery uses both the email (this link) and the verified phone (a texted code), when SMS is set up (R: password resets).
  const phone = await resetPhone(c, u.id);
  if (phone) {
    const active = await c.env.DB.prepare("SELECT 1 FROM otp_codes WHERE user_id = ? AND purpose = 'reset' AND channel = 'sms' AND used_at IS NULL AND expires_at > ?").bind(u.id, Math.floor(Date.now() / 1000)).first();
    if (!active) await sendCode(c.env, u.id, 'sms', 'reset', phone);
  }
  return c.html(<ResetPage token={token} name={u.name} phone={phone ? maskPhone(phone) : null} />);
});

async function resetPhone(c: Context<AppEnv>, userId: number) {
  if (!smsReady(c.env)) return null;
  const u = await c.env.DB.prepare('SELECT phone, phone_verified_at FROM users WHERE id = ?').bind(userId).first<{ phone: string | null; phone_verified_at: string | null }>();
  return u?.phone && u.phone_verified_at ? u.phone : null;
}
const maskPhone = (p: string) => p.replace(/^(\+\d{1,3})\d+(\d{2})$/, '$1•••••$2');

// ---------- Self-service "Forgot password" (once email sending is set up) ----------

const ForgotPage = (p: { sent?: boolean; error?: string; contact?: string }) => (
  <PublicLayout title="Forgot password" user={null} plain>
    <div class="auth">
      <AuthBrand />
      <main class="auth-form">
        <h1>Forgot your password?</h1>
        {p.sent ? (
          <Flash kind="ok">If an account uses that email, we’ve sent it a link to choose a new password. It works once, for 1 hour.</Flash>
        ) : (
          <>
            <p class="sub">Enter the email you signed up with and we’ll send you a link.</p>
            {p.error && <Flash kind="error">{p.error}</Flash>}
            <form method="post" action="/forgot" class="stack" style="gap:14px">
              <label class="field">Email<input type="email" name="email" required autocomplete="email" /></label>
              <button class="btn btn-primary btn-block" type="submit">Send the link</button>
            </form>
          </>
        )}
        <p class="small" style="text-align:center"><a href="/sign-in">Back to sign in</a></p>
      </main>
    </div>
  </PublicLayout>
);

publicRoutes.get('/forgot', async (c) => (emailReady(c.env) ? c.html(<ForgotPage />) : c.redirect('/sign-in')));

publicRoutes.post('/forgot', async (c) => {
  if (!emailReady(c.env)) return c.redirect('/sign-in');
  const email = String((await c.req.parseBody()).email ?? '').trim().toLowerCase();
  const ip = c.req.header('cf-connecting-ip') ?? 'none';
  // The same answer whether or not the account exists; limited per network and per email.
  if (!(await rateHit(c.env.DB, `forgot:ip:${ip}`, 10, 3600)) || !(await rateHit(c.env.DB, `forgot:email:${email}`, 3, 3600))) return c.html(<ForgotPage sent />);
  const u = await c.env.DB.prepare("SELECT id, email FROM users WHERE email = ? AND email NOT LIKE '%.invalid'").bind(email).first<{ id: number; email: string }>();
  if (u) {
    const token = await createResetToken(c.env.DB, u.id, null);
    const link = new URL('/reset-password?token=' + token, c.env.SITE_URL || c.req.url).toString();
    await sendEmail(c.env, u.email, 'Reset your USMLE100 password', `Someone asked to reset the password for your USMLE100 account.\n\nChoose a new password here (works once, for 1 hour):\n${link}\n\nIf this wasn’t you, ignore this email: your password hasn’t changed.`);
    await audit(c.env.DB, { action: 'password.reset_requested', targetUserId: u.id, ip });
  }
  return c.html(<ForgotPage sent />);
});

publicRoutes.post('/reset-password', async (c) => {
  c.header('Cache-Control', 'no-store');
  const f = await c.req.parseBody();
  const token = String(f.token ?? '');
  const password = String(f.password ?? '');
  const u = await resetTokenUser(c.env.DB, token);
  if (!u) return c.html(<ResetPage invalid />, 400);
  const bad = await passwordProblem(password);
  if (bad) return c.html(<ResetPage token={token} name={u.name} error={bad} />, 400);
  if (password !== String(f.again ?? '')) return c.html(<ResetPage token={token} name={u.name} error="The two passwords don’t match." />, 400);
  const phone = await resetPhone(c, u.id);
  if (phone) {
    const r = await checkCode(c.env.DB, u.id, 'sms', 'reset', String(f.sms_code ?? ''));
    if (r !== 'ok') return c.html(<ResetPage token={token} name={u.name} phone={maskPhone(phone)} error={r === 'locked' ? 'Too many wrong codes. Ask for a new link.' : 'The texted code isn’t right.'} />, 400);
  }
  if (!(await consumeResetToken(c.env.DB, token, u.id))) return c.html(<ResetPage invalid />, 400);
  const { hash, salt } = await hashPassword(password);
  // New password, and every existing sign-in for this account is ended.
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').bind(hash, salt, u.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
  ]);
  // A reset link is made by an administrator, so using it also lifts a sign-in lock (R029).
  await unlockAccount(c.env.DB, u.email, null);
  const role = (await c.env.DB.prepare('SELECT role FROM users WHERE id = ?').bind(u.id).first<{ role: string }>())?.role ?? 'student';
  const dev = await deviceGate(c, u.id, role);
  if (!dev.ok) return c.html(<AuthPage mode="in" notice={'Your new password is saved. ' + DEVICE_MSG[dev.reason]} user={null} />, 403);
  const pk = role !== 'student' && (await hasPasskey(c.env.DB, u.id));
  await createSession(c, u.id, dev.hash, pk ? 'passkey' : null);
  await audit(c.env.DB, { actorId: u.id, action: 'password.reset', targetUserId: u.id, ip: c.req.header('cf-connecting-ip') ?? null });
  await notify(c.env, u.id, { kind: 'security', title: 'Password changed', body: 'Your password was reset with a recovery link and other devices were signed out. If this wasn’t you, contact USMLE100 right away.', sms: true });
  return c.redirect('/dashboard');
});

publicRoutes.post('/sign-out', async (c) => {
  await destroySession(c);
  return c.redirect('/');
});

// ---------- Enrollment and payment ----------

publicRoutes.get('/enroll', requireUser, async (c) => {
  if (c.get('enrollment')) return c.redirect('/dashboard');
  const pkgs = (await c.env.DB.prepare('SELECT * FROM packages ORDER BY sort').all<Pkg>()).results;
  const contact = (await getSettings(c.env.DB)).contact_email || undefined;
  const enrolling = await enrollingCohort(c.env.DB);
  return c.html(
    // Not enrolled yet, so "Open portal" would only lead back here: offer the parts of the portal open before enrolling.
    <PublicLayout title="Choose your program" user={c.get('user')} portalLink={{ href: '/free-lectures', label: 'Free lectures' }}>
      <main class="wrap page stack" style="gap:18px;max-width:1000px">
        <div class="page-head">
          <div class="eyebrow">Enrollment</div>
          <h1>Choose your program</h1>
          <p>Your portal unlocks as soon as payment goes through. Every package is a one-time payment.</p>
        </div>
        {c.req.query('cancelled') && <Flash kind="error">Payment was cancelled. You have not been charged.</Flash>}
        {c.req.query('closed') && <Flash kind="error">Enrollment for this cohort has closed. Please contact us about the next one.</Flash>}
        {enrolling && <section class={'card' + (enrolling.closed ? ' flash-error' : '')} style="flex-direction:row;gap:10px;align-items:center"><Icon name="calendar" size={22} /><p style="margin:0"><strong>{enrollingLine(enrolling)}</strong></p></section>}
        <div class="pkgs">
          {pkgs.map((p) => (
            <form method="post" action={`/enroll/${p.id}`} class={'card pkg' + (p.recommended ? ' rec' : '')}>
              {p.recommended ? <span class="badge">Recommended</span> : null}
              <h2>{p.name}</h2>
              <p class="desc">{p.tagline}</p>
              <div class="price"><b>{money(p.price_cents)}</b><span>one-time</span></div>
              <button class={'btn btn-block ' + (p.recommended ? 'btn-primary' : 'btn-outline')} type="submit">
                Continue to payment
              </button>
            </form>
          ))}
        </div>
        <p class="small muted">By continuing to payment you agree to the <a href="/terms" target="_blank">Terms of Service</a> and <a href="/refunds" target="_blank">Refund Policy</a>: all sales are final.</p>
        <p class="small muted">
          Not sure which fits? <a href="/programs">Compare what each includes</a>. Not ready yet? <a href="/free-lectures">Watch free lectures</a> or open <a href="/account">My account</a>.
        </p>
        <ViewingTerms />
        {contact && <RefundContact email={contact} />}
      </main>
    </PublicLayout>,
  );
});

publicRoutes.post('/enroll/:pkg', requireUser, async (c) => {
  const user = c.get('user')!;
  if (c.get('enrollment')) return c.redirect('/dashboard');
  const pkg = await c.env.DB.prepare('SELECT * FROM packages WHERE id = ?').bind(c.req.param('pkg')).first<Pkg>();
  if (!pkg) return c.text('Not found', 404);
  if (!paymentsReady(c)) return c.text('Payments are not set up yet.', 503);
  const enrolling = await enrollingCohort(c.env.DB);
  // With no cohort scheduled yet, the student is placed in the first one when payment is confirmed.
  if (enrolling?.closed) return c.redirect('/enroll?closed=1');
  // The price and the cohort shown on the page are saved with the pending enrollment; payment activates exactly these.
  const ins = await c.env.DB.prepare("INSERT INTO enrollments (user_id, package_id, status, amount_cents, cohort_id) VALUES (?, ?, 'pending', ?, ?)")
    .bind(user.id, pkg.id, pkg.price_cents, enrolling?.cohort.id ?? null)
    .run();
  const enrollmentId = Number(ins.meta.last_row_id);
  await recordAcceptance(c, user.id, `checkout:enrollment-${enrollmentId}`, CHECKOUT_TEXT);

  const siteUrl = (c.env.SITE_URL || new URL(c.req.url).origin).replace(/\/$/, '');
  if (c.env.DEV_FAKE_PAYMENTS === '1' && new URL(c.req.url).protocol === 'http:') {
    const fakeId = 'dev_' + enrollmentId;
    await c.env.DB.prepare('UPDATE enrollments SET stripe_session_id = ? WHERE id = ?').bind(fakeId, enrollmentId).run();
    await activateEnrollment(c.env.DB, fakeId, enrollmentId, pkg.price_cents);
    return c.redirect('/welcome');
  }
  if (!c.env.STRIPE_SECRET_KEY) return c.text('Payments are not set up yet.', 503);

  const session = await createCheckoutSession(c.env, {
    ref: String(enrollmentId),
    kind: 'enrollment',
    email: user.email,
    amountCents: pkg.price_cents,
    productName: pkg.name,
    successPath: '/enroll/success',
    cancelPath: '/enroll?cancelled=1',
    siteUrl,
  });
  await c.env.DB.prepare('UPDATE enrollments SET stripe_session_id = ? WHERE id = ?').bind(session.id, enrollmentId).run();
  return c.redirect(session.url, 303);
});

// ---------- The Course Book on its own ($199) ----------

const BookCheckout = (p: { user: any; owned: boolean; cancelled?: boolean; pending?: boolean; ready: boolean; legal: { terms: boolean; privacy: boolean; refunds: boolean }; contact?: string }) => (
  <PublicLayout title="USMLE100 Course Book" user={p.user} legal={p.legal}>
    <main class="wrap page stack" style="gap:18px;max-width:640px">
      <div class="page-head">
        <div class="eyebrow">Course Book</div>
        <h1>USMLE100 Course Book</h1>
        <p>A structured companion resource supporting organized review of high-yield concepts: written chapters you read online in your portal, personalized to you. It can’t be downloaded or shared.</p>
      </div>
      {p.cancelled && <Flash kind="error">Payment was cancelled. You have not been charged.</Flash>}
      {p.pending && <Flash>We haven’t received confirmation of your payment yet. If you were charged, your book unlocks as soon as Stripe confirms it — refresh in a minute.</Flash>}
      <section class="card addon tile-sky">
        <span class="p">{money(BOOK_PRICE_CENTS)} <small>one-time</small></span>
        <p>Already included with Companion, Complete and MAX.</p>
        {p.owned ? (
          <a class="btn btn-primary" href="/course-book">Open the Course Book</a>
        ) : p.ready ? (
          <form method="post" action="/buy/course-book">
            <button class="btn btn-primary btn-block" type="submit">Continue to payment</button>
          </form>
        ) : (
          <p class="small"><strong>Online payment isn’t switched on yet.</strong> Please contact us to buy the Course Book.</p>
        )}
        {(p.legal.terms || p.legal.refunds) && !p.owned && (
          <p class="small muted">By continuing to payment you agree to the {p.legal.terms && <a href="/terms" target="_blank">Terms of Service</a>}{p.legal.terms && p.legal.refunds && ' and '}{p.legal.refunds && <a href="/refunds" target="_blank">Refund Policy</a>}: all sales are final.</p>
        )}
        {p.contact && !p.owned && <RefundContact email={p.contact} />}
      </section>
    </main>
  </PublicLayout>
);

/** Refunds are decided by USMLE100 and issued by hand in Stripe; the site only tells students who to contact. */
/** Disclosed before checkout (R053 hides remaining counts in the portal until a lecture locks, so they're explained here). */
const ViewingTerms = () => (
  <p class="small muted">
    Lecture recordings stream in the portal only, with no downloads. Each lecture can be watched 3 times per enrollment, and you can ask for 1 more view; a viewing counts once you’ve watched 65% of it or 24
    hours after you press play. A viewing interrupted by a technical problem keeps its progress. Your account is for you alone and works on up to 2 registered devices.
  </p>
);

const RefundContact = (p: { email: string }) => (
  <p class="small muted">To ask for a refund, email <a href={`mailto:${p.email}?subject=${encodeURIComponent('USMLE100: refund request')}`}>{p.email}</a>.</p>
);

const legalFlags = async (db: D1Database) => {
  const s = await getSettings(db);
  return { terms: !!s.terms_text, privacy: !!s.privacy_text, refunds: !!s.refund_text };
};
const paymentsReady = (c: any) => !!c.env.STRIPE_SECRET_KEY || (c.env.DEV_FAKE_PAYMENTS === '1' && new URL(c.req.url).protocol === 'http:');

publicRoutes.get('/buy/course-book', requireUser, async (c) => {
  const user = c.get('user')!;
  const owned = await hasBook(c.env.DB, user, c.get('enrollment'));
  return c.html(<BookCheckout user={user} owned={owned} cancelled={!!c.req.query('cancelled')} pending={!!c.req.query('pending')} ready={paymentsReady(c)} legal={await legalFlags(c.env.DB)} contact={(await getSettings(c.env.DB)).contact_email || undefined} />);
});

publicRoutes.post('/buy/course-book', requireUser, async (c) => {
  const user = c.get('user')!;
  const db = c.env.DB;
  if (await hasBook(db, user, c.get('enrollment'))) return c.redirect('/course-book');
  if (!paymentsReady(c)) return c.redirect('/buy/course-book');
  const ins = await db.prepare("INSERT INTO book_purchases (user_id, amount_cents) VALUES (?, ?)").bind(user.id, BOOK_PRICE_CENTS).run();
  const purchaseId = Number(ins.meta.last_row_id);
  await recordAcceptance(c, user.id, `checkout:book-${purchaseId}`, CHECKOUT_TEXT);
  if (!c.env.STRIPE_SECRET_KEY) {
    // Local development only (DEV_FAKE_PAYMENTS on plain http): pretend Stripe confirmed the payment.
    const fakeId = 'dev_book_' + purchaseId;
    await db.prepare('UPDATE book_purchases SET stripe_session_id = ? WHERE id = ?').bind(fakeId, purchaseId).run();
    await fulfilBookPurchase(db, fakeId, purchaseId, BOOK_PRICE_CENTS);
    return c.redirect('/course-book');
  }
  const session = await createCheckoutSession(c.env, {
    ref: `book-${purchaseId}`,
    kind: 'book',
    email: user.email,
    amountCents: BOOK_PRICE_CENTS,
    productName: 'USMLE100 Course Book',
    successPath: '/buy/course-book/success',
    cancelPath: '/buy/course-book?cancelled=1',
    siteUrl: (c.env.SITE_URL || new URL(c.req.url).origin).replace(/\/$/, ''),
  });
  await db.prepare('UPDATE book_purchases SET stripe_session_id = ? WHERE id = ?').bind(session.id, purchaseId).run();
  return c.redirect(session.url, 303);
});

// Like enrollments, the webhook is the source of truth; this also asks Stripe directly in case the webhook is slow.
publicRoutes.get('/buy/course-book/success', requireUser, async (c) => {
  const user = c.get('user')!;
  const sid = c.req.query('session_id');
  if (sid && c.env.STRIPE_SECRET_KEY) {
    const own = await c.env.DB.prepare('SELECT id FROM book_purchases WHERE stripe_session_id = ? AND user_id = ?').bind(sid, user.id).first<{ id: number }>();
    const s = own ? await retrieveCheckoutSession(c.env, sid) : null;
    if (s && own && s.client_reference_id === `book-${own.id}`) await stagingLog(c.env, { source: 'return page', type: 'Course Book checkout', outcome: await fulfil(c.env.DB, s) });
  }
  return c.redirect((await hasBook(c.env.DB, user, c.get('enrollment'))) ? '/course-book' : '/buy/course-book?pending=1');
});

// The webhook is the source of truth; this page also checks Stripe directly in case the webhook is slow.
publicRoutes.get('/enroll/success', requireUser, async (c) => {
  const sid = c.req.query('session_id');
  if (sid && c.env.STRIPE_SECRET_KEY) {
    const s = await retrieveCheckoutSession(c.env, sid);
    const enr = await c.env.DB.prepare('SELECT id, user_id FROM enrollments WHERE stripe_session_id = ?').bind(sid).first<{ id: number; user_id: number }>();
    if (s && enr && enr.user_id === c.get('user')!.id && String(enr.id) === s.client_reference_id) await stagingLog(c.env, { source: 'return page', type: 'program checkout', outcome: await fulfil(c.env.DB, s) });
  }
  return c.redirect('/welcome');
});

publicRoutes.post('/stripe/webhook', async (c) => {
  if (!c.env.STRIPE_WEBHOOK_SECRET) return c.text('Webhook not configured', 503);
  const payload = await c.req.text();
  const ok = await verifyWebhook(payload, c.req.header('stripe-signature'), c.env.STRIPE_WEBHOOK_SECRET);
  if (!ok) {
    await stagingLog(c.env, { source: 'webhook', type: 'unknown', outcome: 'rejected: bad or old signature (check STRIPE_WEBHOOK_SECRET)' });
    return c.text('Bad signature', 400);
  }
  const event = JSON.parse(payload);
  let outcome = 'ignored (not an event the site uses)';
  // Access is given only for a fully paid session. Card payments arrive as checkout.session.completed;
  // delayed methods (bank debits) arrive later as async_payment_succeeded. Each purchase is fulfilled once.
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    outcome = await fulfil(c.env.DB, event.data.object);
  }
  // Refunds are issued by the owner in the Stripe Dashboard only. A full refund removes that purchase's access.
  if (event.type === 'charge.refunded') {
    outcome = await handleRefund(c.env, event.data.object);
    console.log('stripe refund', event.data.object?.id, outcome);
  }
  // Chargebacks suspend the disputed purchase at once; the owner decides on restoring it.
  if (event.type === 'charge.dispute.created' || event.type === 'charge.dispute.closed' || event.type === 'charge.dispute.funds_reinstated') {
    outcome = String(await handleDispute(c.env, event.data.object, event.type));
    console.log('stripe dispute', event.data.object?.id, outcome);
  }
  await stagingLog(c.env, { source: 'webhook', type: String(event.type), outcome });
  return c.json({ received: true });
});
