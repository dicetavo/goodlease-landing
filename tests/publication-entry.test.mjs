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
  const aasa = JSON.parse(await readFile('dist/.well-known/apple-app-site-association', 'utf8'));
  const app = aasa.applinks.details.find((entry) => entry.appIDs.includes('53A3WSX234.com.goodlease.app'));
  const paths = app.components.map((entry) => entry['/']);
  for (const path of ['/annonce/*', '/profil/*', '/publier', '/publier/']) assert.ok(paths.includes(path));
  assert.ok(!paths.includes('/publier*'));
});
