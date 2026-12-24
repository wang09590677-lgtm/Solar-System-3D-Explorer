import json, io
v5 = json.load(io.open('tools/spec_verify5.json', encoding='utf-8'))
init = v5['initExpr']
steps = []
probes = ['bepicolombo', 'solar_orbiter', 'chandrayaan', 'change5', 'change4', 'tianwen1', 'vega1', 'osirisrex']
for p in probes:
    steps.append({'name': 'p_' + p, 'expr': "window.__pose('%s', {phaseDeg: 34, elevDeg: 16, distMul: 1.9})" % p, 'waitMs': 140, 'timeoutMs': 60000})
steps.append({'name': 'p_neptune', 'expr': "window.__pose('neptune', {phaseDeg: 26, elevDeg: 12, distMul: 2.2})", 'waitMs': 120})
steps.append({'name': 'p_mars', 'expr': "window.__pose('mars', {phaseDeg: 22, elevDeg: 12, distMul: 2.3})", 'waitMs': 120})
steps.append({'name': 'p_saturn', 'expr': "window.__pose('saturn', {phaseDeg: 30, elevDeg: 28, distMul: 2.4})", 'waitMs': 120})
spec = {'width': 1440, 'height': 900, 'initWaitMs': 22000, 'gpu': True, 'initExpr': init,
        'steps': steps, 'outDir': 'D:/自研游戏/太阳系/shots/verify6'}
json.dump(spec, io.open('tools/spec_verify6.json', 'w', encoding='utf-8'), ensure_ascii=False)
print('steps', len(steps))
