import json
s = json.load(open(r'D:\自研游戏\太阳系\tools\spec_verify3.json', encoding='utf-8'))
s['outDir'] = r'D:\自研游戏\太阳系\shots\verify4'
keep = {'v_earth_day', 'v_mars', 'v_venus', 'v_phobos_wheel', 'v_deimos_wheel', 'v_proteus'}
steps = [st for st in s['steps'] if st['name'] in keep]
steps += [
    {'name': 'v_neptune_rings2', 'expr': "window.__pose('neptune', {phaseDeg: 40, elevDeg: 24, distMul: 4.4})", 'waitMs': 80, 'shot': True, 'timeoutMs': 60000},
    {'name': 'v_saturn_north2', 'expr': "window.__pose('saturn', {phaseDeg: 28, elevDeg: 65, distMul: 2.6})", 'waitMs': 80, 'shot': True, 'timeoutMs': 60000},
]
s['steps'] = steps
json.dump(s, open(r'D:\自研游戏\太阳系\tools\spec_verify4.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('verify4 steps', len(steps))
