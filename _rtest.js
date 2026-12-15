'use strict';
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(async () => {
    const out = (o) => {
      const el = document.createElement('pre');
      el.id = '__rtest';
      el.textContent = '__RTEST__' + JSON.stringify(o) + '__END__';
      document.body.appendChild(el);
      document.title = 'RTEST';
    };
    const errs = [];
    window.addEventListener('error', e => errs.push(String(e.message || e.error)));
    window.addEventListener('unhandledrejection', e => errs.push('promise: ' + String(e.reason)));
    try {
      const age = document.getElementById('legalAge');
      const consent = document.getElementById('legalConsent');
      const accept = document.getElementById('legalAccept');
      age.checked = true; consent.checked = true;
      age.dispatchEvent(new Event('change')); consent.dispatchEvent(new Event('change')); accept.click();

      const planeCard = document.querySelector('[data-game="plane"]');
      const planeScreen = document.getElementById('screen-plane');
      const planeScript = Array.from(document.scripts).some(s => /plane\.js/.test(s.src));

      App.showScreen('runner');
      const runnerActive = document.getElementById('screen-runner').classList.contains('active');
      const frame = document.getElementById('runner3dFrame');
      const frameSrc = frame ? frame.getAttribute('src') : null;

      // Test bridge credit directly
      const bal0 = App.State.balance;
      const id = 'test-' + Date.now();
      const credited = window.Runner && Runner.__credit ? Runner.__credit(id, 1500) : null;
      const bal1 = App.State.balance;
      const credited2 = window.Runner && Runner.__credit ? Runner.__credit(id, 1500) : null; // dedupe
      const bal2 = App.State.balance;

      // Test exit message path
      window.postMessage({ type: 'loseline:runner3d:exit' }, '*');
      await new Promise(r => setTimeout(r, 100));
      const afterExit = document.querySelector('.screen.active')?.id || null;

      // Re-open runner and test direct fallback presence in iframe source (same-origin fetch)
      let iframeHasFallback = null;
      try {
        const txt = await (await fetch('runner3d.html?v=20261215a')).text();
        iframeHasFallback = txt.includes('Runner.__credit') && txt.includes("showScreen('menu')");
      } catch (e) { iframeHasFallback = 'fetch err: ' + e; }

      // Also test that reward postMessage credits balance
      App.showScreen('runner');
      const bal3 = App.State.balance;
      window.postMessage({ type: 'loseline:runner3d:reward', id: 'test-r-' + Date.now(), amount: 700 }, '*');
      await new Promise(r => setTimeout(r, 150));
      const bal4 = App.State.balance;

      out({
        planeCard: !!planeCard,
        planeScreen: !!planeScreen,
        planeScript,
        runnerActive,
        frameSrc,
        credited, balDelta: bal1 - bal0, bal1, bal0,
        credited2, balAfterDedupe: bal2, dedupeOk: bal2 === bal1,
        afterExit,
        iframeHasFallback,
        rewardMsgBalDelta: bal4 - bal3,
        errs
      });
    } catch (e) {
      out({ fatal: String(e && e.stack || e), errs });
    }
  }, 80);
});
