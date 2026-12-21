import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { devices, webkit } from 'playwright-core';

const origin = 'https://goodlease.test';
const email = 'location+test@example.invalid';
const password = 'Test local uniquement';
const consent = { gtmId: '', ga4Id: 'G-TEST123', metaPixelId: '123456789012345', consentVersion: 'test-v1' };
const listing = { id: 76, title: 'Sono de test', quantity: 2, bail: 150, available: true, priceByPeriod: 30, categoryId: 1 };
const screenshotDir = process.env.GOODLEASE_TEST_SCREENSHOTS;
let browser;
before(async () => { browser = await webkit.launch(); });
after(async () => { await browser?.close(); });

async function screenshot(page, name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, name + '.png') });
}

// Le navigateur charge les vrais fichiers du build. Les réponses API et les identifiants
// de mesure sont locaux au test, et toute requête vers un autre domaine est bloquée.
async function mobile(t, { height = 667, profile = {}, analytics, signedIn = false, google = false, apple = false, instagram = false } = {}) {
  const phone = devices['iPhone 13'];
  const context = await browser.newContext({
    ...phone, userAgent: phone.userAgent + (instagram ? ' Instagram' : ''),
    viewport: { width: 375, height }, deviceScaleFactor: 1, serviceWorkers: 'block',
  });
  t.after(() => context.close());
  const calls = [];
  const client = { id: 17, username: 'Membre', needsUsername: false, phone: null, birthDate: null, ...profile };
  const session = { token: 'session-locale', refreshToken: 'renouvellement-local', username: client.username, needsUsername: client.needsUsername };
  const state = { failSave: false, ignoreSave: false, expire: false, refreshPending: false, conflict: null };
  const errors = [];
  const external = [];
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(({ analytics, session, signedIn, google, apple }) => {
    if (analytics !== undefined) localStorage.setItem('goodlease:consent:v1', JSON.stringify({
      version: 'test-v1::G-TEST123:123456789012345', savedAt: Date.now(), analytics, marketing: false,
    }));
    if (signedIn && !sessionStorage.getItem('goodlease:session')) sessionStorage.setItem('goodlease:session', JSON.stringify(session));
    if (google) {
      let callback;
      window.google = { accounts: { id: {
        initialize(options) { callback = options.callback; },
        renderButton(target) {
          const button = document.createElement('button');
          button.textContent = 'Google de test'; button.onclick = () => callback({ credential: 'preuve-locale' });
          target.append(button);
        },
      } } };
    }
    if (apple) {
      sessionStorage.setItem('goodlease:publication:apple:pending', JSON.stringify({ state: 'local', challenge: 'test', expiresAt: Date.now() + 60000 }));
      sessionStorage.setItem('goodlease:publication:apple:reply', JSON.stringify({ state: 'local', code: 'code-local' }));
    }
  }, { analytics, session, signedIn, google, apple });
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) { external.push(url.hostname); return route.abort(); }
    if (!url.pathname.startsWith('/api/app/')) {
      const path = join('dist', decodeURIComponent(url.pathname));
      if (!url.pathname.endsWith('/')) return route.fulfill({ path });
      const html = await readFile(join(path, 'index.html'), 'utf8');
      const config = JSON.stringify(consent).replaceAll('"', '&quot;');
      return route.fulfill({ contentType: 'text/html', body: html.replace(/(id="goodlease-marketing-config" data-config=")[^"]*/, '$1' + config) });
    }
    const path = url.pathname.slice('/api/app/'.length);
    const method = req.method();
    const body = req.headers()['content-type']?.includes('application/json') ? req.postDataJSON() : undefined;
    calls.push({ path, method, body, query: url.searchParams, headers: req.headers() });
    const json = (value, status = 200) => route.fulfill({ status, json: value });
    if (path === 'auth/register/request') return route.fulfill({ body: 'Code envoyé' });
    if (path === 'auth/register/verify') {
      if (url.searchParams.get('code') !== '1234') return json({ message: 'Code expiré' }, 400);
      client.needsUsername = true;
      return json({ ...session, needsUsername: true });
    }
    if (['auth/login', 'auth/google/login', 'auth/apple/web/login'].includes(path)) return json({ ...session, needsUsername: client.needsUsername });
    if (path === 'auth/complete-profile') {
      if (body.username === 'Indisponible') return json({ message: 'Ce pseudo est déjà pris' }, 409);
      client.username = body.username; client.needsUsername = false;
      return json({ username: client.username, needsUsername: false });
    }
    if (path === 'client/me') {
      if (state.expire) { state.expire = false; return json({}, 401); }
      return json(client);
    }
    if (path === 'auth/refresh') {
      if (!state.refreshPending) return json({}, 401);
      client.needsUsername = true;
      return json({ ...session, token: 'session-renouvelee', refreshToken: 'nouveau-renouvellement', needsUsername: true });
    }
    if (path === 'client/17' && method === 'PUT') {
      if (state.failSave) { state.failSave = false; return json({ error: 'Numéro déjà utilisé' }, 400); }
      if (!state.ignoreSave) Object.assign(client, body);
      return json(client);
    }
    if (path === 'leases/newcommands') {
      if (state.conflict) {
        const missingFields = state.conflict; state.conflict = null;
        const message = 'Complétez votre profil pour continuer.';
        return json({ status: 'PROFILE_COMPLETION_REQUIRED', error: 'PROFILE_COMPLETION_REQUIRED:' + message, message, missingFields }, 409);
      }
      return json({ success: true, lease: { id: 85 } });
    }
    if (path === 'bookings/web/quote') return json({ rentCents: 6000, feeCents: 300, totalCents: 6300,
      depositCents: 15000, manualAcceptance: true, publishableKey: 'pk_test_example' });
    if (path === 'client/me/identity-verification') return json(state.identity || { required: false });
    if (path === 'bookings/web/prepare') {
      if (state.priceChanged) return json({ status: 'PRICE_CHANGED' }, 409);
      return json({ transactionId: 300, clientSecret: 'pi_rent_secret_fake' });
    }
    if (path === 'bookings/confirm') {
      const result = state.confirm?.shift() || 'PENDING_ACCEPTANCE';
      if (result === 'disconnect') return json({}, 502);
      return json({ transactionId: 300, status: result, depositClientSecret: 'pi_hold_secret_fake', publishableKey: 'pk_test_example' },
        result === 'DEPOSIT_FAILED' ? 402 : 200);
    }
    if (path === 'bookings/abandon') return json({ transactionId: 300, status: state.abandon || 'ABANDONED' });
    if (path === 'transactions/bookings-with-details/17') return json(state.bookings || []);
    if (path === 'bookings/web/deposit') return json(body.prepare
      ? { status: 'requires_payment_method', clientSecret: 'pi_renew_secret_fake', publishableKey: 'pk_test_example' }
      : { status: 'AUTHORIZED' });
    const currentListing = { ...listing, periodType: state.periodType || 'DAILY' };
    if (path === 'leases/76') return json(currentListing);
    if (path === 'leases') return json(url.searchParams.get('page') === '0' ? [currentListing] : []);
    if (path === 'boosts/packs') return json({ enabled: false, packs: [] });
    if (method === 'GET' || ['booking-periods', 'analytics/declared-source', 'analytics/context', 'marketing/context', 'marketing/revoke'].includes(path)) return json([]);
    return json({ message: 'Route absente des fixtures' }, 405);
  });
  return { page, state, external, calls, requests: path => calls.filter(call => call.path === path) };
}

