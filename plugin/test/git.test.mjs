import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortBranch, parseGitStatus, repoNameOf } from '../core/git.mjs';

test('git : statut porcelain', () => {
  assert.deepEqual(parseGitStatus('## main...origin/main [ahead 1]\n M a.js\n?? b.js\n'), { branch: 'main', changed: 2 });
  assert.deepEqual(parseGitStatus('## feat/x\n'), { branch: 'feat/x', changed: 0 });
  assert.deepEqual(parseGitStatus('## No commits yet on main\n'), { branch: 'main', changed: 0 });
  assert.deepEqual(parseGitStatus('## HEAD (no branch)\n'), { detached: true, changed: 0 });
  assert.deepEqual(parseGitStatus('## main\r\n M a.js\r\n'), { branch: 'main', changed: 1 });
  assert.equal(parseGitStatus(undefined), undefined);
});

test('nom du dépôt', () => {
  assert.equal(repoNameOf('git@github.com:octo/sonar.git', '/x'), 'sonar');
  assert.equal(repoNameOf('https://github.com/a/b-c.git', undefined), 'b-c');
  assert.equal(repoNameOf('https://github.com/a/b-c.git/', undefined), 'b-c');
  assert.equal(repoNameOf('https://github.com/a/b-c.GIT///', undefined), 'b-c');
  assert.equal(repoNameOf(undefined, 'C:\\Users\\x\\Code\\projet-a'), 'projet-a');
  assert.equal(repoNameOf(undefined, 'C:/Users/x/Code/projet-b/'), 'projet-b');
  assert.equal(repoNameOf(undefined, undefined), undefined);
});

test('pied : nom de branche raccourci', () => {
  assert.equal(shortBranch('claude/mod-pied-cache-79d924'), 'mod-pied-cache');
  assert.equal(shortBranch('fix/cache-reprise-fiche'), 'cache-reprise-fiche');
  assert.equal(shortBranch('master'), 'master');
  assert.equal(shortBranch('feat/x'), 'x');
  assert.equal(shortBranch('fix/ab-1234567890ab'), 'ab');
  assert.equal(shortBranch('fonctionnalité-très-longue-encore'), 'fonctionnalité-très…');
  assert.equal(shortBranch('abc-123'), 'abc-123'); // moins de 6 caractères d'empreinte : gardé
  assert.equal(shortBranch('deadbeef'), 'deadbeef'); // pas de tiret : rien à retirer
  assert.equal(shortBranch('fix/new-facade'), 'new-facade'); // un mot en lettres a à f, sans chiffre : gardé
  assert.equal(shortBranch('a/'), 'a');
  assert.equal(shortBranch(''), undefined);
  assert.equal(shortBranch(undefined), undefined);
  assert.equal([...shortBranch('x'.repeat(40))].length, 20);
});
