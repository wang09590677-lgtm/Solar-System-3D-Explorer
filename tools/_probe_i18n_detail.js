(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 140; i++) {
    if (window.__app && document.getElementById('loading') && document.getElementById('loading').classList.contains('hidden')) break;
    await sleep(250);
  }
  await sleep(1200);
  window.__openDetail('earth');
  await sleep(500);
  const snap = () => ({
    title: document.getElementById('detail-title').textContent,
    kicker: document.getElementById('detail-kicker').textContent,
    summary: document.getElementById('detail-summary').textContent.slice(0, 90),
    meta0: document.querySelector('#detail-meta .m-k') ? document.querySelector('#detail-meta .m-k').textContent : null,
    sec0: document.querySelector('#detail-body h3') ? document.querySelector('#detail-body h3').textContent : null,
    para0: document.querySelector('#detail-body p') ? document.querySelector('#detail-body p').textContent.slice(0, 90) : null,
    toc0: document.querySelector('#detail-toc a') ? document.querySelector('#detail-toc a').textContent : null,
  });
  const zh = snap();
  document.getElementById('lang-toggle').click();
  await sleep(700);
  const en = snap();
  document.getElementById('lang-toggle').click();
  await sleep(700);
  const back = snap();
  window.__closeDetail && window.__closeDetail();
  return JSON.stringify({ zh, en, back });
})()