const controlNames = locator => locator.evaluateAll(nodes => nodes.map(node => node.name));
const funnel = page => page.evaluate(() => (window.dataLayer || [])
  .filter(entry => entry[0] === 'event' && entry[1].startsWith('sign_up')).map(entry => entry[1]));
const fill = (form, name, value) => form.locator('[name="' + name + '"]').fill(value);

async function requestCode(page) {
  const form = page.locator('#register-form');
  assert.deepEqual(await controlNames(form.locator('input:visible,select:visible')), ['email', 'password']);
  await fill(form, 'email', email); await fill(form, 'password', password);
  await form.getByRole('button', { name: 'Recevoir mon code' }).click();
  await page.locator('#verify-dialog[open]').waitFor();
}

async function verify(page, code) {
  const form = page.locator('#verify-form');
  await fill(form, 'code', code); await form.getByRole('button').click();
}

async function chooseUsername(page, username, source) {
  const form = page.locator('#social-profile-dialog[open] form');
  await fill(form, 'username', username);
  if (source) await form.locator('select').selectOption(source);
  await form.getByRole('button').click();
}

async function reviewListing(page) {
  const form = page.locator('#listing-dialog[open] form');
  await fill(form, 'title', 'Sono du brouillon'); await fill(form, 'description', 'Matériel de test local');
  const next = form.locator('#wizard-next');
  await next.click();
  await fill(form, 'priceByPeriod', '25'); await fill(form, 'quantity', '2');
  const date = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  await fill(form, 'availabilityStart', date); await fill(form, 'availabilityEnd', date);
  await next.click();
  await fill(form, 'street', '1 rue de Test'); await fill(form, 'postalCode', '59000'); await fill(form, 'city', 'Lille');
  await form.locator('[name=region]').selectOption({ label: 'Hauts-de-France' });
  await form.locator('[name=photos]').setInputFiles({ name: 'sono.png', mimeType: 'image/png', buffer: await readFile('public/favicon-16.png') });
  await next.click();
  await form.locator('[data-step="4"].is-active').waitFor();
  return form;
}

