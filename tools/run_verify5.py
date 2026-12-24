import json
s = json.load(open(r'D:/自研游戏/太阳系/tools/spec_verify4.json', encoding='utf-8'))
s['outDir'] = r'D:/自研游戏/太阳系/shots/verify5'
names = ['v_earth_day', 'v_mars', 'v_venus']
s['steps'] = [st for st in s['steps'] if st['name'] in names]
s['steps'].append({'name': 'v_mars_high', 'expr': "window.__pose('mars', {phaseDeg: 35, elevDeg: 48, distMul: 2.6})", 'waitMs': 80, 'shot': True, 'timeoutMs': 60000})
json.dump(s, open(r'D:/自研游戏/太阳系/tools/spec_verify5.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('verify5 steps', len(s['steps']))
