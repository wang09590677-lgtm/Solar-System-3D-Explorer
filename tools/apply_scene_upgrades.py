# -*- coding: utf-8 -*-
"""Apply verified code upgrades for items 1-9 (idempotency guarded by exact anchors)."""
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))


def patch_file(rel, replacements):
    p = os.path.join(ROOT, rel)
    s = open(p, encoding='utf-8').read()
    for i, (old, new, cnt) in enumerate(replacements):
        n = s.count(old)
        assert n == cnt, f'{rel} replacement #{i} expected {cnt} match, got {n}: {old[:120]!r}'
        s = s.replace(old, new)
    open(p, 'w', encoding='utf-8').write(s)
    print(f'{rel}: {len(replacements)} patches applied')


# ================= dynamics.js =================
dyn = open(os.path.join(ROOT, 'src/dynamics.js'), encoding='utf-8').read()

# 1. Earth cloud shell slightly richer & realistic limb sheen
old_cloud = """      uOpacity: { value: 0.92 },"""
assert old_cloud in dyn
dyn = dyn.replace(old_cloud, """      uOpacity: { value: 0.96 },""")

old_cloud_alpha = """        float c = texture2D(uCloudMap, vUv).r;
        float a = smoothstep(0.035, 0.94, c) * uOpacity;"""
new_cloud_alpha = """        float c = texture2D(uCloudMap, vUv).r;
        float a = smoothstep(0.04, 0.80, c) * uOpacity;"""
assert old_cloud_alpha in dyn
dyn = dyn.replace(old_cloud_alpha, new_cloud_alpha)

# 2. Earth night lights: spec-valid smoothstep + gamma lift for city belts + render before clouds
old_night = """      uOpacity: { value: 1.0 },
      uGain: { value: 2.1 },"""
new_night = """      uOpacity: { value: 1.0 },
      uGain: { value: 3.1 },"""
assert old_night in dyn
dyn = dyn.replace(old_night, new_night)

old_night_frag = """        float night = smoothstep(0.05, -0.15, dot(normalize(vWorldDir), normalize(uSunDir)));
        if (night <= 0.002 || uOpacity <= 0.001) discard;
        vec3 tex = texture2D(uNightMap, vUv).rgb;
        float lum = max(tex.r, max(tex.g, tex.b));
        float s = max(0.0, lum - 0.03) * uGain;
        if (s < 0.004) discard;
        // 暖金色灯光，叠加一点原贴图的自然色温
        vec3 col = mix(vec3(1.0, 0.80, 0.52), tex / max(lum, 1e-4), 0.35) * s;
        float cloudOcc = 1.0 - texture2D(uCloudMap, vUv).r * 0.50;"""
new_night_frag = """        // 注意 GLSL smoothstep(edge0, edge1) 规范要求 edge0 < edge1，反向传参属未定义行为
        float ndl = dot(normalize(vWorldDir), normalize(uSunDir));
        float night = 1.0 - smoothstep(-0.16, 0.04, ndl);
        if (night <= 0.002 || uOpacity <= 0.001) discard;
        vec3 tex = texture2D(uNightMap, vUv).rgb;
        float lum = max(tex.r, max(tex.g, tex.b));
        // 幂次 <1 提升城市带/城市群连片灯光，而不只是孤立亮核
        float s = pow(max(0.0, lum - 0.020) * 3.2, 0.82) * (uGain * 0.36);
        if (s < 0.004) discard;
        vec3 col = mix(vec3(1.0, 0.76, 0.45), tex / max(lum, 1e-4), 0.25) * s;
        float cloudOcc = 1.0 - texture2D(uCloudMap, vUv).r * 0.25;"""
assert old_night_frag in dyn
dyn = dyn.replace(old_night_frag, new_night_frag)
old_nr = """  mesh.renderOrder = 4;
  return { mesh, mat };
}

/**
 * 火星冰晶薄纱云"""
