// Messages the way people text them. real-users.txt holds hand-written conversations with the foods and
// calories a person would accept. Every food conversation is sent a second time with a thumb typo in it.
import { readFileSync } from 'node:fs';

const NEIGHBORS = {
  a: 's', b: 'v', c: 'x', d: 'f', e: 'r', f: 'g', g: 'h', h: 'j', i: 'o', j: 'k', k: 'l', l: 'k', m: 'n',
  n: 'm', o: 'i', p: 'o', q: 'w', r: 't', s: 'd', t: 'y', u: 'i', v: 'b', w: 'e', x: 'c', y: 'u', z: 'x',
};
// Words whose misspelling is a different request, or that a person rarely gets wrong.
const KEEP = /^(actually|remove|delete|start|scrambled|double|quarter|large|small|medium|grande|about|maybe|these|three|didnt|ounce|cups?|slices?|grams?|pieces?|with|without|breakfast|lunch|dinner)$/i;

function random(seed) {
  let value = seed;
  return () => {
    value = (value * 1664525 + 1013904223) % 4294967296;
    return value / 4294967296;
  };
}

/** One slip in one word of five or more letters. The first letter stays, as it usually does. */
export function typo(text, seed) {
  const next = random(seed);
  const words = text.split(' ');
  const choices = words.map((word, index) => ({ word, index })).filter(({ word }) => /^[a-z]{5,}$/i.test(word) && !KEEP.test(word));
  if (!choices.length) return null;
  const { word, index } = choices[Math.floor(next() * choices.length)];
  const at = 1 + Math.floor(next() * (word.length - 2));
  const slips = [
    word.slice(0, at) + word.slice(at + 1),
    word.slice(0, at) + word[at] + word.slice(at),
    word.slice(0, at) + word[at + 1] + word[at] + word.slice(at + 2),
    word.slice(0, at) + (NEIGHBORS[word[at].toLowerCase()] ?? word[at]) + word.slice(at + 1),
  ].filter((slip) => slip !== word);
  words[index] = slips[Math.floor(next() * slips.length)];
  return words.join(' ');
}

function readFoods(wanted) {
  return wanted.split(' ; ').map((food) => {
    const [, re, lo, hi] = food.trim().match(/^(.+) (\d+)-(\d+)$/);
    return { re, lo: Number(lo), hi: Number(hi) };
  });
}

function readCases(file, letter) {
  const cases = [];
  let group = '';
  for (const line of readFileSync(new URL(file, import.meta.url), 'utf8').split('\n')) {
    if (line.startsWith('## ')) group = line.slice(3);
    if (!line.trim() || line.startsWith('#')) continue;
    const bar = line.indexOf(' | ');
    const turns = line.slice(0, bar).split(' >> ').map((text) => ({ text }));
    const wanted = line.slice(bar + 3).trim();
    const mode = ['none', 'ask'].includes(wanted) ? wanted : 'foods';
    // "a OR b": one row for the dish and a row per part are both fair answers.
    const answers = mode === 'foods' ? wanted.split(' OR ').map(readFoods) : [[]];
    cases.push({ id: `${letter}${String(cases.length + 1).padStart(3, '0')}`, group, turns, mode, expect: answers[0], others: answers.slice(1) });
  }
  return cases;
}

/** 1,000 messages no fix was tuned on. This is the score that counts. */
export function loadFreshUsers() {
  const cases = readCases('./real-users-fresh.txt', 'F');
  return cases.map((_, index) => cases[(index * 11) % cases.length]);
}

/** Its one real-AI run was 2026-12-23. Fixes were tuned on it since, so it is a regression set now. */
export function loadSealedUsers() {
  const cases = readCases('./real-users-sealed.txt', 'S');
  return cases.map((_, index) => cases[(index * 11) % cases.length]);
}

/** Its one real-AI run was 2026-12-24, so it is a regression set now. */
export function loadSealedTwoUsers() {
  const cases = readCases('./real-users-sealed-2.txt', 'T');
  return cases.map((_, index) => cases[(index * 11) % cases.length]);
}

