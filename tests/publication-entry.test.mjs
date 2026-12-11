import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'parse5';

const all = (node) => [node, ...(node.childNodes || []).flatMap(all)];
const attr = (node, name) => node.attrs?.find((field) => field.name === name)?.value;
const label = (node) => node.value || (node.childNodes || []).map(label).join('');

test('les deux boutons de la page Meta ouvrent le même lien de publication et son écran web', async () => {
  const lenders = all(parse(await readFile('dist/louer-son-materiel/index.html', 'utf8')));
  const ctas = lenders.filter((node) => node.tagName === 'a' && label(node).trim() === 'Publier mon annonce gratuitement');
  assert.deepEqual(ctas.map((node) => attr(node, 'href')), ['/publier/', '/publier/']);
  const page = all(parse(await readFile('dist/publier/index.html', 'utf8')));
  assert.ok(page.some((node) => node.tagName === 'meta' && attr(node, 'name') === 'robots' && attr(node, 'content').includes('noindex')));
  const auth = page.find((node) => attr(node, 'id') === 'auth-dialog');
  const controls = all(auth).map((node) => attr(node, 'id'));
  for (const id of ['publish-open-app', 'publish-apple', 'google-signin-button', 'auth-form', 'publish-ios-store', 'publish-android-store']) {
    assert.ok(controls.includes(id), id);
  }
});

test('la publication reste sur le web et les partages historiques restent associés à l’app iOS', async () => {
  const aasa = JSON.parse(await readFile('dist/.well-known/apple-app-site-association', 'utf8'));
  const app = aasa.applinks.details.find((entry) => entry.appIDs.includes('53A3WSX234.com.goodlease.app'));
  const paths = app.components.filter(rule => !rule.exclude).map(rule => rule['/']);
  assert.deepEqual(new Set(paths), new Set(['/annonce/*', '/profil/*']));
});

for (const route of ['publier', 'app']) {
  test('/' + route + '/ répartit les données entre inscription, pseudo et publication', async () => {
    const page = all(parse(await readFile('dist/' + route + '/index.html', 'utf8')));
    const controls = (id) => all(page.find(node => attr(node, 'id') === id))
      .filter(node => node.tagName === 'input' || node.tagName === 'select');
    assert.deepEqual(controls('register-form').map(node => [attr(node, 'name'), attr(node, 'autocomplete')]),
      [['email', 'email'], ['password', 'new-password']]);
    assert.deepEqual(controls('verify-form').map(node => attr(node, 'autocomplete')), ['one-time-code']);
    assert.deepEqual(controls('social-profile-form').map(node => [attr(node, 'name'), attr(node, 'required')]),
      [['username', ''], ['declaredSource', undefined]]);
    assert.deepEqual(controls('listing-profile-fields').map(node => [attr(node, 'name'), attr(node, 'disabled')]),
      [['phone', ''], ['birthDate', '']]);
  });
}

test('le choix explicite de l’app réunit l’aide pour publier et les deux fiches officielles', async () => {
  const page = all(parse(await readFile('dist/publier/index.html', 'utf8')));
  const native = all(page.find(node => attr(node, 'id') === 'publish-native'));
  const open = native.find(node => attr(node, 'id') === 'publish-open-app');
  assert.equal(attr(open, 'href'), 'goodlease://publier');
  const hint = native.find(node => attr(node, 'id') === attr(open, 'aria-describedby'));
  assert.equal(label(hint).trim(), 'Si l’app s’ouvre sur l’accueil, touchez + pour publier.');
  const store = id => new URL(attr(native.find(node => attr(node, 'id') === id), 'href'));
  const apple = store('publish-ios-store');
  assert.equal(apple.origin, 'https://apps.apple.com');
  assert.match(apple.pathname, /\/id6758953661\/?$/);
  const play = store('publish-android-store');
  assert.equal(play.origin + play.pathname, 'https://play.google.com/store/apps/details');
  assert.equal(play.searchParams.get('id'), 'com.goodlease.app');
});
