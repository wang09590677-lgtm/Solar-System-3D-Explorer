import os, io, struct, json
R = r'D:/自研游戏/太阳系'

def rep(rel, pairs):
    p = os.path.join(R, rel)
    s = open(p, encoding='utf-8').read()
    for i, item in enumerate(pairs):
        o, n = item[0], item[1]
        total_expected = item[2] if len(item) > 2 else 1
        c = s.count(o)
        assert c == total_expected, f'{rel} #{i} count={c}: {o[:100]!r}'
        s = s.replace(o, n, 1)
    open(p, 'w', encoding='utf-8').write(s)
    print(rel, 'patched', len(pairs))

rep('src/scene.js', [
    # 1. Fix double rotation: cloud & night shells are children of earth.mesh already
    ("""      // ★ 地球夜灯层：同步自转角
      //   夜灯层挂在 group 下（不随 mesh 自转），但它的着色器改用
      //   **几何体自带 uv** 采样日面贴图 —— 只有当夜灯 mesh 的朝向
      //   与地球 mesh 完全一致时，同一条视线射线上的采样点才相同，
      //   陆地掩码才会严格贴合大陆轮廓。
      //   → 每帧把地球的自转角复制给夜灯/云层 mesh。
      if (p.id === 'earth') {
        const dynLayers = this.dynamics && this.dynamics.layers;
        if (dynLayers) {
          for (const L of dynLayers) {
            if (L.kind === 'earthNight' || L.kind === 'earthClouds') {
              if (L.mesh) L.mesh.rotation.y = b.mesh.rotation.y;
            }
          }
        }
      }""",
     """      // 地球云壳与夜灯壳均为 earth.mesh 的子节点，已直接继承父级自转与视觉缩放；
      // 切勿再给 L.mesh.rotation.y 赋 b.mesh.rotation.y，否则会叠加两遍自转角、偏离大陆。"""),
    ("""          const sunDirU = { value: new THREE.Vector3(1, 0, 0) };
          this._earthGate = applyNightSideGate(mat, 0.006, sunDirU, 0.35);
          this._earthGateSunU = sunDirU;
          mat.needsUpdate = true;""",
     """          const sunDirU = { value: new THREE.Vector3(1, 0, 0) };
          this._earthGate = applyNightSideGate(mat, 0.004, sunDirU, 0.45);
          this._earthGateSunU = sunDirU;
          mat.envMapIntensity = 0.35;
          mat.needsUpdate = true;"""),
    ("""      applySoftTerminator(mat, 0.26, 0.22, this.sunLight.position);""",
     """      applySoftTerminator(mat, 0.26, p.id === 'earth' ? 0.06 : 0.12, this.sunLight.position);""", 2),
])