test('campagne mobile, refus cookies, code, pseudo et publication du brouillon après sauvegarde confirmée', async t => {
  const { page, state, calls, requests, external } = await mobile(t, { instagram: true });
  await page.goto(origin + '/louer-son-materiel/?utm_source=instagram&utm_medium=paid_social');
  await page.getByRole('button', { name: 'Refuser', exact: true }).click();
  await page.getByRole('link', { name: 'Publier mon annonce gratuitement' }).first().click();
  assert.equal(new URL(page.url()).pathname, '/publier/');
  await page.getByRole('button', { name: 'S’inscrire' }).click();
  await screenshot(page, 'local-email');
  await page.setViewportSize({ width: 375, height: 400 });
  await page.locator('#register-form [name=password]').focus();
  const box = await page.getByRole('button', { name: 'Recevoir mon code' }).boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 400);
  await page.setViewportSize({ width: 375, height: 667 });
  await requestCode(page);
  assert.deepEqual(requests('auth/register/request')[0].body, { email, password });
  await screenshot(page, 'local-code');
  await verify(page, '0000'); await page.getByText('Code expiré', { exact: true }).waitFor();
  await verify(page, '1234');
  await page.locator('#social-profile-dialog[open]').waitFor();
  assert.equal(requests('auth/register/verify')[1].query.get('email'), email);
  await screenshot(page, 'local-pseudo');
  await chooseUsername(page, 'Indisponible');
  await page.getByText('Ce pseudo est déjà pris', { exact: true }).waitFor();
  assert.equal(requests('analytics/declared-source').length, 0);
  await chooseUsername(page, 'LoueurTest', 'instagram');
  await page.locator('#listing-dialog[open]').waitFor();
  assert.deepEqual(requests('auth/complete-profile').at(-1).body, { username: 'LoueurTest' });
  assert.deepEqual(requests('analytics/declared-source').map(call => call.body), [{ source: 'instagram' }]);
  assert.equal(requests('auth/complete-profile')[0].headers.authorization, 'Bearer session-locale');
  assert.equal(await page.locator('#listing-profile-fields').isVisible(), false);
  const form = await reviewListing(page);
  const submit = form.locator('#wizard-submit');
  if (!await form.locator('[name=phone]').isVisible()) await submit.click();
  assert.deepEqual(await controlNames(form.locator('#listing-profile-fields input:visible')), ['phone', 'birthDate']);
  await screenshot(page, 'local-publication');
  await fill(form, 'phone', '1234567'); await fill(form, 'birthDate', '1990-02-01');
  await submit.click();
  await page.waitForFunction(() => !document.querySelector('#listing-profile-fields [name=phone]').validity.valid);
  assert.equal(requests('client/17').length, 0);
  await fill(form, 'phone', '06 12 34 56 78');
  state.failSave = true;
  await submit.click(); await page.getByText('Numéro déjà utilisé', { exact: true }).waitFor();
  state.ignoreSave = true;
  await submit.click(); await page.getByText(/Votre profil reste à compléter/).waitFor();
  assert.equal(requests('leases/newcommands').length, 0);
  assert.equal(await form.locator('[name=photos]').evaluate(input => input.files[0].name), 'sono.png');
  state.ignoreSave = false;
  await submit.click();
  await page.locator('#listing-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(requests('client/17').at(-1).body, { phone: '06 12 34 56 78', birthDate: '1990-02-01' });
  assert.equal(requests('leases/newcommands').length, 1);
  assert.match(requests('leases/newcommands')[0].headers['content-type'], /^multipart\/form-data;.*boundary=/);
  assert.equal(JSON.parse(requests('leases/newcommands')[0].query.get('createLease')).titleLease, 'Sono du brouillon');
  assert.equal(requests('booking-periods').length, 1);
  assert.deepEqual(await funnel(page), []);
  assert.ok(calls.every(call => !call.headers['x-goodlease-analytics'] && !call.headers['x-goodlease-marketing']));
  assert.ok(external.every(host => !/googletagmanager|facebook\.net/.test(host)));
});

