import assert from 'node:assert/strict';
import AxeBuilder from '@axe-core/playwright';
import { chromium } from 'playwright';

const baseUrl = new URL(process.argv[2] ?? 'http://127.0.0.1:3210');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(baseUrl.hostname)) {
  throw new Error('Start a local MacroMesh server to run the launch accessibility audit.');
}
const browser = await chromium.launch({
  executablePath: process.argv[3],
});
let issues = 0;
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  for (const route of ['/', '/logger', '/history', '/profile', '/privacy', '/terms', '/support']) {
    const response = await page.goto(new URL(route, baseUrl).href, { waitUntil: 'networkidle' });
    assert.equal(response?.status(), 200, route);
    assert.equal(new URL(page.url()).pathname, route, 'Unexpected redirect for ' + route);
    assert.equal(await page.getByText('We hit a loading issue', { exact: true }).count(), 0, route);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    const scriptBytes = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter((resource) => /\/static\/chunks\/.*\.js(?:\?|$)/.test(resource.name))
      .reduce((bytes, script) => bytes + script.encodedBodySize, 0));
    const serious = violations.filter(({ impact }) => impact === 'critical' || impact === 'serious');
    const criticalCount = serious.reduce((count, issue) => count + issue.nodes.length, 0);
    issues += criticalCount;
    console.log(route + ' ' + criticalCount + ' serious or critical violations, ' + scriptBytes + ' JS bytes');
    for (const { id, nodes } of serious) {
      for (const { target, failureSummary } of nodes) console.log(id, target.join(' '), failureSummary);
    }
  }
  await page.goto(baseUrl.href, { waitUntil: 'networkidle' });
  const opener = page.getByRole('button', { name: 'Copy yesterday' });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Copy yesterday' });
  await dialog.waitFor();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    assert(await page.evaluate(() => document.activeElement === document.body
      || Boolean(document.activeElement?.closest('dialog[open]'))));
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert(await opener.evaluate((button) => button === document.activeElement));
  console.log('Keyboard dialog: Enter opens, Tab stays inside, Escape restores focus.');

  const item = { food_name: 'Cooked eggs', quantity: 2, unit: 'eggs', calories: 144, protein: 12, carbs: 1,
    fat: 10, fiber: 0, sugar: 0, sodium: 130, is_trusted: true, source_type: 'GENERIC_REFERENCE', confidence_label: 'Matched' };
  await page.route('**/api/meal-assistant', (route) => route.fulfill({ json: {
    intent: 'new_food_item', assistant_reply: 'Review these eggs before saving.', clarification_question: null,
    meal: { items: [item], confidence_score: 0.9 },
    next_state: { currentMealItems: [item], mealType: 'breakfast', currentMealText: 'two eggs', saved: false },
  } }));
  const keys = [];
  await page.route('**/api/meals', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    keys.push(route.request().postDataJSON().idempotency_key);
    if (keys.length === 1) await route.abort('connectionreset');
    else await route.fulfill({ json: { ok: true } });
  });
  await page.goto(new URL('/logger', baseUrl).href, { waitUntil: 'networkidle' });
  const composer = page.getByPlaceholder('Tell me what you ate');
  await composer.pressSequentially('two eggs');
  await composer.press('Enter');
  const save = page.getByRole('button', { name: 'Save it', exact: true });
  await save.press('Enter');
  await page.getByText('The connection dropped. Try again in a moment.').waitFor();
  assert(await page.getByText('Cooked eggs', { exact: true }).isVisible());
  await page.getByRole('button', { name: 'Retry', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Saved', exact: true }).waitFor();
  assert.equal(keys.length, 2);
  assert(keys[0] && keys[0] === keys[1]);
  console.log('Keyboard logger: sent a meal, retained its review after a failed save, and retried with the original save ID.');
} finally {
  await browser.close();
}
if (issues) process.exitCode = 1;
