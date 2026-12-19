(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 160; i++) {
    if (window.__cutI18n && window.__cutscene && window.__cutscene.ready) break;
    await sleep(500);
  }
  await sleep(500);
  const ids = ['capK','capT','capS','playBtn','tip','loadText','atmoLbl'];
  const missing = ids.filter(id => !document.getElementById(id));
  const snap = () => ({
    lang: document.documentElement.lang,
    title: document.title,
    capK: document.getElementById('capK') && document.getElementById('capK').textContent,
    capT: document.getElementById('capT') && document.getElementById('capT').textContent,
    capS: document.getElementById('capS') && document.getElementById('capS').textContent,
    prog: Array.from(document.querySelectorAll('#prog .labels span')).map(e => e.textContent),
    play: document.getElementById('playBtn') && document.getElementById('playBtn').textContent,
    tip: document.getElementById('tip') && document.getElementById('tip').textContent.slice(0, 60),
    load: document.getElementById('loadText') && document.getElementById('loadText').textContent,
  });
  const zh = snap();
  window.__cutI18n.set('en');
  await sleep(400);
  const en = snap();
  window.__cutI18n.set('zh');
  await sleep(400);
  const back = snap();
  return JSON.stringify({ missing, zh, en, back });
})()
