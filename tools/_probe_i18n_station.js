(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 160; i++) {
    if (window.__app && document.getElementById('loading') && document.getElementById('loading').classList.contains('hidden')) break;
    await sleep(250);
  }
  await sleep(1200);
  const app = window.__app;
  app.enterStationControl('iss');
  await sleep(1500);
  const snap = () => {
    const q = s => { const e = document.querySelector(s); return e ? e.textContent.trim().slice(0, 80) : null; };
    return {
      title: q('#st-title'),
      msg: q('#st-msg'),
      armState: q('#st-arm-state'),
      armDeploy: q('#st-arm-deploy'),
      armStow: q('#st-arm-stow'),
      armReset: q('#st-arm-reset'),
      fold: q('#st-fold'),
      tabs: Array.from(document.querySelectorAll('#st-arm-tabs button')).map(e => e.textContent.trim()),
      modules: Array.from(document.querySelectorAll('#st-modules .st-module')).slice(0, 5).map(e => e.textContent.trim().slice(0, 30)),
      exit: q('#st-exit'),
      infoTitle: q('#info-title'),
      infoSub: q('#info-sub'),
    };
  };
  const zh = snap();
  document.getElementById('lang-toggle').click();
  await sleep(800);
  const en = snap();
  document.getElementById('lang-toggle').click();
  await sleep(400);
  app.exitStationControl && app.exitStationControl();
  return JSON.stringify({ zh, en });
})()