/** Its one real-AI run was 2026-12-24 (110 of 140), so it is a regression set now. */
export function loadSealedThreeUsers() {
  const cases = readCases('./real-users-sealed-3.txt', 'U');
  return cases.map((_, index) => cases[(index * 11) % cases.length]);
}

export function loadRealUsers() {
  const cases = readCases('./real-users.txt', 'R');
  const sloppy = cases.filter((c) => c.mode === 'foods').flatMap((c, index) => {
    const text = typo(c.turns[0].text, index + 1);
    return text ? [{ ...c, id: `${c.id}t`, group: 'sloppy typing', turns: [{ text }, ...c.turns.slice(1)] }] : [];
  });
  // A few people type in capitals or run on, which tops the set up to 1,000.
  const loud = cases.filter((c) => c.mode === 'foods').map((c, index) => ({
    ...c, id: `${c.id}s`, group: 'shouting and filler',
    turns: [{ text: index % 2 ? c.turns[0].text.toUpperCase() : `ok so today i had ${c.turns[0].text}` }, ...c.turns.slice(1)],
  }));
  const all = [...cases, ...sloppy];
  const step = loud.length / Math.max(1, 1000 - all.length);
  for (let i = 0; all.length < 1000; i += 1) all.push(loud[Math.floor(i * step)]);
  return all;
}

/** Every conversation once, half of the food ones in the typo version. This is the set worth paying the model for. */
export function onePerConversation(all) {
  const byId = new Map(all.map((c) => [c.id, c]));
  const picked = all.filter((c) => /^R\d+$/.test(c.id)).map((c, index) => (index % 2 && byId.get(`${c.id}t`)) || c);
  // Mixes the groups, so a run that stops at its budget has still seen every kind of message.
  return picked.map((_, index) => picked[(index * 11) % picked.length]);
}

const trusted = (row) => /^(verified|matched)$/i.test(row.label ?? '');

/** Pairs each expected food with its own row, so one row cannot stand in for two foods. */
function paired(expect, rows, fits, used = new Set(), i = 0) {
  return i === expect.length || rows.some((row, r) => !used.has(r) && fits(expect[i], row) && paired(expect, rows, fits, new Set([...used, r]), i + 1));
}

/** Returns what went wrong in a conversation, or an empty list. */
export function gradeRealUser(c, turns) {
  return [c.expect, ...(c.others ?? [])].map((expect) => gradeAnswer({ ...c, expect }, turns)).sort((a, b) => a.length - b.length)[0];
}

function gradeAnswer(c, turns) {
  const last = turns.at(-1);
  const rows = last.rows;
  const issues = [];
  if (turns.some((turn) => !turn.reply?.trim())) issues.push('blank_reply');
  if (turns.some((turn) => /undefined|null|NaN|\[object/.test(turn.reply ?? '') && !/undefined|null/.test(turn.text))) issues.push('broken_reply');
  if (rows.some((row) => !Number.isFinite(row.kcal) || row.kcal < 0 || row.kcal > 6000)) issues.push('absurd_number');
  if (c.mode === 'none') return rows.length ? [...issues, 'logged_nonfood', ...(rows.some(trusted) ? ['FALSE_TRUST'] : [])] : issues;
  if (c.mode === 'ask') return rows.some(trusted) ? [...issues, 'FALSE_TRUST'] : issues;
  const named = (want, row) => new RegExp(want.re, 'i').test(row.name);
  const right = (want, row) => named(want, row) && row.kcal >= want.lo && row.kcal <= want.hi;
  if (rows.some((row) => trusted(row) && !c.expect.some((want) => right(want, row)))) issues.push('FALSE_TRUST');
  if (!rows.length) return [...issues, last.asked ? 'asked_instead' : 'nothing_logged'];
  if (!paired(c.expect, rows, named)) return [...issues, rows.length < c.expect.length ? 'missing_food' : 'wrong_food'];
  if (rows.length > c.expect.length) return [...issues, 'extra_food'];
  if (!paired(c.expect, rows, right)) return [...issues, 'calories_off'];
  return issues;
}