new_nr = """  mesh.renderOrder = 2; // 先于云壳(renderOrder 3)绘制，让半透明云自然遮盖底下灯光
  return { mesh, mat };
}

/**
 * 火星冰晶薄纱云"""
assert old_nr in dyn
dyn = dyn.replace(old_nr, new_nr)

# 3. Mars wispy ice-crystal veils + polar/ridge silver bands
start_m = dyn.index('export function makeMarsIceClouds(')
end_m = dyn.index('\n}\n', start_m) + 3
old_mars_fn = dyn[start_m:end_m]
new_mars_fn = """export function makeMarsIceClouds(radius, cloudMap) {
  const geo = new THREE.SphereGeometry(radius, 96, 64);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uCloudMap: { value: cloudMap || null },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uOpacity: { value: 0.62 },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vLocalDir;
      varying vec3 vWorldN;
      void main() {
        vUv = uv;
        vLocalDir = normalize(position);
        vWorldN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D uCloudMap;
      uniform vec3 uSunDir;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vLocalDir;
      varying vec3 vWorldN;
      ${NOISE_GLSL}
      void main() {
        vec3 p = normalize(vLocalDir);
        // 随火星自转的局部坐标里做缓慢风场平流（沿纬向移动）
        float lonShift = uTime * 0.0035;
        float ca = cos(lonShift), sa = sin(lonShift);
        vec3 q = normalize(vec3(p.x * ca - p.z * sa, p.y, p.x * sa + p.z * ca));

        // 拉丝状水汽冰晶：沿东西方向拉长的高频细丝 + 域扭曲让云带弯曲成弧
        float warp = fbm(q * 4.2) * 0.55;
        float streak = fbm(vec3(q.x * 6.5 + warp * 2.0, q.y * 46.0, q.z * 6.5));
        float fine = vnoise(vec3(q.x * 24.0, q.y * 130.0, q.z * 24.0));
        float wisp = smoothstep(-0.06, 0.42, streak + fine * 0.38);

        // 真实火星云图作为分布底，叠加经纬向薄纱丝缕
        float base = texture2D(uCloudMap, vUv).r;
        float cloudA = smoothstep(0.05, 0.72, base) * (0.32 + 0.68 * wisp) * 0.75;

        // 极区边缘银白色云带（极冠外围 ~65°–82° 纬度水汽冰云最常见）
        float polarVeil = exp(-pow((abs(p.y) - 0.91) * 14.0, 2.0)) * (0.30 + 0.70 * wisp) * 0.62;
        // 中纬局部山脊/盆地背风侧拉丝云带（埃律西昂、塔尔西斯山脊附近的带状晨云）
        float ridgeBand = exp(-pow((abs(p.y) - 0.34) * 9.5, 2.0)) * smoothstep(0.12, 0.55, streak) * 0.42;

        float a = clamp(cloudA + polarVeil + ridgeBand, 0.0, 1.0) * uOpacity;
        if (a < 0.004) discard;

        float ndl = dot(normalize(vWorldN), normalize(uSunDir));
        float day = smoothstep(-0.12, 0.22, ndl);
        float diff = 0.30 + 0.70 * clamp(ndl, 0.0, 1.0);
        // 银白色冰晶薄纱（微冷调白），夜间极暗
        vec3 col = vec3(0.96, 0.96, 0.99) * diff * mix(0.015, 1.0, day);
        gl_FragColor = vec4(col, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return { mesh, mat };
}
"""
dyn = dyn[:start_m] + new_mars_fn + dyn[end_m:]

# 4. Atmosphere night-side blue ring fix + export applyNightSideGate
old_airvis = """        float airVis = smoothstep(0.02, 0.35, pathLen);"""
new_airvis = """        // 乘上晨昏线门控：避免夜面回望时整圈边缘都亮成蓝环（只剩朝太阳一侧细弧光）
        float airVis = smoothstep(0.02, 0.35, pathLen) * mix(0.05, 1.0, smoothstep(-0.28, 0.06, ndl));"""
