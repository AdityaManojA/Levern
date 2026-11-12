// Levern inside its native app shell (Capacitor: the android/ and ios/ projects wrap this same app folder).
// In a browser none of this runs. In the shell it makes the app behave like a phone app:
//   * the phone's back button closes a sheet, dialog or panel first, then goes back a screen, and only
//     leaves the app from Home
//   * the status bar matches the theme
//   * coming back to the app checks reminders and syncs, as a browser tab does when it is shown again
//   * a link that opens the app (levern://quest/123, or https://getlevern.web.app/#/quest/123) goes to it
// Capacitor's plugins are reached through window.Capacitor (the shell injects it); there is no build step.
// Not here yet: Google sign-in. Google does not allow its sign-in page inside an app's web view, so the
// shell needs a native sign-in plugin before accounts work in it (docs/NATIVE_APPS.md).

const cap = () => (typeof window !== 'undefined' ? /** @type {any} */ (window).Capacitor : null);
export const isNative = () => !!cap()?.isNativePlatform?.();
export const platform = () => (isNative() ? cap().getPlatform() : 'web');   // 'android' | 'ios' | 'web'
const plugin = name => cap()?.Plugins?.[name] || null;

// ---- pure helpers (tests/native.test.js) ----------------------------------------------------------------

// What the back button should do: 'close' (something is open over the screen), 'exit' (on Home with nothing
// open), or 'back'.
export function backAction({ hash = '', overlayOpen = false } = {}) {
  if (overlayOpen) return 'close';
  const name = (hash.replace(/^#\/?/, '') || 'home').split(/[/?]/)[0];
  return name === 'home' ? 'exit' : 'back';
}
// A link that opened the app → the screen to show ('#/quest/123'), or null when it is not one of ours.
export function routeFromUrl(url, hosts = ['getlevern.web.app']) {
  let u;
  // (the address is checked as written: URL() would quietly tidy away a '..')
  if (/\.\.|[<>"'\s\\]/.test(String(url))) return null;
  try { u = new URL(String(url)); } catch (e) { return null; }
  if (u.protocol === 'levern:') {
    const path = (u.host + u.pathname).replace(/^\/+|\/+$/g, '');
    return /^[a-z]+(\/[\w.%~-]+)?$/i.test(path) ? '#/' + path + u.search : null;
  }
  if ((u.protocol === 'https:' || u.protocol === 'http:') && hosts.includes(u.host)) return /^#\/[a-z]/i.test(u.hash) ? u.hash : '#/home';
  return null;
}
// the status bar's text colour for a theme: light text on a dark page
export const statusStyle = theme => (/dark|night|midnight/i.test(String(theme || '')) ? 'DARK' : 'LIGHT');

// ---- the shell --------------------------------------------------------------------------------------------

// overlays: [{ isOpen(), close() }] in the order to close them (the same list back.js uses in the browser)
export function startNative({ overlays = [], onResume = () => {}, theme = () => '' } = {}) {
  if (!isNative()) return false;
  document.documentElement.classList.add('native', 'native-' + platform());
  const App = plugin('App'), StatusBar = plugin('StatusBar');
  App?.addListener?.('backButton', () => {
    const open = overlays.find(o => { try { return o.isOpen(); } catch (e) { return false; } });
    const what = backAction({ hash: location.hash, overlayOpen: !!open || !!document.querySelector('dialog[open]') });
    if (what === 'close') { if (open) open.close(); else document.querySelector('dialog[open]')?.close?.(); }
    else if (what === 'exit') App.exitApp?.();
    else history.back();
  });
  App?.addListener?.('appStateChange', s => { if (s?.isActive) onResume(); });
  App?.addListener?.('appUrlOpen', e => { const to = routeFromUrl(e?.url); if (to) location.hash = to; });
  const paint = () => { try { StatusBar?.setStyle?.({ style: statusStyle(theme()) }); } catch (e) {} };
  paint();
  return { paint };
}
