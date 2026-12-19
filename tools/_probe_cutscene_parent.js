(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 160; i++) {
    if (window.__app && document.getElementById('loading') && document.getElementById('loading').classList.contains('hidden')) break;
    await sleep(250);
  }
  await sleep(800);
  document.getElementById('lang-toggle').click(); // zh -> en
  await sleep(300);
  const app = window.__app;
  app.pilot.enter();
  await sleep(1000);
  const f = document.getElementById('launch-frame');
  for (let i = 0; i < 80 && !(f && f.contentWindow && f.contentWindow.__cutI18n); i++) await sleep(500);
  const w = f && f.contentWindow;
  const en = {
    appLang: document.documentElement.lang,
    cutLang: w && w.__cutI18n ? w.__cutI18n.lang() : null,
    cutTitle: w && w.document ? w.document.getElementById('capT').textContent : null,
    prog: w && w.document ? Array.from(w.document.querySelectorAll('#prog .labels span')).map(e => e.textContent) : null,
  };
  document.getElementById('lang-toggle').click(); // en -> zh
  await sleep(400);
  const zh = {
    appLang: document.documentElement.lang,
    cutLang: w && w.__cutI18n ? w.__cutI18n.lang() : null,
    cutTitle: w && w.document ? w.document.getElementById('capT').textContent : null,
    prog: w && w.document ? Array.from(w.document.querySelectorAll('#prog .labels span')).map(e => e.textContent) : null,
  };
  app.pilot._hideLaunchCutscene();
  app.pilot.exit();
  return JSON.stringify({ en, zh });
})()
