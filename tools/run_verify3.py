import json
s = json.load(open(r'D:/自研游戏/太阳系/tools/spec_verify1.json', encoding='utf-8'))
s['outDir'] = r'D:/自研游戏/太阳系/shots/verify3'
keep = {'v_earth_day','v_earth_night','v_earth_term','v_mars','v_venus',
        'v_phobos_init','v_phobos_wheel','v_deimos_wheel','v_mimas','v_proteus'}
s['steps'] = [st for st in s['steps'] if st['name'] in keep]
# adjust terminator phase to 115 to show day coastline adjacent to night lights
for st in s['steps']:
    if st['name'] == 'v_earth_term':
        st['expr'] = st['expr'].replace('108', '115')
extra = [
    {'name': 'v_deimos_init2', 'expr': "window.__pose('deimos', {phaseDeg: 35, elevDeg: 14})", 'waitMs': 80, 'shot': True, 'timeoutMs': 60000},
    {'name': 'v_saturn_check', 'expr': "window.__pose('saturn', {phaseDeg: 32, elevDeg: 20, distMul: 5.0})", 'waitMs': 80, 'shot': True, 'timeoutMs': 60000},
]
s['steps'] += extra
json.dump(s, open(r'D:/自研游戏/太阳系/tools/spec_verify3.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('verify3 steps', len(s['steps']))
