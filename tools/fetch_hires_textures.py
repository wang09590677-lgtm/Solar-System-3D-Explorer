#!/usr/bin/env python
"""从 CelestiaContent 下载高分辨率天体贴图。

背景（2026-12-08）：
  原来的 textures/moons/*.png 全部是 512×256 或 1024×512 的低分辨率版本，
  近看没有任何地表细节。CelestiaContent 的 textures/hires/ 里是同一批天体的
  高清版本，还附带一批 normal map（Mercury / Moon / Mars / Pluto / Dione /
  Tethys / Ceres / Charon / Venus / Earth），正好用来做真实凹凸。

  许可：各文件旁有 .license 文件说明来源，多数是 NASA 公共领域素材。

⚠️ 为什么走 git blob API 而不是 raw.githubusercontent.com：
   本机代理拦了 raw.githubusercontent.com（502 Bad Gateway）和
   github.com/.../raw/（连接被重置），但 api.github.com 通。
   contents API 对 >1MB 的文件不返回内容（encoding=none），
   所以要用 git/blobs/<sha> 拿 base64 内容。

用法：python tools/fetch_hires_textures.py
"""
import base64
import json
import os
import sys
import urllib.request

REPO = "CelestiaProject/CelestiaContent"
BRANCH = "master"
API = f"https://api.github.com/repos/{REPO}"
DIR = "textures/hires"
OUT = "assets_dl/hires"

# 需要的文件（远端文件名即文件名）
WANT = [
    # 月球
    "moon.jpg", "moon-normal.png",
    # 伽利略卫星
    "io.png", "europa.jpg", "ganymede.jpg", "callisto.jpg",
    # 土星系统
    "titan.png", "titan-clouds.jpg", "enceladus.jpg", "mimas.jpg",
    "rhea.jpg", "tethys.jpg", "tethys-normal.png", "dione.jpg",
    "dione-normal.png", "iapetus.jpg",
    # 天王星系统
    "ariel.jpg", "miranda.jpg",
    # 海王星系统 / 矮行星
    "triton.jpg", "charon.jpg", "charon-normal.png",
    "ceres.jpg", "ceres-normal.png",
    # 火星系
    "phobos.jpg", "deimos.jpg",
    # 行星本体
    "mercury.jpg", "mercury-normal.png", "venus.jpg", "venus-normal.png",
    "mars.jpg", "mars-normal.png", "saturn.jpg", "saturn-rings.png",
    "uranus.jpg", "uranus-rings.png",
    "earth.png", "earth-normal.png", "earth-clouds.png",
]


def http_json(url, tries=3):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:
            last = e
            print(f"   retry {i+1}: {e}", file=sys.stderr)
    raise last


def list_dir():
    return {e["name"]: e for e in http_json(f"{API}/contents/{DIR}?ref={BRANCH}")}


def fetch_blob(sha, dst):
    d = http_json(f"{API}/git/blobs/{sha}")
    if d.get("encoding") != "base64":
        raise RuntimeError("unexpected encoding " + str(d.get("encoding")))
    raw = base64.b64decode(d["content"])
    with open(dst, "wb") as f:
        f.write(raw)
    return len(raw)


def main():
    os.makedirs(OUT, exist_ok=True)
    listing = list_dir()
    ok = 0
    for name in WANT:
        dst = os.path.join(OUT, name)
        if os.path.exists(dst) and os.path.getsize(dst) > 2000:
            print(f"{name:22s} skip  {os.path.getsize(dst)}")
            ok += 1
            continue
        ent = listing.get(name)
        if not ent or ent.get("type") != "file":
            print(f"{name:22s} MISSING")
            continue
        try:
            n = fetch_blob(ent["sha"], dst)
            print(f"{name:22s} ok    {n}")
            ok += 1
        except Exception as e:
            print(f"{name:22s} FAIL  {e}")
    print(f"\n{ok}/{len(WANT)} 就绪")


if __name__ == "__main__":
    main()
