import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backAction, routeFromUrl, statusStyle, isNative, platform, startNative } from '../js/native.js';

test('in a browser the native shell code does nothing', () => {
  assert.equal(isNative(), false);
  assert.equal(platform(), 'web');
  assert.equal(startNative({}), false);
});

test('the back button closes what is open, then goes back, and leaves only from Home', () => {
  assert.equal(backAction({ hash: '#/quests', overlayOpen: true }), 'close');
  assert.equal(backAction({ hash: '#/home', overlayOpen: true }), 'close');
  assert.equal(backAction({ hash: '#/quest/abc' }), 'back');
  assert.equal(backAction({ hash: '#/quests?filter=all' }), 'back');
  assert.equal(backAction({ hash: '#/home' }), 'exit');
  assert.equal(backAction({ hash: '' }), 'exit');
  assert.equal(backAction({ hash: '#/home?x=1' }), 'exit');
  assert.equal(backAction(), 'exit');
});

test('links that open the app go to the right screen', () => {
  assert.equal(routeFromUrl('levern://quest/abc123'), '#/quest/abc123');
  assert.equal(routeFromUrl('levern://friends?add=u1'), '#/friends?add=u1');
  assert.equal(routeFromUrl('levern://home'), '#/home');
  assert.equal(routeFromUrl('https://getlevern.web.app/#/leaderboard'), '#/leaderboard');
  assert.equal(routeFromUrl('https://getlevern.web.app/'), '#/home');
});

test('links that are not ours are ignored', () => {
  assert.equal(routeFromUrl('https://evil.example/#/quest/1'), null);
  assert.equal(routeFromUrl('levern://quest/../../etc'), null);
  assert.equal(routeFromUrl('levern://<script>'), null);
  assert.equal(routeFromUrl('javascript:alert(1)'), null);
  assert.equal(routeFromUrl('not a url'), null);
  assert.equal(routeFromUrl(''), null);
  assert.equal(routeFromUrl(null), null);
});

test('the status bar follows the theme', () => {
  assert.deepEqual(['dark', 'Midnight', 'light', '', undefined].map(statusStyle), ['DARK', 'DARK', 'LIGHT', 'LIGHT', 'LIGHT']);
});