test('avec accord statistique, les trois étapes gardent la campagne Instagram', async t => {
  const { page } = await mobile(t, { analytics: true, instagram: true });
  await page.goto(origin + '/louer-son-materiel/?utm_source=instagram&utm_medium=paid_social&utm_campaign=hiver');
  await page.getByRole('link', { name: 'Publier mon annonce gratuitement' }).first().click();
  await page.getByRole('button', { name: 'S’inscrire' }).click();
  await requestCode(page);
  assert.deepEqual(await funnel(page), ['sign_up_form_opened', 'sign_up_form_started', 'sign_up_code_requested']);
  const events = await page.evaluate(() => window.dataLayer.filter(entry => entry[0] === 'event' && entry[1].startsWith('sign_up')).map(entry => entry[2]));
  for (const event of events) {
    const url = new URL(event.page_location);
    assert.equal(url.pathname, '/publier/');
    assert.equal(url.searchParams.get('utm_source'), 'instagram');
    assert.equal(url.searchParams.get('utm_campaign'), 'hiver');
    assert.equal(event.method, 'email');
    assert.ok(!JSON.stringify(event).includes(email));
  }
});

test('l’inscription e-mail depuis Ajouter sur /app/ revient à l’éditeur', async t => {
  const { page, requests } = await mobile(t, { analytics: false });
  await page.goto(origin + '/app/');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await page.getByRole('button', { name: 'Créer un compte GoodLease' }).click();
  await requestCode(page); await verify(page, '1234'); await chooseUsername(page, 'PremierLoueur');
  await page.locator('#listing-dialog[open] [data-step="1"].is-active').waitFor();
  assert.equal(await page.locator('#listing-profile-fields').isVisible(), false);
  assert.equal(requests('client/17').length, 0);
});

