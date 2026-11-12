// Drives the real app in a headless Chromium browser (Edge or Chrome) over the DevTools protocol, with no
// test library to install: starts Levern's local server on a spare port, opens a fresh browser profile, and
// gives the test a page it can run code in. Used by flows.e2e.mjs. (pwa.e2e.mjs predates this and has its own.)
// Set BROWSER_PATH to use a particular browser.
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
const BROWSERS = [process.env.BROWSER_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];

export async function launch({ port = 5192, debugPort = 9334 } = {}) {
  const browserPath = BROWSERS.find(p => p && existsSync(p));
  if (!browserPath) throw Object.assign(new Error('No Chromium browser found. Set BROWSER_PATH.'), { code: 'no-browser' });
  const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..'), origin = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [join(appDir, '..', 'server.mjs'), String(port)], { stdio: 'ignore', env: { ...process.env, TASKFLOW_DATA: mkdtempSync(join(tmpdir(), 'levern-e2e-data-')) } });
  const browser = spawn(browserPath, ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'levern-e2e-profile-'))}`, '--no-first-run', '--no-default-browser-check', '--window-size=420,900', 'about:blank'], { stdio: 'ignore' });
  const close = () => { try { browser.kill(); } catch (e) {} try { server.kill(); } catch (e) {} };
  try {
    let ver;
    for (let i = 0; i < 40 && !ver; i++) { await sleep(250); try { ver = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json(); } catch (e) {} }
    if (!ver) throw new Error('The browser did not start.');
    const ws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', () => rej(new Error('Could not connect to the browser.')), { once: true }); });
    let nextId = 1;
    const pending = new Map(), errors = [];
    ws.addEventListener('message', e => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
      else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    });
    const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = nextId++; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })); });

    // a page of the app. run(code) evaluates code in it (the code may await, and returns a value).
    async function open(path = '/') {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      await send('Page.enable', {}, sessionId); await send('Runtime.enable', {}, sessionId);
      await send('Page.navigate', { url: origin + path }, sessionId);
      const run = async code => {
        const r = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true }, sessionId);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      };
      // wait until something is true in the page (the app draws on its own schedule)
      const until = async (code, { ms = 6000, what = code } = {}) => {
        for (const end = Date.now() + ms; Date.now() < end;) { try { const v = await run(`return (${code});`); if (v) return v; } catch (e) {} await sleep(100); }
        throw new Error(`Timed out waiting for: ${what}`);
      };
      await until(`document.readyState === 'complete' && !!window.TaskFlow`, { ms: 15000, what: 'the app to start' });
      return {
        run, until, sessionId,
        go: async hash => { await run(`location.hash = ${JSON.stringify(hash)}; return 1;`); await sleep(350); },
        // a real click on the first element matching a selector (optionally the one whose text contains `text`)
        click: async (selector, text) => run(`const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => ${text ? `e.textContent.includes(${JSON.stringify(text)})` : 'true'}); if (!el) throw new Error('nothing to click: ' + ${JSON.stringify(selector + (text ? ' "' + text + '"' : ''))}); el.scrollIntoView({ block: 'center' }); el.click(); return 1;`),
        text: async (selector = '#view') => run(`return (document.querySelector(${JSON.stringify(selector)})?.innerText || '').replace(/\\s+/g, ' ').trim();`),
        reload: async () => { await send('Page.reload', {}, sessionId); await sleep(600); await until(`document.readyState === 'complete' && !!window.TaskFlow`, { ms: 15000, what: 'the app to start again' }); },
      };
    }
    return { open, send, errors, origin, close };
  } catch (e) { close(); throw e; }
}

// PASS/FAIL lines and an exit code, like pwa.e2e.mjs
export function reporter() {
  const results = [];
  return {
    check(name, ok, info = '') { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); return !!ok; },
    done() { const failed = results.filter(r => !r.ok); console.log(`\n${results.length - failed.length} of ${results.length} passed`); return failed.length ? 1 : 0; },
  };
}
