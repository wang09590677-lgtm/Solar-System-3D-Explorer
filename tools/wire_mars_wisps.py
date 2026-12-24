import os
R = r'D:\自研游戏\太阳系'

p = os.path.join(R, 'src', 'dynamics.js')
s = open(p, encoding='utf-8').read()
start = s.index('export function makeMarsIceClouds(radius, cloudMap) {')
end = s.index('\n/**', start + 20)
new_fn = '''export function makeMarsIceClouds(radius, cloudMap) {
  const geo = new THREE.SphereGeometry(radius, 96, 64);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uCloudMap: { value: cloudMap || null },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uOpacity: { value: 1.18 },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldN;
      void main() {
        vUv = uv;
        vWorldN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D uCloudMap;
      uniform vec3 uSunDir;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldN;
      void main() {
        // 预烘焙 4K 冰晶云 alpha：湍流等值线丝缕 + 山脊晨云 + 极冠雾领（一次纹理采样，零高频数值噪声开销）
        float a = texture2D(uCloudMap, vUv + vec2(uTime * 0.00035, 0.0)).r * uOpacity;
        if (a < 0.004) discard;
        float ndl = dot(normalize(vWorldN), normalize(uSunDir));
        float day = smoothstep(-0.14, 0.24, ndl);
        // 水汽冰晶瑞利散射偏冷银蓝白，正面受光最亮、晨昏线处柔和变淡
        float shade = 0.52 + 0.68 * max(ndl, 0.0);
        vec3 col = vec3(0.93, 0.97, 1.05) * shade * mix(0.006, 1.0, day);
        gl_FragColor = vec4(col, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return { mesh, mat };
}

'''
s = s[:start] + new_fn + s[end:]
open(p, 'w', encoding='utf-8').write(s)
print('makeMarsIceClouds replaced with texture-sampled version')

sp = os.path.join(R, 'src', 'scene.js')
ss = open(sp, encoding='utf-8').read()
old = "const marsCloudTexPromise = loadDirectTexture('textures/mars_clouds_4k.jpg', { srgb: false, anisotropy: maxAniso });"
assert ss.count(old) == 1
ss = ss.replace(old, "const marsCloudTexPromise = loadDirectTexture('textures/mars_wisps_4k.jpg', { srgb: false, anisotropy: maxAniso });")
open(sp, 'w', encoding='utf-8').write(ss)
print('marsCloudTexPromise now loads mars_wisps_4k.jpg')