rep('src/dynamics.js', [
    # 2. Soft terminator warm twilight glow must be localized to terminator, not all night
    ("""        _scat = ( 1.0 - smoothstep( -0.10, 0.55, _nl ) ) * uScatter;""",
     """        // 曙暮光只出现在晨昏线附近（_nl≈0），深夜晚半球必须衰减到 0
        _scat = exp( -pow( (_nl - 0.04) * 5.5, 2.0 ) ) * uScatter * 0.55;"""),
    # 3. Night lights: subtract blue background haze (ocean has B≈0.082), keep warm city light only
    ("""      uGain: { value: 3.1 },""", """      uGain: { value: 4.2 },"""),
    ("""        vec3 tex = texture2D(uNightMap, vUv).rgb;
        float lum = max(tex.r, max(tex.g, tex.b));
        // 幂次 <1 提升城市带/城市群连片灯光，而不只是孤立亮核
        float s = pow(max(0.0, lum - 0.020) * 3.2, 0.82) * (uGain * 0.36);
        if (s < 0.004) discard;
        vec3 col = mix(vec3(1.0, 0.76, 0.45), tex / max(lum, 1e-4), 0.25) * s;
        float cloudOcc = 1.0 - texture2D(uCloudMap, vUv).r * 0.25;
        col *= night * cloudOcc * uOpacity;
        gl_FragColor = vec4(col, 1.0);""",
     """        vec3 tex = texture2D(uNightMap, vUv).rgb;
        // NASA Black Marble 原图海洋本底为深蓝（B≈0.082、R≈0.016），城市灯为暖黄白（R、G高）。
        // 用「暖通道 − 蓝通道×0.65」提取真实灯光信号，海洋/夜空背景严格归零、不泛灰雾。
        float warm = max(tex.r, tex.g) - tex.b * 0.65;
        float city = max(0.0, warm - 0.035);
        float s = pow(clamp(city * 2.4, 0.0, 2.0), 0.80) * (uGain * 0.42);
        if (s < 0.006) discard;
        float peak = max(max(tex.r, tex.g), 1e-4);
        vec3 col = mix(vec3(1.0, 0.72, 0.40), tex / peak, 0.18) * s;
        float cloudOcc = 1.0 - texture2D(uCloudMap, vUv).r * 0.35;
        col *= night * cloudOcc * uOpacity;
        gl_FragColor = vec4(col, 1.0);"""),
    # 4. Mars ice clouds: calibrated wisp / streak / polar veil distribution
    ("""      uOpacity: { value: 0.72 },""", """      uOpacity: { value: 0.85 },"""),
    ("""        // 拉丝状水汽冰晶：沿东西方向拉长的高频细丝 + 域扭曲让云带弯曲成弧
        float warp = fbm(q * 4.2) * 0.55;
        float streak = fbm(vec3(q.x * 6.5 + warp * 2.0, q.y * 46.0, q.z * 6.5));
        float fine = vnoise(vec3(q.x * 24.0, q.y * 130.0, q.z * 24.0));
        float wisp = smoothstep(0.02, 0.34, streak + fine * 0.30);

        // 真实火星云图作为分布底，叠加经纬向薄纱丝缕
        float base = texture2D(uCloudMap, vUv).r;
        float cloudA = smoothstep(0.03, 0.48, base) * (0.40 + 0.60 * wisp);

        // 极区边缘银白色云带（极冠外围 ~65°–82° 纬度水汽冰云最常见）
        float polarVeil = exp(-pow((abs(p.y) - 0.90) * 13.0, 2.0)) * (0.35 + 0.65 * wisp) * 0.88;
        // 中纬局部山脊/盆地背风侧拉丝云带（埃律西昂、塔尔西斯山脊附近的带状晨云）
        float ridgeBand = exp(-pow((abs(p.y) - 0.34) * 9.5, 2.0)) * smoothstep(0.05, 0.42, streak) * 0.65;

        float a = clamp(cloudA + polarVeil + ridgeBand, 0.0, 1.0) * uOpacity;""",
     """        // 拉丝状水汽冰晶：沿纬向拉长的高频细丝 + 域扭曲让云带弯曲成弧（streak 实测中位≈0、75分位≈0.072）
        float warp = fbm(q * 4.2 + 3.1) * 0.75;
        float streak = fbm(vec3(q.x * 7.5 + warp * 2.2, q.y * 38.0 + warp * 9.0, q.z * 7.5 + warp * 1.6));
        float fine = vnoise(vec3(q.x * 22.0 + warp * 8.0, q.y * 95.0, q.z * 22.0));
        float wisp = smoothstep(-0.045, 0.11, streak + fine * 0.28);

        // 局部天气尺度团块权重，让云成缕成片、不全球铺满
        float patchy = smoothstep(0.02, 0.22, fbm(q * 3.0 + vec3(9.1, 0.0, 4.4)));
        float base = texture2D(uCloudMap, vUv).r;
        float mapMod = 0.62 + 0.38 * smoothstep(0.02, 0.25, base);
        float body = smoothstep(-0.01, 0.14, streak + fine * 0.22) * wisp * patchy * 0.85;

        // 极区边缘银白色云带（极冠外围水汽冰云最常见）
        float polarVeil = exp(-pow((abs(p.y) - 0.90) * 12.0, 2.0)) * (0.35 + 0.65 * wisp) * 0.55;
        // 中纬山脊/盆地背风侧拉丝云带（塔尔西斯、埃律西昂晨云）
        float ridgeBand = exp(-pow((abs(p.y) - 0.33) * 10.0, 2.0)) * smoothstep(0.0, 0.14, streak) * 0.38;

        float a = clamp(body * mapMod + polarVeil + ridgeBand, 0.0, 1.0) * uOpacity;"""),
])
