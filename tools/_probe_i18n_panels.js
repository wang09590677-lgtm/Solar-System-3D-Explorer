(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 140; i++) {
    if (window.__app && document.getElementById('loading') && document.getElementById('loading').classList.contains('hidden')) break;
    await sleep(250);
  }
  await sleep(1200);
  const p = window.__app.pilot;
  p.enter();
  p._hideLaunchCutscene();
  p.energyFull = true; p.energy = 100; p._chargeAcc = 10;
  p._finishLaunch();
  await sleep(800);
  const snap = () => {
    const q = s => { const e = document.querySelector(s); return e ? e.textContent.trim().slice(0, 70) : null; };
    return {
      ppTitle: q('#pilot-panel .pp-title'),
      statusLabel: q('#pilot-panel .pp-status div span'),
      phase: q('#pilot-phase'),
      near: q('#pilot-near'),
      energy: q('#energy-text'),
      launchBtn: q('#pilot-launch'),
      unfoldBtn: q('#pilot-unfold'),
      section: q('#pilot-panel .pp-section'),
      help: q('.pp-help summary'),
      armStage: q('#arm-stage'),
      hint: q('#hint-bottom'),
    };
  };
  const zh = snap();
  document.getElementById('lang-toggle').click();
  await sleep(700);
  const en = snap();
  document.getElementById('lang-toggle').click();
  await sleep(500);
  p.exit();
  return JSON.stringify({ zh, en });
})()