assert old_airvis in dyn
dyn = dyn.replace(old_airvis, new_airvis)

dyn += """
/**
 * 夜半球光照门控（用于地球等有大气天体）。
 *
 * 场景里除了太阳 PointLight，还有 HemisphereLight / AmbientLight / 多盏补光
 * 给无大气小天体做保底可见性——但它们会把地球夜半球照成「暗绿白天」，
 * 既淹没城市夜灯又显得假。这里在最终 outgoingLight 上按「表面世界法线 · 太阳方向」
 * 做平滑昼夜权重：白天 1.0，深夜面降到 nightMin（地球 0.045 ≈ 月光量级），
 * 不改变太阳直射方向和晨昏线半影。
 */
export function applyNightSideGate(material, nightMin = 0.05, sunDirUniform = null) {
  if (!material || !material.isMeshStandardMaterial) return null;
  const uGateSunDir = sunDirUniform || { value: new THREE.Vector3(1, 0, 0) };
  const uNightMin = { value: nightMin };
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uGateSunDir = uGateSunDir;
    shader.uniforms.uNightMin = uNightMin;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>\\nvarying vec3 vGateWN;'
    ).replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\\n vGateWN = normalize(mat3(modelMatrix) * normal);'
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      '#include <common>\\nvarying vec3 vGateWN;\\nuniform vec3 uGateSunDir;\\nuniform float uNightMin;'
    ).replace(
      '#include <opaque_fragment>',
      `{
        float _ndlG = dot(normalize(vGateWN), normalize(uGateSunDir));
        float _dayG = smoothstep(-0.07, 0.14, _ndlG);
        outgoingLight *= mix(uNightMin, 1.0, _dayG);
      }
      #include <opaque_fragment>`
    );
  };
  const prevKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => {
    const base = prevKey ? String(prevKey.call(material)) : '';
    return base + '|nightGate';
  };
  material.needsUpdate = true;
  return { uGateSunDir, uNightMin };
}
"""
open(os.path.join(ROOT, 'src/dynamics.js'), 'w', encoding='utf-8').write(dyn)
print('src/dynamics.js patched')


