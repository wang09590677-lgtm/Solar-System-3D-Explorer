/**
 * 代码版太阳（移植自 行星_动态16K/代码版本太阳.html）
 *
 * 四层结构（全部按「单位半径」建模，由 setRadius(r) 统一缩放）：
 *   1. 日面本体      —— 3D Simplex fbm 双层域扭曲：暗条 / 耀斑亮核 / 极紫外临边增亮
 *   2. 火焰绒边日冕  —— 1.28 倍半径的 BackSide 加法混合壳，域扭曲湍流
 *   3. 远场辉光片    —— 始终朝向镜头的 billboard
 *   4. 日珥磁力环    —— 12 组三次贝塞尔拱环，每组外层弥散包络 + 内层高亮细丝
 *
 * ⚠️ 与太阳系场景对接的三条约定：
 *   · 几何体一律单位半径，整体挂在 group 下由调用方缩放 —— 太阳系场景的
 *     applyScreenSizeCompensation 每帧会改 mesh.scale，单位半径建模才能跟着走。
 *   · 着色器输出的是**已经调好的颜色**，不要再乘光照，也不要再套 tone mapping
 *     之外的变换（太阳是自发光体，不参与场景光照）。
 *   · ShaderMaterial 不写 `#include <colorspace_fragment>`，颜色按 sRGB 直出，
 *     与原页面观感一致（太阳系场景开了 ACES tone mapping，这里靠 toneMapped=false 隔离）。
 */

import * as THREE from 'three';

/* ───────────────────────── 3D Simplex 噪声 + fbm ───────────────────────── */
const NOISE_GLSL = /* glsl */`
  vec4 permute(vec4 x){return mod(((x*34.0)+1.0)*x, 289.0);}
  vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314 * r;}

  float snoise(vec3 v){
    const vec2  C = vec2(1.0/6.0, 1.0/3.0);
    const vec4  D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i  = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod(i, 289.0);
    vec4 p = permute(permute(permute(
              i.z + vec4(0.0, i1.z, i2.z, 1.0))
            + i.y + vec4(0.0, i1.y, i2.y, 1.0))
            + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 1.0/7.0;
    vec3  ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0)*2.0 + 1.0;
    vec4 s1 = floor(b1)*2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
  }

  float fbm(vec3 p) {
    float val = 0.0;
    float amp = 0.52;
    float freq = 1.0;
    for (int i = 0; i < 6; i++) {
      val += amp * snoise(p * freq);
      freq *= 2.08;
      amp *= 0.49;
    }
    return val;
  }
`;

