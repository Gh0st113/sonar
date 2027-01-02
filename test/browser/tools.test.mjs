// "Tools shown", "When the page opens" and "Read Antigravity", in the Settings menu, in a real browser.
import '../dashboard/clean-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { visit, waitForData, WAYS } from './open-dashboard.mjs';
import {
  browser, chooseTool, clean, data, isPressed, LOCAL_FILE, LOCAL_SERVER, openSettings, root, summary, visibleTexts,
} from './shared.mjs';
import {
  addReply, breakConfig, deleteConversation, prepareOnlyAntigravity, prepareSmallData,
} from './small-data.mjs';

const CLAUDE = 'Du 10 déc. au 17 déc. : 37 $.', ANTIGRAVITY = 'Le 17 déc. : 17 $.'; // see dashboard.test.mjs
const CLAUDE_FIRST = ['Claude Code', 'Antigravity'], ANTIGRAVITY_FIRST = CLAUDE_FIRST.toReversed();

const reload = async page => {
  await page.reload();
  await waitForData(page);
};
const selector = page => visibleTexts(page.locator('[data-sources] button'));
const row = (page, tool) => page.locator(`[data-outils-liste] [data-outil="${tool}"]`);
const checkbox = (page, tool) => row(page, tool).locator('input');
const arrow = (page, tool, name) => row(page, tool).getByText(name);
/** Each tool in "Tools shown": its name, whether it is checked, and "locked" when it cannot be unchecked. */
const toolList = page => page.locator('[data-outils-liste] li').evaluateAll(rows => rows.map(li => {
  const box = li.querySelector('input');
  return [li.querySelector('label').innerText.trim(), box.checked, ...(box.disabled ? ['locked'] : [])].join(' ');
}));
const opening = page => page.locator('[data-ouverture-ligne] button').filter({ visible: true }).evaluateAll(buttons => (
  buttons.map(b => `${b.innerText.replace(/\s+/g, ' ').trim()} ${b.getAttribute('aria-pressed')}`)
));
const chooseOpening = (page, value) => page.locator(`[data-ouverture="${value}"]`).click();

for (const [way, start] of Object.entries(WAYS)) {
  test(`tools shown, their order, and the tool the page opens on: ${way}`, () => (
    visit(browser, start, data, async page => {
      await openSettings(page);
      assert.deepEqual(await toolList(page), ['Claude Code true', 'Antigravity true']);
      assert.deepEqual(await selector(page), CLAUDE_FIRST);

      // Without Antigravity: nothing left to choose
      await checkbox(page, 'antigravity').click();
      const expectClaudeAlone = async () => {
        assert.deepEqual(await toolList(page), ['Claude Code true locked', 'Antigravity false']);
        assert.deepEqual([await selector(page), await opening(page), await summary(page)], [[], [], CLAUDE]);
      };
      await expectClaudeAlone();
      await reload(page);
      await openSettings(page);
      await expectClaudeAlone();
      await checkbox(page, 'antigravity').click();
      assert.deepEqual(await selector(page), CLAUDE_FIRST);

      // Without the tool on screen: the page moves to the other one
      await checkbox(page, 'claude').click();
      const expectAntigravityAlone = async () => {
        assert.deepEqual(await toolList(page), ['Claude Code false', 'Antigravity true locked']);
        assert.deepEqual([await selector(page), await summary(page)], [[], ANTIGRAVITY]);
      };
      await expectAntigravityAlone();
      await reload(page);
      await openSettings(page);
      await expectAntigravityAlone();
      await checkbox(page, 'claude').click();
      assert.deepEqual([await selector(page), await summary(page)], [CLAUDE_FIRST, ANTIGRAVITY]);

      // Order: an arrow at the end of the list does nothing
      await arrow(page, 'claude', '↑').click({ force: true });
      await arrow(page, 'antigravity', '↓').click({ force: true });
      assert.deepEqual(await selector(page), CLAUDE_FIRST);
      await arrow(page, 'antigravity', '↑').click();
      assert.deepEqual(await selector(page), ANTIGRAVITY_FIRST);
      assert.deepEqual(await toolList(page), ['Antigravity true', 'Claude Code true']);
      assert.deepEqual(await opening(page), ['Dernier consulté true', 'Toujours Antigravity false']);
      await arrow(page, 'antigravity', '↓').click();
      assert.deepEqual(await selector(page), CLAUDE_FIRST);
      assert.deepEqual(await opening(page), ['Dernier consulté true', 'Toujours Claude Code false']);

      // Last tool viewed
      for (const [tool, text] of [['claude', CLAUDE], ['antigravity', ANTIGRAVITY]]) {
        await chooseTool(page, tool);
        await reload(page);
        assert.deepEqual([await summary(page), await isPressed(page, tool)], [text, 'true']);
      }
      // Always the first one, whatever was viewed last
      await openSettings(page);
      await chooseOpening(page, 'premier');
      assert.deepEqual(await opening(page), ['Dernier consulté false', 'Toujours Claude Code true']);
      assert.equal(await summary(page), ANTIGRAVITY); // only when the page opens
      await reload(page);
      assert.equal(await summary(page), CLAUDE);
      await openSettings(page);
      await arrow(page, 'claude', '↓').click();
      await reload(page);
      assert.deepEqual([await summary(page), await selector(page)], [ANTIGRAVITY, ANTIGRAVITY_FIRST]);
      // Back to the last one: Antigravity is on screen, even if Claude Code was the last one clicked
      await chooseTool(page, 'claude');
      await reload(page);
      assert.equal(await summary(page), ANTIGRAVITY);
      await openSettings(page);
      await chooseOpening(page, 'dernier');
      await reload(page);
      assert.equal(await summary(page), ANTIGRAVITY);
    })
  ));
}