# ================= scene.js =================
patch_file('src/scene.js', [
    (
        "  makeEarthCloudShell, makeEarthNightMapLights, makeMarsIceClouds,\n} from './dynamics.js';",
        "  makeEarthCloudShell, makeEarthNightMapLights, makeMarsIceClouds, applyNightSideGate,\n} from './dynamics.js';",
        1,
    ),
    # texture overrides: use nativeRes direct textures for 4K
    (
        """    const glbTexOverride = {
      venus: { name: 'venus_clouds_sss_4k', ...fbxUv },
      saturn: { name: 'saturn_cassini_4k', ...fbxUv },
      earth: { name: '8k_earth_daymap', ...fbxUv, nativeRes: true },
    };""",
        """    const glbTexOverride = {
      venus: { name: 'venus_natural_4k', ...fbxUv, nativeRes: true },
      saturn: { name: 'saturn_cassini_4k', ...fbxUv, nativeRes: true },
      neptune: { name: 'neptune_voyager_4k', ...fbxUv, nativeRes: true },
      earth: { name: '8k_earth_daymap', ...fbxUv, nativeRes: true },
    };""",
        1,
    ),
    (
        "      loadDirectTexture('textures/earth_night_4k.jpg', { srgb: false, anisotropy: maxAniso }),",
        "      loadDirectTexture('textures/8k_earth_nightmap.jpg', { srgb: false, anisotropy: maxAniso }),",
        1,
    ),
    # earth normalScale + night gate + venus cloud relief normal map
    (
        """          if (ep.normalMap) {
            mat.normalMap = ep.normalMap;
            mat.normalScale = new THREE.Vector2(0.65, 0.65);
          }
          if (ep.roughnessMap) {
            mat.roughnessMap = ep.roughnessMap;
            mat.roughness = 1.0;   // roughnessMap 直接给绝对粗糙度（海面 ~0.16 反光，陆地 ~0.92 哑光）
          }
          mat.needsUpdate = true;""",
        """          if (ep.normalMap) {
            mat.normalMap = ep.normalMap;
            mat.normalScale = new THREE.Vector2(0.52, 0.52);
          }
          if (ep.roughnessMap) {
            mat.roughnessMap = ep.roughnessMap;
            mat.roughness = 1.0;   // roughnessMap：海面 ~0.36 柔和日耀反光，陆地 ~0.95 哑光
          }
          // 夜半球非太阳直射光压到月光量级（否则环境光/补光淹没城市夜灯）
          const sunDirU = { value: this.scenePos ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(1, 0, 0) };
          this._earthGate = applyNightSideGate(mat, 0.045, sunDirU);
          this._earthGateSunU = sunDirU;
          mat.needsUpdate = true;""",
        1,
    ),
    (
        """        if (p.id === 'earth') {
          const ep = await earthPackPromise;""",
        """        if (p.id === 'venus') {
          // 参考模型云顶 relief 细节：淡奶白贴图 + 极轻的云顶微法线起伏，近看不塑料
          const vn = await loadDirectTexture('textures/venus_clouds_normal_4k.jpg', {
            srgb: false, anisotropy: maxAniso, repeat: [1, -1], offset: [0.25, 1],
          });
          if (vn) {
            mat.normalMap = vn;
            mat.normalScale = new THREE.Vector2(0.30, 0.30);
            mat.roughness = 0.96;
            mat.needsUpdate = true;
          }
        }
        if (p.id === 'earth') {
          const ep = await earthPackPromise;""",
        1,
    ),
    # ATMO venus & neptune tuning
    (
        """        venus: {
          radius: 1.034, opacity: 0.26, rayleigh: 0.04, mie: 0.80,
          rgb: [1.00, 0.92, 0.70], rayleighRGB: [0.88, 0.84, 0.76],""",
        """        venus: {
          radius: 1.030, opacity: 0.19, rayleigh: 0.05, mie: 0.42,
          rgb: [1.00, 0.96, 0.85], rayleighRGB: [0.95, 0.92, 0.86],""",
        1,
    ),
    (
        """        neptune: {
          radius: 1.042, opacity: 0.60, rayleigh: 0.85, mie: 0.40,
          rgb: [0.55, 0.72, 1.00], rayleighRGB: [0.28, 0.48, 1.00],
          terminator: 0.12, limb: 1.40, inner: 1.0,
          cover: 0.30, cloudGain: 1.15,   // 大暗斑仍隐约可见，但被霾软化
        },""",
        """        neptune: {
          radius: 1.038, opacity: 0.42, rayleigh: 0.80, mie: 0.32,
          rgb: [0.20, 0.42, 1.00], rayleighRGB: [0.12, 0.28, 0.95],
          terminator: 0.12, limb: 1.35, inner: 1.0,
          cover: 0.08, cloudGain: 1.05,   // 深群青 Voyager 色调，不再用亮青霾盖成卡通蓝
        },""",
        1,
    ),
    # Neptune ring peaks slightly clearer
    (
        """          float galle = peak(r, 1.69, 0.022 * wScale, 0.30);
          float leverrier = peak(r, 2.115, 0.013 * wScale, 0.55);
          float lassell = exp(-pow((r - 2.24) / 0.085, 2.0)) * 0.10;
          float arago = peak(r, 2.32, 0.010 * wScale, 0.16);
          float adams = peak(r, 2.54, 0.011 * wScale, 0.62);""",
        """          float galle = peak(r, 1.69, 0.022 * wScale, 0.40);
          float leverrier = peak(r, 2.115, 0.014 * wScale, 0.78);
          float lassell = exp(-pow((r - 2.24) / 0.085, 2.0)) * 0.14;
          float arago = peak(r, 2.32, 0.011 * wScale, 0.24);
          float adams = peak(r, 2.54, 0.012 * wScale, 0.88);""",
        1,
    ),
    (
        "        uColor: { value: new THREE.Color(0xb4c6e4) },",
        "        uColor: { value: new THREE.Color(0xc6d4f0) },",
        1,
    ),
    # Earth gate sunDir update in _updatePlanetDynamics
    (
        """        const sunDir = earth.group.position.clone().negate().normalize();
        for (const L of nightLayers) {
          const u = L.mat.uniforms && L.mat.uniforms.uSunDir;
          if (u) u.value.copy(sunDir);
        }""",
        """        const sunDir = earth.group.position.clone().negate().normalize();
        for (const L of nightLayers) {
          const u = L.mat.uniforms && L.mat.uniforms.uSunDir;
          if (u) u.value.copy(sunDir);
        }
        if (this._earthGateSunU) this._earthGateSunU.value.copy(sunDir);""",
        1,
    ),
    # Focused moon fixed world radius helper + compensation branch
    (
        """          const minSatWorld = Math.min(
            perPixelAt(dist) * 4 * 0.5,
            pVis * 0.10
          );
          target = Math.max(target, minSatWorld);
          if (pb) {
            const gap = b.group.position.distanceTo(pb.group.position) - (pb.rVisual || pb.r || 0);
            if (gap > 0) target = Math.min(target, gap * 0.45);
          }
          // 硬上限：再夸张也不能超过母星 60%（否则就是两颗球并排）
          target = Math.min(target, pVis * 0.60);""",
        """          if (this.focusId === b.id && this.mode !== 'true') {
            // ⭐ 卫星被选中聚焦时：用「固定的世界视觉半径」，绝不随相机距离缩放！
            //    旧版 4px 地板按相机到卫星距离算，用户滚轮往前推近，卫星也跟着缩小，
            //    永远锁死在几个像素上（用户反馈「只能有限放大看不清外貌」的根因）。
            target = this._moonFocusWorldR(b, pVis, pb);
          } else {
            b._focusTargetR = null;
            const minSatWorld = Math.min(
              perPixelAt(dist) * 4 * 0.5,
              pVis * 0.10
            );
            target = Math.max(target, minSatWorld);
            if (pb) {
              const gap = b.group.position.distanceTo(pb.group.position) - (pb.rVisual || pb.r || 0);
              if (gap > 0) target = Math.min(target, gap * 0.45);
            }
            // 硬上限：再夸张也不能超过母星 60%（否则就是两颗球并排）
            target = Math.min(target, pVis * 0.60);
          }""",
        1,
    ),
    # helper method _moonFocusWorldR right before _updateSmallBodyFillLight
    (
        "  _updateSmallBodyFillLight(dt) {",
        """  _moonFocusWorldR(b, pVisArg, pbArg) {
    if (b._focusTargetR) return b._focusTargetR;
    const pb = pbArg || (b.parent ? this.bodies.get(b.parent) : null);
    const pVis = pVisArg || (pb ? (pb.rVisual || pb.r || 3) : 3);
    const pReal = pb && pb.data ? (pb.data.radius || 0) : 0;
    const realRel = pReal > 0 ? pVis * ((b.data.radius || 10) / pReal) : (b.r || 0.05);
    const orbDist = pb ? b.group.position.distanceTo(pb.group.position) : pVis * 10;
    const gap = Math.max(orbDist - pVis, pVis * 0.4, (b.r || 0.05) * 4);
    // 世界半径：不超过母星 20%、轨道间距 11%，同时保底不小于真实比例尺寸
    const r = Math.min(gap * 0.11, pVis * 0.20);
    const target = Math.max(realRel, r, 1e-4);
    b._focusTargetR = target;
    return target;
  }

  _updateSmallBodyFillLight(dt) {""",
        1,
    ),
    # Fill light raking direction for crater relief
    (
        """      L.position.copy(tp).addScaledVector(dir, dist * 0.85)
        .addScaledVector(up, dist * 0.42).addScaledVector(right, dist * 0.28);
      L.target.position.copy(tp);
      L.target.updateMatrixWorld();
      const want = 2.1;""",
        """      // 斜侧上方擦光（约 35° 侧偏）让陨石坑与沟槽有立体明暗，而不是正面平光抹平
      L.position.copy(tp).addScaledVector(dir, dist * 0.78)
        .addScaledVector(up, dist * 0.52).addScaledVector(right, dist * 0.45);
      L.target.position.copy(tp);
      L.target.updateMatrixWorld();
      const want = 1.65;""",
        1,
    ),
    # Amalthea fallback crater texture instead of flat color
    (
        """        tex = await loadMoonTexture(m.id);
        mat = tex
          ? new THREE.MeshStandardMaterial({ map: tex, color: 0xffffff, roughness: 0.95 })
          : new THREE.MeshStandardMaterial({ color: m.color, roughness: 0.9 });""",
        """        tex = await loadMoonTexture(m.id);
        if (!tex) {
          // 无独立贴图的小卫星（如木卫五）借用米玛斯高清陨石坑纹理，用自身红褐色着色
          const fallbackTex = await loadMoonTexture('mimas');
          mat = new THREE.MeshStandardMaterial({
            map: fallbackTex || null, color: fallbackTex ? (m.color || 0xa0522d) : (m.color || 0x999999), roughness: 0.96,
          });
        } else {
          mat = new THREE.MeshStandardMaterial({ map: tex, color: 0xffffff, roughness: 0.95 });
        }""",
        1,
    ),
    # Pluto 4K crisp + normal map (replaces 8K file ref)
    (
        "        tex = await loadDirectTexture('textures/pluto_8k.jpg', { srgb: true, anisotropy: maxAniso });",
        "        tex = await loadDirectTexture('textures/pluto_nh_4k.jpg', { srgb: true, anisotropy: maxAniso });",
        1,
    ),
])

