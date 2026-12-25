# -*- coding: utf-8 -*-
"""Search NASA Images API and download original JPEG/PNG assets into assets_dl/nasa2/."""
import io
import json
import os
import sys
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets_dl', 'nasa2')
os.makedirs(OUT, exist_ok=True)

UA = 'SolarSystemExplorer/1.0 (educational)'


def get_json(url, timeout=30):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def search(query, limit=6):
    url = 'https://images-api.nasa.gov/search?' + urllib.parse.urlencode({'q': query, 'media_type': 'image'})
    d = get_json(url)
    items = d.get('collection', {}).get('items', [])
    out = []
    for it in items[:limit]:
        meta = it.get('data', [{}])[0]
        href = it.get('links', [{}])[0].get('href', '')
        out.append({'nasa_id': meta.get('nasa_id'), 'title': meta.get('title', ''), 'thumb': href})
    return out


def download(nasa_id, out_name, ext='jpg'):
    # asset manifest gives all files (orig / large / medium)
    man_url = 'https://images-api.nasa.gov/asset/%s' % urllib.parse.quote(nasa_id)
    try:
        man = get_json(man_url)
        hrefs = [x.get('href', '') for x in man.get('collection', {}).get('items', [])]
    except Exception:
        hrefs = []
    cand = [h for h in hrefs if h.lower().endswith('.%s' % ext) or '.%s?' % ext in h.lower()]
    # prefer ~orig or largest non-thumb
    def score(h):
        s = 0
        if '~orig' in h:
            s += 100
        if 'thumb' in h or 'small' in h:
            s -= 50
        return -s, h
    cand.sort(key=score)
    tried = cand[:4] or ['https://images-assets.nasa.gov/image/%s/%s~orig.%s' % (nasa_id, nasa_id, ext)]
    for url in tried:
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            if len(data) < 8000:
                continue
            path = os.path.join(OUT, out_name)
            with open(path, 'wb') as f:
                f.write(data)
            return path, len(data), url
        except Exception as e:
            print('   fail', url, e)
    return None, 0, None


if __name__ == '__main__':
    mode = sys.argv[1]
    if mode == 'search':
        for q in sys.argv[2:]:
            print('=== QUERY:', q)
            try:
                for r in search(q, 8):
                    print('  %-22s | %s' % (r['nasa_id'], r['title'][:95]))
            except Exception as e:
                print('  ERR', e)
    elif mode == 'get':
        # pairs: id1:name1 id2:name2 ...
        for pair in sys.argv[2:]:
            nid, name = pair.split(':', 1)
            ext = name.rsplit('.', 1)[1] if '.' in name else 'jpg'
            p, sz, url = download(nid, name, ext)
            print('GOT', nid, '->', p, sz, url)