const yes = page => page.locator('[data-lire="1"]');
const no = page => page.locator('[data-lire="0"]');
/** "Read Antigravity": state of both buttons, then every text and button under them. */
const reading = async page => [
  ...await page.locator('[data-lire]').filter({ visible: true }).evaluateAll(buttons => buttons.map(b => [
    b.innerText.trim(), b.getAttribute('aria-pressed') === 'true' ? 'on' : 'off',
    ...(b.getAttribute('aria-disabled') === 'true' ? ['blocked'] : []),
  ].join(' '))),
  ...(await visibleTexts(page.locator('#lecture-textes p, .cc-lecture-choix button'))),
];
const HELP = 'Compte ses jetons à partir de ses journaux, jamais le contenu des conversations.';
const LOCKED = 'Fixé par « config.local.json ». Pour choisir ici, retirez-y la clé « antigravity », rechargez la page, '
  + 'puis choisissez Oui ou Non avant d\'actualiser.';
const ONLY_TOOL = 'Claude Code n\'a aucune donnée ici : arrêter laisserait le tableau de bord vide.';
const UNREADABLE = '« config.local.json » est illisible : corrigez-le, puis rechargez la page.';
const CONFIRM = 'Arrêter de lire Antigravity ? Sa vue disparaît du tableau de bord. L\'historique déjà lu est gardé et '
  + 'revient si vous rallumez. Une conversation supprimée entre-temps y manquerait.';
const OFF = ['Non on', 'Oui off', HELP], ON = ['Non off', 'Oui on', HELP];
const ASKING = ['Non off blocked', 'Oui on blocked', CONFIRM, 'Arrêter la lecture', 'Annuler'];
/** Waits until the update started by a click is over and went well. */
async function updated(page) {
  await page.locator('[data-maj-prog]').filter({ visible: true }).waitFor();
  await page.locator('[data-maj-etat="ok"]').filter({ visible: true }).waitFor();
  await page.locator('[data-maj]:enabled').first().waitFor();
  assert.match(clean(await page.locator('[data-maj-detail]').innerText()), /CONTRÔLES : OK$/);
}

test('Read Antigravity: not in the local file', () => visit(browser, LOCAL_FILE, data, async page => {
  await openSettings(page);
  assert.deepEqual(await reading(page), []);
}));

test('Read Antigravity: on, then off after a confirmation, then on again', async () => {
  const own = prepareSmallData(join(root, 'choice'), { config: {} });
  await visit(browser, LOCAL_SERVER, own, async page => {
    const expectClaudeOnly = async () => {
      assert.deepEqual(await reading(page), OFF);
      assert.deepEqual(await toolList(page), ['Claude Code true locked']);
      assert.deepEqual([await selector(page), await summary(page)], [[], CLAUDE]);
    };
    await openSettings(page);
    await expectClaudeOnly();
    await no(page).click(); // already chosen: nothing to confirm
    assert.deepEqual(await reading(page), OFF);

    await yes(page).click();
    await updated(page);
    assert.deepEqual(await reading(page), ON);
    assert.deepEqual([await selector(page), await summary(page)], [CLAUDE_FIRST, CLAUDE]);
    await chooseTool(page, 'antigravity');
    assert.equal(await summary(page), ANTIGRAVITY);

    await openSettings(page);
    await no(page).click();
    assert.deepEqual(await reading(page), ASKING);
    await page.locator('[data-lecture-annuler]').click();
    assert.deepEqual(await reading(page), ON);
    await reload(page); // nothing was saved
    await openSettings(page);
    assert.deepEqual([await reading(page), await summary(page)], [ON, ANTIGRAVITY]);

    await no(page).click();
    await page.locator('[data-lecture-arreter]').click();
    await updated(page);
    await expectClaudeOnly(); // the tool on screen is gone
    await reload(page);
    await openSettings(page);
    await expectClaudeOnly();

    // What was already read comes back, even if the conversation was deleted meanwhile
    deleteConversation(own.home);
    await yes(page).click();
    await updated(page);
    await chooseTool(page, 'antigravity');
    assert.equal(await summary(page), ANTIGRAVITY);
  });
});

test('Read Antigravity: says why it cannot be changed', async () => {
  const own = prepareSmallData(join(root, 'locked'));
  await visit(browser, LOCAL_SERVER, own, async page => {
    await openSettings(page);
    const blocked = ['Non off blocked', 'Oui on blocked', LOCKED];
    assert.deepEqual(await reading(page), blocked);
    addReply(own.home); // an update would show it
    await no(page).click({ force: true });
    assert.deepEqual([await reading(page), await summary(page)], [blocked, CLAUDE]);
    assert.deepEqual(await visibleTexts(page.locator('[data-maj-etat]')), []);

    breakConfig(own.home);
    await reload(page);
    await openSettings(page);
    assert.deepEqual(await reading(page), ['Non off blocked', 'Oui off blocked', UNREADABLE]);
  });

  const alone = prepareOnlyAntigravity(join(root, 'alone'));
  await visit(browser, LOCAL_SERVER, alone, async page => {
    await openSettings(page);
    await yes(page).click();
    await updated(page);
    const blocked = ['Non off blocked', 'Oui on', ONLY_TOOL];
    assert.deepEqual(await reading(page), blocked);
    await no(page).click({ force: true });
    assert.deepEqual(await reading(page), blocked);
    await reload(page); // opens on the only tool with replies
    assert.equal(await summary(page), ANTIGRAVITY);
  });
});