# Add Pluto normal map right after `applySoftTerminator(mat, 0.28, 0.12, this.sunLight.position);`
p_scene = os.path.join(ROOT, 'src/scene.js')
s = open(p_scene, encoding='utf-8').read()
old_pl = """      applySoftTerminator(mat, 0.28, 0.12, this.sunLight.position);"""
new_pl = """      if (d.id === 'pluto') {
        const pnorm = await loadDirectTexture('textures/pluto_normal_4k.png', { srgb: false, anisotropy: maxAniso });
        if (pnorm) {
          mat.normalMap = pnorm;
          mat.normalScale = new THREE.Vector2(0.85, 0.85);
          mat.roughness = 0.94;
          mat.needsUpdate = true;
        }
      }
      applySoftTerminator(mat, 0.28, 0.12, this.sunLight.position);"""
assert s.count(old_pl) == 1
s = s.replace(old_pl, new_pl)

# GLB probe wrapper pivot for non-stations (fix eccentric rotation)
old_add = """      // 模型本体挂到 group 上（body 字段同步更新，供后续逻辑判断）
      g.add(root);
      entry.body = root;"""
new_add = """      // 模型本体挂到 group 上。
      // ⭐ 非空间站探测器额外包一层居中枢轴 pivot：root 内部平移到 -center，
      //    entry.body = pivot（pivot.position 恒为 0）。这样 app.js 旋转 s.body.rotation
      //    是绕模型真实几何中心自转，而不是绕偏移后的空节点甩圈（旧版模型公转甩尾 bug）。
      const isStationModel = (id === 'iss' || id === 'tiangong');
      let bodyNode = root;
      if (!isStationModel) {
        const pivot = new THREE.Group();
        pivot.name = `${id}_turntablePivot`;
        pivot.add(root);
        g.add(pivot);
        bodyNode = pivot;
      } else {
        g.add(root);
      }
      entry.body = bodyNode;"""