const LAYER_VERT = /* glsl */`
  varying vec3 vNormalW;
  varying vec3 vPosW;
  varying vec3 vObjPos;
  void main() {
    vObjPos = position;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vPosW = worldPos.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

/* 12 组磁环：lon/lat 是球面方位（弧度），span=半跨度，height=拱高，tilt=绕法线的倾角 */
const LOOP_CONFIGS = [
  // 右侧超级活跃区复合双层大磁环
  { lon: 0.08,  lat: -0.15, span: 0.21, height: 0.22, tilt: 0.22,  thickness: 0.026, speed: 1.15, boost: 1.35 },
  { lon: 0.11,  lat: -0.11, span: 0.16, height: 0.16, tilt: -0.18, thickness: 0.020, speed: 1.45, boost: 1.25 },
  { lon: 0.05,  lat: -0.19, span: 0.14, height: 0.13, tilt: 0.42,  thickness: 0.017, speed: 1.30, boost: 1.10 },
  // 右上方中等耀斑磁环组
  { lon: 0.06,  lat: 0.22,  span: 0.17, height: 0.16, tilt: 0.30,  thickness: 0.021, speed: 0.95, boost: 1.20 },
  { lon: 0.10,  lat: 0.26,  span: 0.12, height: 0.11, tilt: -0.25, thickness: 0.015, speed: 1.25, boost: 1.05 },
  // 左侧边缘显著日珥喷发拱
  { lon: 3.08,  lat: 0.03,  span: 0.18, height: 0.17, tilt: -0.20, thickness: 0.022, speed: 1.20, boost: 1.25 },
  { lon: 3.12,  lat: -0.04, span: 0.13, height: 0.12, tilt: 0.28,  thickness: 0.016, speed: 1.40, boost: 1.10 },
  // 北极与南极附近高纬磁环
  { lon: 1.48,  lat: 0.58,  span: 0.16, height: 0.14, tilt: 0.15,  thickness: 0.019, speed: 1.00, boost: 1.10 },
  { lon: -1.58, lat: -0.55, span: 0.17, height: 0.15, tilt: -0.22, thickness: 0.020, speed: 1.10, boost: 1.15 },
  // 背面活动区磁环（360° 旋转时可见）
  { lon: 1.62,  lat: 0.16,  span: 0.19, height: 0.19, tilt: 0.18,  thickness: 0.023, speed: 1.05, boost: 1.30 },
  { lon: -1.68, lat: -0.18, span: 0.18, height: 0.17, tilt: -0.28, thickness: 0.021, speed: 1.30, boost: 1.20 },
  { lon: 2.30,  lat: -0.28, span: 0.15, height: 0.14, tilt: 0.12,  thickness: 0.018, speed: 1.45, boost: 1.15 },
];

/**
 * 构建代码版太阳。
 *
 * @param {object} [opts]
 * @param {number} [opts.corona=1.25]   日冕 / 耀斑环强度
 * @param {number} [opts.activity=1.20] 日面耀斑与暗条对比
 * @returns {{
 *   group: THREE.Group,          // 单位半径，挂到调用方的 mesh 下
 *   body: THREE.Mesh,            // 日面本体（单位半径球）
 *   uniforms: object,            // uTime / uActivity / uCorona
 *   setRadius: (r:number)=>void, // 按场景太阳半径缩放整组
 *   setSpin: (rad:number)=>void, // 自转（绕 Y）
 *   dispose: ()=>void
 * }}
 */
export function buildCodeSun(opts = {}) {
  const uniforms = {
    uTime: { value: 0 },
    uActivity: { value: opts.activity ?? 1.20 },
    uCorona: { value: opts.corona ?? 1.25 },
  };

  const group = new THREE.Group();
  group.name = 'code-sun';

  /* ── 1. 日面本体 ── */
  const bodyMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: LAYER_VERT,
    fragmentShader: /* glsl */`
      uniform float uTime;
      uniform float uActivity;
      varying vec3 vNormalW;
      varying vec3 vPosW;
      varying vec3 vObjPos;
      ${NOISE_GLSL}

      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(cameraPosition - vPosW);
        float ndotv = clamp(dot(N, V), 0.0, 1.0);

        vec3 p = normalize(vObjPos);
        float t = uTime * 0.06;

        // 双层域扭曲：模拟极紫外磁场下的复杂等离子体漩涡
        vec3 q = vec3(
          fbm(p * 2.5 + vec3(t, -t * 0.6, t * 0.4)),
          fbm(p * 2.5 + vec3(-t * 0.5, t * 0.8, 3.1)),
          fbm(p * 2.5 + vec3(4.2, -t * 0.4, -t * 0.7))
        );

        vec3 r = vec3(
          fbm(p * 5.4 + 1.9 * q + vec3(0.0, t * 0.9, 1.7)),
          fbm(p * 5.4 + 1.9 * q + vec3(2.9, -t * 0.8, 0.0)),
          fbm(p * 5.4 + 1.9 * q + vec3(-1.4, 0.5, t * 0.7))
        );

        float baseNoise = fbm(p * 3.6 + 1.75 * r);
        float fineGranule = fbm(p * 19.0 + r * 2.4 - vec3(t * 1.5));
        float ridge = 1.0 - abs(snoise(p * 11.0 + q * 2.5));
        ridge = pow(clamp(ridge, 0.0, 1.0), 3.0);

        // 深褐暗条与冕洞阴影
        float filament = smoothstep(-0.38, 0.34, baseNoise * uActivity);

        // 活跃区强耀斑亮核（中低纬度高能磁重联亮斑，带局部脉动）
        float latMask = 1.0 - smoothstep(0.18, 0.84, abs(p.y));
        float activeField = fbm(p * 4.2 - 1.35 * q + vec3(1.5));
        float flarePulse = 0.85 + 0.25 * sin(uTime * 1.8 + activeField * 9.0);
        float flareCores = pow(clamp(activeField + 0.28, 0.0, 1.0), 3.6) * latMask * uActivity * flarePulse * 3.1;

        // 磁环足点微型亮丝
        float microFlares = pow(clamp(snoise(p * 14.0 - r * 2.0 + vec3(t * 0.8)) + 0.15, 0.0, 1.0), 5.0) * latMask * 1.4;

        float intensity = clamp(filament * 0.65 + fineGranule * 0.18 + ridge * 0.24 + flareCores + microFlares, 0.0, 2.2);

        // 极紫外 171A/304A 色阶
        vec3 colDark     = vec3(0.12, 0.018, 0.002);
        vec3 colDeepRed  = vec3(0.56, 0.085, 0.008);
        vec3 colOrange   = vec3(0.98, 0.36, 0.03);
        vec3 colGold     = vec3(1.00, 0.78, 0.22);
        vec3 colHotWhite = vec3(1.00, 0.98, 0.86);

        vec3 color = mix(colDark, colDeepRed, smoothstep(0.06, 0.30, intensity));
        color = mix(color, colOrange, smoothstep(0.28, 0.60, intensity));
        color = mix(color, colGold, smoothstep(0.58, 0.95, intensity));
        color = mix(color, colHotWhite, smoothstep(0.92, 1.48, intensity));

        // 强化极紫外临边增亮
        float limbFactor = 1.0 - ndotv;
        float limbGlow = pow(limbFactor, 2.8) * smoothstep(0.0, 0.98, limbFactor);
        float edgeRim = pow(limbFactor, 5.5);
        vec3 limbColor = mix(vec3(1.0, 0.42, 0.04), vec3(1.0, 0.88, 0.42), edgeRim);
        color += limbColor * limbGlow * 0.95;

        float softEdge = smoothstep(0.0, 0.06, ndotv);
        color *= mix(0.82, 1.0, softEdge);

        gl_FragColor = vec4(color, 1.0);
      }
    `,
    toneMapped: false,
  });
  const body = new THREE.Mesh(new THREE.SphereGeometry(1.0, 128, 128), bodyMat);
  body.name = 'code-sun-body';
  group.add(body);

  /* ── 2. 火焰绒边日冕壳（1.28 倍半径，BackSide） ── */
  const coronaMat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    vertexShader: LAYER_VERT,
    fragmentShader: /* glsl */`
      uniform float uTime;
      uniform float uCorona;
      varying vec3 vNormalW;
      varying vec3 vPosW;
      varying vec3 vObjPos;
      ${NOISE_GLSL}

      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(cameraPosition - vPosW);
        float viewDot = clamp(dot(-N, V), 0.0, 1.0);

        // 球体半径 1.0 在 1.28 外壳上对应的归一化屏幕径向距离
        float sinTheta = sqrt(max(0.0, 1.0 - viewDot * viewDot));
        float rNorm = sinTheta * 1.28;
        float h = max(0.0, rNorm - 0.985);

        vec3 dir = normalize(vObjPos);
        float t = uTime * 0.09;

        vec3 warp = vec3(
          fbm(dir * 4.5 + vec3(t, -t * 0.4, t * 0.3)),
          fbm(dir * 4.5 + vec3(-t * 0.5, t * 0.6, 2.1)),
          fbm(dir * 4.5 + vec3(1.7, -t * 0.3, -t * 0.5))
        );

        float n1 = fbm(dir * 6.5 + 1.1 * warp + vec3(t * 0.5));
        float n2 = fbm(dir * 13.5 - 0.8 * warp - vec3(t * 0.7));
        float plume = clamp(0.72 + 0.36 * n1 + 0.22 * n2, 0.25, 1.45);

        float innerRim = exp(-h * 24.0 * (1.12 - 0.28 * n1));
        float midCorona = exp(-h * 9.8) * plume;
        float outerHalo = exp(-h * 5.2) * (0.6 + 0.4 * n1);

        // 球壳外缘彻底平滑归零，避免截断硬边
        float outerFade = smoothstep(0.0, 0.34, viewDot);

        float alpha = (innerRim * 1.15 + midCorona * 0.78 + outerHalo * 0.32) * outerFade * uCorona;
        vec3 colCore  = vec3(1.00, 0.76, 0.24);
        vec3 colMid   = vec3(0.98, 0.36, 0.03);
        vec3 colOuter = vec3(0.75, 0.14, 0.01);

        vec3 col = mix(colOuter, colMid, clamp(midCorona * 1.25, 0.0, 1.0));
        col = mix(col, colCore, clamp(innerRim * 1.15, 0.0, 1.0));

        gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
      }
    `,
    toneMapped: false,
  });
  const corona = new THREE.Mesh(new THREE.SphereGeometry(1.28, 128, 128), coronaMat);
  corona.name = 'code-sun-corona';
  corona.renderOrder = 1;
  group.add(corona);

  /* ── 3. 远场暖橙大气散射辉光（billboard） ── */
  const glowMat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mvCenter.xy += position.xy;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uCorona;
      varying vec2 vUv;
      void main() {
        float d = length(vUv) * 1.9;
        if (d > 1.9) discard;
        float h = max(0.0, d - 0.96);
        float glow = exp(-h * 5.8) * smoothstep(1.9, 1.02, d);
        vec3 col = vec3(0.92, 0.28, 0.03) * glow * 0.46 * uCorona;
        gl_FragColor = vec4(col, clamp(glow * 0.5, 0.0, 1.0));
      }
    `,
    toneMapped: false,
  });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 3.8), glowMat);
  glow.name = 'code-sun-glow';
  glow.renderOrder = 0;
  // ⚠️ 顶点着色器把顶点偏移到「视图空间中心 + position.xy」，
  //    包围球完全不对，frustumCulled 必须关掉，否则会随机消失。
  glow.frustumCulled = false;
  group.add(glow);

  /* ── 4. 日珥磁力环（12 组 × 2 层） ── */
  const prominenceGroup = new THREE.Group();
  prominenceGroup.name = 'code-sun-prominences';
  group.add(prominenceGroup);

  const tubeMats = [];
  LOOP_CONFIGS.forEach((cfg, idx) => {
    const phi = Math.PI / 2 - cfg.lat;
    const theta = cfg.lon;
    const centerDir = new THREE.Vector3(
      Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta)
    ).normalize();

    const upRef = Math.abs(centerDir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const tangent1 = new THREE.Vector3().crossVectors(upRef, centerDir).normalize();
    const tangent2 = new THREE.Vector3().crossVectors(centerDir, tangent1).normalize();

    const axis = tangent1.clone().multiplyScalar(Math.cos(cfg.tilt))
      .add(tangent2.clone().multiplyScalar(Math.sin(cfg.tilt))).normalize();
    const normalArch = new THREE.Vector3().crossVectors(centerDir, axis).normalize();

    const p0 = centerDir.clone().multiplyScalar(0.98).addScaledVector(axis, -cfg.span);
    const p1 = centerDir.clone().multiplyScalar(1.0 + cfg.height * 0.85)
      .addScaledVector(axis, -cfg.span * 0.68)
      .addScaledVector(normalArch, cfg.height * 0.28);
    const p2 = centerDir.clone().multiplyScalar(1.0 + cfg.height * 0.85)
      .addScaledVector(axis, cfg.span * 0.68)
      .addScaledVector(normalArch, cfg.height * 0.28);
    const p3 = centerDir.clone().multiplyScalar(0.98).addScaledVector(axis, cfg.span);

    const curve = new THREE.CubicBezierCurve3(p0, p1, p2, p3);

    // 外层等离子体弥散包络管 + 内层高亮度磁力细丝核心
    [
      { radiusMult: 1.85, alphaMult: 0.48, isCore: 0.0 },
      { radiusMult: 0.82, alphaMult: 1.15, isCore: 1.0 },
    ].forEach((layer) => {
      const tubeGeo = new THREE.TubeGeometry(curve, 56, cfg.thickness * layer.radiusMult, 14, false);
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: uniforms.uTime,
          uCorona: uniforms.uCorona,
          uSeed: { value: idx * 3.7 + layer.isCore * 1.9 },
          uSpeed: { value: cfg.speed },
          uBoost: { value: cfg.boost * layer.alphaMult },
          uIsCore: { value: layer.isCore },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */`
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vPosW;
          void main() {
            vUv = uv;
            vec4 worldPos = modelMatrix * vec4(position, 1.0);
            vPosW = worldPos.xyz;
            vNormalW = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          }
        `,
        fragmentShader: /* glsl */`
          uniform float uTime;
          uniform float uCorona;
          uniform float uSeed;
          uniform float uSpeed;
          uniform float uBoost;
          uniform float uIsCore;
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vPosW;
          ${NOISE_GLSL}

          void main() {
            vec3 N = normalize(vNormalW);
            vec3 V = normalize(cameraPosition - vPosW);
            float rim = pow(clamp(dot(N, V), 0.0, 1.0), mix(1.6, 1.1, uIsCore));

            // 沿磁力线高速喷涌的等离子体细丝
            float flow = snoise(vec3(vUv.x * 6.5 - uTime * 0.42 * uSpeed, vUv.y * 4.0, uSeed));
            float fine = snoise(vec3(vUv.x * 15.0 + uTime * 0.30, vUv.y * 7.0, uSeed + 2.5));

            // 磁环根部锚定渐隐，同时足点处格外炽亮
            float archFade = sin(vUv.x * 3.14159265);
            archFade = pow(clamp(archFade, 0.0, 1.0), 0.42);
            float footHotspot = exp(-min(vUv.x, 1.0 - vUv.x) * 14.0) * 0.65;

            float strand = smoothstep(-0.32, 0.55, flow * 0.68 + fine * 0.32);
            float pulse = 0.88 + 0.18 * sin(uTime * 1.4 * uSpeed + uSeed);
            float alpha = rim * archFade * (0.45 + 0.65 * strand + footHotspot) * pulse * uBoost * uCorona;

            vec3 colOuter = vec3(0.98, 0.30, 0.02);
            vec3 colInner = mix(vec3(1.0, 0.72, 0.18), vec3(1.0, 0.96, 0.72), uIsCore * strand);
            vec3 col = mix(colOuter, colInner, clamp(strand * rim + footHotspot, 0.0, 1.0));

            gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
          }
        `,
        toneMapped: false,
      });
      tubeMats.push(mat);
      const m = new THREE.Mesh(tubeGeo, mat);
      m.renderOrder = 2;
      prominenceGroup.add(m);
    });
  });

  return {
    group,
    body,
    uniforms,
    /** 按场景太阳半径缩放整组（几何体都是单位半径） */
    setRadius(r) { group.scale.setScalar(r); },
    /** 自转：绕 Y 轴（单位弧度） */
    setSpin(rad) { group.rotation.y = rad; },
    dispose() {
      group.traverse((o) => {
        if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); }
      });
    },
  };
}
