import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, table, readDate, readTier, detect, importQuests, MAX_IMPORT } from '../js/importers.js';

const NOW = new Date('2026-11-12T10:00:00');

test('CSV: quotes, commas and line breaks inside cells, doubled quotes, BOM, Windows endings', () => {
  assert.deepEqual(parseCSV('﻿name,notes\r\n"Milk, eggs","He said ""hi""\nand left"\r\nplain,x\r\n\r\n'), [['name', 'notes'], ['Milk, eggs', 'He said "hi"\nand left'], ['plain', 'x']]);
  assert.deepEqual(parseCSV('a,b\n1,'), [['a', 'b'], ['1', '']]);
  assert.deepEqual(parseCSV(''), []);
});

test('CSV: semicolons or tabs as the separator', () => {
  assert.deepEqual(parseCSV('Task;Due\nBuy, sell;2026-11-20'), [['Task', 'Due'], ['Buy, sell', '2026-11-20']]);
  assert.deepEqual(parseCSV('Task\tDue\nCall\t2026-11-20'), [['Task', 'Due'], ['Call', '2026-11-20']]);
  assert.deepEqual(table(parseCSV(' Name , DUE \nx,y')).items, [{ name: 'x', due: 'y' }]);
});

test('dates as other apps write them', () => {
  assert.deepEqual(readDate('2026-11-20'), { due: '2026-11-20', time: null, repeat: null });
  assert.deepEqual(readDate('2026-11-20T15:30'), { due: '2026-11-20', time: '15:30', repeat: null });
  assert.deepEqual(readDate('November 20, 2026 3:30 PM'), { due: '2026-11-20', time: '15:30', repeat: null });     // Notion
  assert.deepEqual(readDate('November 20, 2026 → November 22, 2026').due, '2026-11-20');                            // a range: its start
  assert.deepEqual(readDate('20 Nov 2026'), { due: '2026-11-20', time: null, repeat: null });
  assert.equal(readDate('Dec 1st, 2026 12:05 am').time, '00:05');
  assert.equal(readDate('20/11/2026').due, '2026-11-20');
  assert.equal(readDate('11/20/2026').due, '2026-11-20');        // can't be day first
  assert.equal(readDate('05/06/2026').due, '2026-06-05');        // ambiguous: day first
  assert.equal(readDate('2026-02-30'), null);                    // not a real day
  assert.equal(readDate(''), null);
  assert.equal(readDate('whenever'), null);
});

test('dates in words use what Levern already understands', () => {
  assert.deepEqual(readDate('tomorrow 5pm', NOW), { due: '2026-11-13', time: '17:00', repeat: null });
  assert.equal(readDate('every monday', NOW).repeat.freq, 'weekly');
});

test('priorities in words and numbers', () => {
  assert.deepEqual(['p1', 'P 2', '3', 'High', 'urgent', 'medium', 'low', 'someday', '', 'banana'].map(readTier), [0, 1, 2, 1, 0, 3, 4, 5, 3, 3]);
});

const TODOIST = `TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE
section,Home,,,,,,,,
task,Paint the fence,Two coats,1,1,,,2026-11-20,en,Asia/Kolkata
task,Buy paint,,4,2,,,,en,
task,Sand it first,,4,2,,,,en,
note,Ask Ravi for the ladder,,,,,,,,
task,"Call the bank, again",,3,1,,,tomorrow 5pm,en,
task,,,4,1,,,,,
`;
test('Todoist: tasks, subtasks, notes, priorities and dates', () => {
  assert.equal(detect(TODOIST), 'todoist');
  const { kind, quests, skipped } = importQuests(TODOIST, { now: NOW });
  assert.deepEqual([kind, quests.length, skipped], ['todoist', 2, 0]);
  assert.deepEqual(quests[0], { title: 'Paint the fence', tier: 0, due: '2026-11-20', time: null, repeat: null, notes: 'Two coats\nAsk Ravi for the ladder', subtasks: ['Buy paint', 'Sand it first'] });
  assert.deepEqual([quests[1].title, quests[1].tier, quests[1].due, quests[1].time], ['Call the bank, again', 2, '2026-11-13', '17:00']);
});

test('Notion and other spreadsheets: found by their column names, finished rows left behind', () => {
  const notion = 'Name,Status,Due Date,Priority,Notes\nWrite report,In progress,"November 20, 2026 3:30 PM",High,Draft v2\nOld thing,Done,"November 1, 2026",Low,\n,Not started,,,\n';
  assert.equal(detect(notion), 'csv');
  const { quests } = importQuests(notion, { now: NOW });
  assert.deepEqual(quests, [{ title: 'Write report', tier: 1, due: '2026-11-20', time: '15:30', repeat: null, notes: 'Draft v2', subtasks: [] }]);
  const sheet = importQuests('Task;Deadline;Time;Completed\nPay rent;01/12/2026;9:00 am;no\nDone one;01/12/2026;;yes', { now: NOW }).quests;
  assert.deepEqual(sheet.map(q => [q.title, q.due, q.time]), [['Pay rent', '2026-12-01', '09:00']]);
});

test('a plain list: one quest per line, ticked ones skipped, Levern\'s own words read', () => {
  const text = '- [ ] Call mum tomorrow 5pm\n- [x] Already done\n* Water plants every monday\n\n3. Read chapter 4\nJust a line';
  assert.equal(detect(text), 'list');
  const { quests } = importQuests(text, { now: NOW });
  assert.deepEqual(quests.map(q => q.title), ['Call mum', 'Water plants', 'Read chapter 4', 'Just a line']);
  assert.deepEqual([quests[0].due, quests[0].time, quests[1].repeat.freq], ['2026-11-13', '17:00', 'weekly']);
});

test('nothing is added twice, and one import has a limit', () => {
  const existing = [{ title: 'pay RENT', due: '2026-12-01', done: false }, { title: 'Read chapter 4', due: null, done: true }];
  const got = importQuests('Task,Due\nPay rent,2026-12-01\nPay rent,2026-12-01\nRead chapter 4,\nNew one,\nNew one,', { existing, now: NOW });
  assert.deepEqual([got.quests.map(q => q.title), got.skipped], [['Read chapter 4', 'New one'], 3]);   // a finished quest of the same name doesn't block it
  const many = importQuests(Array.from({ length: MAX_IMPORT + 20 }, (_, i) => 'Task ' + i).join('\n'), { now: NOW });
  assert.deepEqual([many.quests.length, many.skipped], [MAX_IMPORT, 20]);
});

test('long text is trimmed, odd input does not crash', () => {
  const q = importQuests('Task,Notes\n' + 'x'.repeat(400) + ',' + 'n'.repeat(9000), { now: NOW }).quests[0];
  assert.deepEqual([q.title.length, q.notes.length], [200, 5000]);
  assert.deepEqual(importQuests('', { now: NOW }), { kind: 'list', quests: [], skipped: 0 });
  assert.deepEqual(importQuests(null, { now: NOW }).quests, []);
  assert.equal(importQuests('"unclosed quote,Due\nx,y', { now: NOW }).quests.length >= 0, true);
});