assert s.count(old_add) == 1
s = s.replace(old_add, new_add)

old_keep = """      for (const c of [...g.children]) {
        if (c === root) continue;"""
new_keep = """      for (const c of [...g.children]) {
        if (c === bodyNode) continue;"""
assert s.count(old_keep) == 1
s = s.replace(old_keep, new_keep)

open(p_scene, 'w', encoding='utf-8').write(s)
print('src/scene.js Pluto & GLB pivot patches applied')


# ================= app.js =================
patch_file('src/app.js', [
    # focusOn small body dist uses _moonFocusWorldR for moons
    (
        """    if (!b.isSpacecraft && (b.isMoon || b.isDwarf)) {
      const bodyGain = this.scene.bodyGain || 1.0;
      let effR = b.r || 0.01;
      if (b.isMoon && b.parent) {
        const pb = this.scene.bodies.get(b.parent);
        const pR = pb ? (pb.r || 3) : 3;
        const pReal = pb && pb.data ? pb.data.radius : 0;
        const pVisEst = pR * bodyGain;
        effR = pReal > 0 ? pVisEst * (b.data.radius / pReal) : effR;
        effR = Math.min(effR, pVisEst * 0.60);
      } else {
        effR = b.r * bodyGain;
      }
      effR = Math.max(effR, 1e-4);
      dist = effR * 4.8;
      this._smallBodyInitD = dist;""",
        """    if (!b.isSpacecraft && (b.isMoon || b.isDwarf)) {
      const bodyGain = this.scene.bodyGain || 1.0;
      let effR = b.r || 0.01;
      if (b.isMoon && b.parent && this.scene._moonFocusWorldR) {
        // 与 applyScreenSizeCompensation 完全共用同一个固定世界半径，视距恒定可复现
        effR = this.scene._moonFocusWorldR(b);
      } else if (b.isDwarf) {
        effR = (b.rVisual || b.r || 1) * 1.0;
      }
      effR = Math.max(effR, 1e-4);
      dist = effR * 4.6;
      this._smallBodyInitD = dist;""",
        1,
    ),
    # Small moon wheel zoom: fixed rVisual now -> minD = rv*1.22 allows close inspection
    (
        """      if (focused && (focused.isMoon || focused.isDwarf)) {
        const rv = Math.max(1e-5, focused.rVisual || focused.r || 0.01);
        const minD = Math.max(rv * 1.32, 1e-5); // 留 32% 余量，不穿进不规则外形内部""",
        """      if (focused && (focused.isMoon || focused.isDwarf)) {
        const rv = Math.max(1e-5, focused.rVisual || focused.r || 0.01);
        const minD = Math.max(rv * 1.22, 1e-5); // 聚焦卫星半径固定，滚轮可一直推到 1.22 倍半径看清细节""",
        1,
    ),
    # Gentle museum turntable around centered pivot instead of fast pitch wobble
    (
        """      if (s.hasModel) {
        // 真实模型：慢速自转 + 轻微俯仰，便于看清结构。
        // 原先 0.9 rad/s 的翻滚太快，经常只拍到天线碟的侧棱。
        s.body.rotation.y = t * 0.22;
        s.body.rotation.x = Math.sin(t * 0.35) * 0.22;""",
        """      if (s.hasModel) {
        // 非空间站真实模型：绕居中枢轴缓慢展示旋转 + 极轻俯仰（0.09 rad/s ≈ 70秒一圈），
        // 太阳翼不会反复侧棱对镜头，也不再快速翻跟头。
        s.body.rotation.y = t * 0.09;
        s.body.rotation.x = Math.sin(t * 0.21) * 0.07;""",
        1,
    ),
])
print('ALL CODE UPGRADES DONE')
