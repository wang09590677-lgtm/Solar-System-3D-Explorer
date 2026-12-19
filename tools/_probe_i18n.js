(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 140; i++) {
    if (window.__app && document.getElementById('loading') && document.getElementById('loading').classList.contains('hidden')) break;
    await sleep(250);
  }
  await sleep(1500);
  const btn = document.getElementById('lang-toggle');
  const snap = () => ({
    lang: document.documentElement.lang,
    btn: btn ? btn.textContent : null,
    title: document.title,
    brand: document.querySelector('.brand h1') ? document.querySelector('.brand h1').textContent : null,
    pilot: document.getElementById('pilot-toggle') ? document.getElementById('pilot-toggle').textContent : null,
    hint: document.getElementById('hint-bottom') ? document.getElementById('hint-bottom').textContent : null,
  });
  const before = snap();
  if (btn) btn.click();
  await sleep(600);
  const after = snap();
  // 切回中文
  if (btn) btn.click();
  await sleep(600);
  const back = snap();
  return JSON.stringify({ before, after, back });
})()
