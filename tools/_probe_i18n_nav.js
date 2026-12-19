(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 140; i++) {
    if (window.__app && document.getElementById('loading') && document.getElementById('loading').classList.contains('hidden')) break;
    await sleep(250);
  }
  await sleep(1000);
  const snap = () => ({
    root: Array.from(document.querySelectorAll('#nav-root .ni-label')).map(e => e.textContent.trim()),
    sec: Array.from(document.querySelectorAll('#nav-sub .nav-sec')).filter(s => !s.hidden).map(s => s.textContent.trim().slice(0, 120)),
  });
  const zh = snap();
  document.getElementById('lang-toggle').click();
  await sleep(700);
  const en = snap();
  document.getElementById('lang-toggle').click();
  return JSON.stringify({ zh, en });
})()