for (const analytics of [true, false]) {
  test('inscription directe sur petit écran, reprise du pseudo et consentement statistiques ' + analytics, async t => {
    const { page, requests } = await mobile(t, { analytics, height: 400 });
    await page.goto(origin + '/app/?inscription=1');
    const submit = page.getByRole('button', { name: 'Recevoir mon code' });
    await submit.waitFor();
    const box = await submit.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 400);
    await requestCode(page);
    assert.deepEqual(await funnel(page), analytics ? ['sign_up_form_opened', 'sign_up_form_started', 'sign_up_code_requested'] : []);
    await verify(page, '1234'); await page.locator('#social-profile-dialog[open]').waitFor();
    await page.reload();
    await page.locator('#social-profile-dialog[open]').waitFor();
    await chooseUsername(page, 'LocataireTest');
    await page.locator('#social-profile-dialog').waitFor({ state: 'hidden' });
    assert.equal(requests('analytics/declared-source').length, 0);
    const session = await page.evaluate(() => JSON.parse(sessionStorage.getItem('goodlease:session')));
    assert.equal(session.refreshToken, 'renouvellement-local');
    assert.equal(session.needsUsername, false);
    assert.equal(await page.locator('#listing-dialog').isVisible(), false);
  });
}

test('connexion existante depuis Ajouter, expiration et 409 ciblé rendent le brouillon au loueur', async t => {
  const { page, requests, state } = await mobile(t, { analytics: false, profile: { phone: '612345678', birthDate: '1990-02-01' } });
  await page.goto(origin + '/app/');
  await page.locator('.mobile-tabbar [data-action=new-listing]').click();
  async function login() {
    const form = page.locator('#auth-dialog[open] #auth-form');
    await fill(form, 'identifier', email); await fill(form, 'password', password);
    await form.getByRole('button', { name: 'Se connecter' }).click();
    await page.locator('#auth-dialog').waitFor({ state: 'hidden' });
  }
  await login();
  const form = await reviewListing(page);
  const publish = form.locator('#wizard-submit');
  state.expire = true;
  await publish.click(); await login();
  assert.equal(await publish.isVisible(), true);
  assert.equal(await form.locator('[name=title]').inputValue(), 'Sono du brouillon');
  state.conflict = ['username', 'phone'];
  await publish.click();
  await chooseUsername(page, 'PseudoCorrige');
  await page.locator('#social-profile-dialog').waitFor({ state: 'hidden' });
  assert.equal(requests('leases/newcommands').length, 1);
  assert.equal(await form.locator('[name=birthDate]').isVisible(), false);
  assert.equal(await form.locator('[name=photos]').evaluate(input => input.files.length), 1);
  await fill(form, 'phone', '0032470123456');
  await publish.click();
  await page.locator('#listing-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(requests('client/17').map(call => call.body), [{ phone: '0032470123456' }]);
  assert.equal(requests('leases/newcommands').length, 2);
  assert.equal(requests('booking-periods').length, 1);
});

for (const atLimit of ['a'.repeat(72), 'é'.repeat(36), '🔒'.repeat(18)]) {
  test('le formulaire respecte 72 octets UTF-8 pour des caractères de ' + Buffer.byteLength([...atLimit][0]) + ' octet(s)', async t => {
    const { page, requests } = await mobile(t, { analytics: false });
    await page.goto(origin + '/app/?inscription=1');
    const form = page.locator('#register-form');
    await fill(form, 'email', email); await fill(form, 'password', atLimit + 'a');
    const input = form.locator('[name=password]');
    await form.getByRole('button').click();
    assert.match(await input.evaluate(field => field.validationMessage), /72 octets/);
    assert.equal(requests('auth/register/request').length, 0);
    await fill(form, 'password', atLimit); await form.getByRole('button').click();
    await page.locator('#verify-dialog[open]').waitFor();
    assert.equal(requests('auth/register/request')[0].body.password, atLimit);
  });
}

test('un renouvellement de session peut redemander le pseudo avant la publication', async t => {
  const { page, requests, state } = await mobile(t, { signedIn: true, analytics: false, profile: { username: 'NomProvisoire', phone: '0612345678', birthDate: '1990-02-01' } });
  await page.goto(origin + '/app/?publier=1');
  const form = await reviewListing(page);
  state.expire = true; state.refreshPending = true;
  await form.locator('#wizard-submit').click();
  await page.locator('#social-profile-dialog[open]').waitFor();
  assert.equal(await page.locator('#auth-button-label').textContent(), 'Mon compte');
  assert.equal(requests('leases/newcommands').length, 0);
  await chooseUsername(page, 'LoueurRenouvele');
  assert.equal(requests('auth/complete-profile')[0].headers.authorization, 'Bearer session-renouvelee');
  await form.locator('#wizard-submit').click();
  await page.locator('#listing-dialog').waitFor({ state: 'hidden' });
  assert.equal(requests('client/17').length, 0);
  assert.equal(requests('leases/newcommands').length, 1);
});

for (const provider of ['google', 'apple']) {
  test('la connexion ' + provider + ' avec pseudo à choisir reprend la publication', async t => {
    const { page, requests } = await mobile(t, { analytics: false, profile: { needsUsername: true }, [provider]: true });
    await page.goto(origin + '/publier/');
    if (provider === 'google') {
      await page.locator('#publish-google-consent').click();
      assert.equal(requests('auth/google/login').length, 0);
      await page.locator('#publish-terms').check();
      await page.getByRole('button', { name: 'Google de test' }).click();
    }
    await chooseUsername(page, 'LoueurSocial');
    await page.locator('#listing-dialog[open]').waitFor();
    assert.equal(requests(provider === 'google' ? 'auth/google/login' : 'auth/apple/web/login').length, 1);
    assert.equal(requests('auth/register/request').length, 0);
    assert.equal(await page.locator('#listing-profile-fields').isVisible(), false);
  });
}

test('un tarif mensuel ne propose jamais une facturation à la journée', async t => {
  const { page, state, requests } = await mobile(t, { analytics: false });
  state.periodType = 'MONTHLY';
  await page.goto(origin + '/app/?open=annonce&id=76');
  await page.locator('#detail-dialog[open] [data-open-native]').waitFor();
  assert.equal(await page.locator('#detail-dialog [data-action=book]').count(), 0);
  assert.match(await page.locator('.detail-book').textContent(), /mois/);
  assert.equal(requests('bookings/web/prepare').length, 0);
});

test('la connexion précède la réservation, sans tentative de paiement anonyme', async t => {
  const { page, requests, calls } = await mobile(t, { analytics: false });
  await openDates(page);
  await page.locator('#auth-dialog[open]').waitFor();
  assert.equal(requests('client/me').length, 0);
  assert.deepEqual(calls.filter(call => call.method !== 'GET'), []);
});

async function openDates(page) {
  await page.goto(origin + '/app/?open=annonce&id=76');
  await page.locator('#detail-dialog[open]').waitFor();
  await screenshot(page, 'fiche-reservation');
  await page.locator('#detail-dialog [data-action=book]').click();
  const form = page.locator('#booking-form');
  const date = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  await fill(form, 'from', date); await fill(form, 'to', date);
  await fill(form, 'quantity', '2');
  await screenshot(page, 'dates-reservation');
  await page.locator('#booking-submit').click();
}
async function checkout(t, options = {}) {
  const app = await mobile(t, { analytics: true, signedIn: true, profile: { birthDate: '1990-02-01' }, ...options });
  await app.page.addInitScript(() => {
    window.bank = [];
    window.Stripe = () => ({
      elements() { return { create() {
        const events = {};
        return {
          on(name, callback) { events[name] = callback; },
          mount(el) { el.textContent = 'Carte de test'; events.change({ complete: true }); },
          destroy() { document.querySelector('#booking-card').textContent = ''; },
        };
      } }; },
      async confirmCardPayment(secret) {
        window.bank.push(secret);
        if (window.refused) return { error: { type: 'card_error' } };
        return { paymentIntent: { status: 'requires_capture' } };
      },
      async handleNextAction({ clientSecret }) {
        window.bank.push(clientSecret);
        if (window.depositChallengeError) return { error: { type: 'invalid_request_error' } };
        return { paymentIntent: { status: 'requires_capture' } };
      },
    });
  });
  return app;
}
const events = page => page.evaluate(() => (window.dataLayer || [])
  .filter(entry => entry[0] === 'event' && entry[1].startsWith('booking_')).map(entry => [entry[1], entry[2]]));
async function authorize(page) {
  await page.locator('#booking-payment [name=terms]').check();
  await page.locator('#booking-submit').click();
}
test('réservation web après connexion, profil, identité, carte et 3DS caution', async t => {
  const { page, requests, state, calls } = await checkout(t, { signedIn: false, profile: { birthDate: null } });
  state.identity = { required: true, verificationUrl: 'https://verify.stripe.com/start/test' };
  state.confirm = ['DEPOSIT_REQUIRES_ACTION', 'PENDING_ACCEPTANCE'];
  await openDates(page);
  const auth = page.locator('#auth-dialog[open] #auth-form');
  await fill(auth, 'identifier', email); await fill(auth, 'password', password);
  await auth.getByRole('button', { name: 'Se connecter' }).click();
  await fill(page.locator('#booking-form'), 'birthDate', '1993-03-24');
  await page.locator('#booking-submit').click();
  await page.locator('#booking-identity').waitFor();
  assert.equal(requests('bookings/web/prepare').length, 0);
  assert.deepEqual(requests('client/17')[0].body, { birthDate: '1993-03-24' });
  state.identity = { required: false };
  await page.locator('#booking-submit').click();
  await page.locator('#booking-card').waitFor();
  assert.match(await page.locator('#booking-summary').textContent(), /63,00/);
  assert.match(await page.locator('#booking-summary').textContent(), /150,00/);
  await screenshot(page, 'reservation');
  await authorize(page);
  await page.getByRole('heading', { name: 'Demande envoyée' }).waitFor();
  assert.equal(requests('bookings/web/prepare').length, 1);
  assert.equal(requests('bookings/confirm').length, 2);
  assert.deepEqual(await page.evaluate(() => window.bank), ['pi_rent_secret_fake', 'pi_hold_secret_fake']);
  assert.deepEqual(requests('bookings/web/prepare')[0].body, {
    ...requests('bookings/web/quote')[0].body, expectedTotalCents: 6300, expectedDepositCents: 15000, manualAcceptance: true,
  });
  assert.equal(requests('bookings/web/quote')[0].body.requestedQuantity, 2);
  const data = await events(page);
  assert.equal(new Set(data.map(([, p]) => p.attempt_id)).size, 1);
  assert.equal(data.at(-1)[1].reason, 'awaiting_owner');
  assert.equal(data.filter(([name]) => name === 'booking_abandoned').length, 0);
  assert.ok(calls.filter(call => call.path.startsWith('bookings/')).every(call => call.headers.authorization === 'Bearer session-locale'));
  assert.doesNotMatch(JSON.stringify(data), /secret|1993|example.invalid/);
});

test('la perte de la réponse confirme à nouveau la même transaction sans second paiement', async t => {
  const { page, state, requests } = await checkout(t, { analytics: false });
  state.confirm = ['disconnect', 'BOOKED'];
  await openDates(page); await authorize(page);
  await page.getByRole('button', { name: 'Vérifier le statut' }).click();
  await page.getByRole('heading', { name: 'Réservation confirmée' }).waitFor();
  assert.equal(requests('bookings/web/prepare').length, 1);
  assert.deepEqual(requests('bookings/confirm').map(call => call.body.transactionId), [300, 300]);
  assert.deepEqual(await events(page), []);
});

test('le changement de devis arrête le paiement avant la confirmation bancaire', async t => {
  const { page, state } = await checkout(t);
  state.priceChanged = true;
  await openDates(page); await authorize(page);
  await page.locator('#booking-notice').filter({ hasText: 'nouveau devis' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.bank), []);
  await page.locator('#booking-dialog [data-close]').click();
  await page.waitForFunction(() => window.dataLayer.some(e => e[1] === 'booking_abandoned'));
  assert.equal((await events(page)).filter(([name]) => name === 'booking_abandoned').length, 1);
});

test('caution refusée, abandon confirmé sans fausse réservation', async t => {
  const { page, state, requests } = await checkout(t);
  state.confirm = ['DEPOSIT_FAILED'];
  await openDates(page); await authorize(page);
  await page.getByRole('heading', { name: 'Tentative annulée' }).waitFor();
  assert.equal(requests('bookings/abandon').length, 1);
  assert.equal((await events(page)).filter(([name]) => name === 'booking_result').length, 0);
  assert.equal((await events(page)).at(-1)[1].reason, 'declined');
});

for (const status of ['DEPOSIT_FAILED', 'DEPOSIT_REQUIRES_ACTION']) {
  test('après erreur 3DS, la caution est revérifiée une fois sans nouveau défi · ' + status, async t => {
    const { page, state, requests } = await checkout(t);
    state.confirm = ['DEPOSIT_REQUIRES_ACTION', status];
    await openDates(page);
    await page.evaluate(() => { window.depositChallengeError = true; });
    await authorize(page);
    const failed = status === 'DEPOSIT_FAILED';
    await page.getByRole('heading', { name: failed ? 'Tentative annulée' : 'Vérification en cours' }).waitFor();
    assert.equal(requests('bookings/web/prepare').length, 1);
    assert.equal(requests('bookings/confirm').length, 2);
    assert.equal(requests('bookings/abandon').length, failed ? 1 : 0);
    assert.deepEqual(await page.evaluate(() => window.bank), ['pi_rent_secret_fake', 'pi_hold_secret_fake']);
    const exits = (await events(page)).filter(([name]) => name === 'booking_abandoned');
    assert.deepEqual(exits.map(([, p]) => [p.booking_step, p.reason]), failed ? [['deposit', 'declined']] : []);
  });
}

test('Mes locations permet de renouveler une caution sans recréer de loyer', async t => {
  const { page, state, requests } = await checkout(t);
  state.bookings = [{ transactionId: 301, transactionStatus: 'PENDING_VALIDATION', depositAmount: 125, depositStatus: 'EXPIRED' }];
  await page.goto(origin + '/app/#reservations');
  await page.getByRole('button', { name: 'Renouveler la caution' }).click();
  await authorize(page);
  await page.getByRole('heading', { name: 'Caution autorisée' }).waitFor();
  assert.deepEqual(requests('bookings/web/deposit').map(call => call.body),
    [true, false].map(prepare => ({ transactionId: 301, expectedDepositCents: 12500, prepare })));
  assert.equal(requests('bookings/web/prepare').length, 0);
});

test('une demande déjà transmise au loueur reste en attente lors d’un abandon concurrent', async t => {
  const { page, state, requests } = await checkout(t, { analytics: false });
  state.abandon = 'PENDING_ACCEPTANCE';
  await openDates(page);
  await page.evaluate(() => { window.refused = true; });
  await authorize(page);
  await page.getByRole('heading', { name: 'Demande envoyée' }).waitFor();
  assert.equal(requests('bookings/abandon').length, 1);
  assert.equal(requests('bookings/confirm').length, 0);
});

test('la reprise de la caution depuis Mes locations ne débite jamais un deuxième loyer', async t => {
  const { page, state, requests } = await checkout(t, { analytics: false });
  state.bookings = [{ transactionId: 300, transactionStatus: 'PENDING_PAYMENT', depositAmount: 125, depositStatus: 'PENDING' }];
  state.confirm = ['DEPOSIT_REQUIRES_ACTION', 'BOOKED'];
  await page.goto(origin + '/app/#reservations');
  await page.getByRole('button', { name: 'Vérifier le paiement' }).click();
  await page.getByRole('button', { name: 'Vérifier le statut' }).click();
  await page.getByRole('heading', { name: 'Réservation confirmée' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.bank), ['pi_hold_secret_fake']);
  assert.equal(requests('bookings/web/prepare').length, 0);
});
