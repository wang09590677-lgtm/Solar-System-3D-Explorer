import os
import re

p = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'src', 'data.js'))
s = open(p, encoding='utf-8').read()
start = s.index('export const SPACECRAFT = [')
end = s.index('\n];', start) + 3
block = s[start:end]
ids = [
    'voyager1', 'voyager2', 'cassini', 'mars2020', 'curiosity', 'opportunity',
    'insight', 'newhorizons', 'newview2', 'pioneer10', 'pioneer11', 'juice',
    'europa_clipper', 'psyche', 'lucy', 'parker', 'dawn', 'juno', 'galileo',
    'mariner2', 'hayabusa2', 'osirisrex', 'apollo11',
]
cnt = 0
for mid in ids:
    assert os.path.exists(f'models/probes/{mid}.glb'), mid + ' glb missing'
    # 若已有 model 字段则更新，否则插入到 id: 'xxx', 之后
    entry_m = re.search(r"\{\s*id:\s*'" + re.escape(mid) + r"',.*?\n  \},", block, re.S)
    assert entry_m, mid
    old_entry = entry_m.group(0)
    if 'model:' in old_entry:
        new_entry = re.sub(r"model:\s*'[^']*'", f"model: 'models/probes/{mid}.glb'", old_entry, count=1)
    else:
        new_entry = re.sub(r"(id:\s*'" + re.escape(mid) + r"',)", r"\1 model: 'models/probes/" + mid + ".glb',", old_entry, count=1)
    block = block[:entry_m.start()] + new_entry + block[entry_m.end():]
    cnt += 1
s = s[:start] + block + s[end:]
open(p, 'w', encoding='utf-8').write(s)
print('updated model fields:', cnt)
