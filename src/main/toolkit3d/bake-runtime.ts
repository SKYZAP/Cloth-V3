export const BAKE_RUNTIME = String.raw`const pull = async (url, as, held) => {
  if (held) return as === 'json' ? JSON.parse(new TextDecoder().decode(held)) : new Uint8Array(held);
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not load ' + url + ' (' + r.status + ')');
  return as === 'json' ? r.json() : new Uint8Array(await r.arrayBuffer());
};

function readHdr(THREE, buf, flip) {
  let at = 0;
  const line = () => { let s = ''; while (at < buf.length && buf[at] !== 10) s += String.fromCharCode(buf[at++]); at++; return s; };
  while (line() !== '') if (at >= buf.length) throw new Error('Not an .hdr file');
  const [, h, w] = /-Y (\d+) \+X (\d+)/.exec(line()).map(Number);
  const out = new Uint16Array(w * h * 4), row = new Uint8Array(w * 4), one = THREE.DataUtils.toHalfFloat(1);
  for (let y = 0; y < h; y++) {
    if (w >= 8 && buf[at] === 2 && buf[at + 1] === 2) {
      at += 4;
      for (let c = 0; c < 4; c++) for (let x = 0; x < w;) {
        const n = buf[at++];
        if (n > 128) { for (let i = 0; i < n - 128; i++) row[x++ * 4 + c] = buf[at]; at++; }
        else for (let i = 0; i < n; i++) row[x++ * 4 + c] = buf[at++];
      }
    } else { row.set(buf.subarray(at, at + w * 4)); at += w * 4; }
    for (let x = 0, o = (flip ? h - 1 - y : y) * w * 4; x < w; x++, o += 4) {
      const e = row[x * 4 + 3], k = e ? 2 ** (e - 136) : 0;
      for (let c = 0; c < 3; c++) out[o + c] = THREE.DataUtils.toHalfFloat(Math.min(65000, (row[x * 4 + c] + 0.5) * k));
      out[o + 3] = one;
    }
  }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export async function loadBake({ THREE, GLTFLoader, renderer, url = './', files = {}, reflections = 1 }) {
  const base = url.endsWith('/') ? url : url + '/';
  const get = (name, as) => pull(base + name, as, files[name]);
  const info = await get('bake.json', 'json');
  const picture = files[info.direction] ? URL.createObjectURL(new Blob([files[info.direction]], { type: 'image/png' })) : base + info.direction;
  const [gltf, direction, maps, pictures] = await Promise.all([
    get(info.scene).then((b) => new GLTFLoader().parseAsync(b.buffer, base)),
    new THREE.TextureLoader().loadAsync(picture),
    Promise.all(info.lightmaps.map(async (l) => readHdr(THREE, await get(l.file), false))),
    Promise.all(info.probes.map(async (p) => readHdr(THREE, await get(p.file), true)))
  ]);
  if (files[info.direction]) URL.revokeObjectURL(picture);
  direction.flipY = false;
  direction.colorSpace = THREE.NoColorSpace;
  direction.generateMipmaps = false;
  direction.minFilter = THREE.LinearFilter;
  const extra = maps.slice(1), levels = maps.map(() => 1), panels = {}, level = { value: 1 };
  maps[0].channel = 1;
  const pmrem = pictures.length ? new THREE.PMREMGenerator(renderer) : null;
  const probes = info.probes.map((p, i) => {
    pictures[i].mapping = THREE.EquirectangularReflectionMapping;
    const env = pmrem.fromEquirectangular(pictures[i]).texture;
    pictures[i].dispose();
    return { env, at: new THREE.Vector3(...p.at), min: new THREE.Vector3(...p.min), max: new THREE.Vector3(...p.max) };
  });
  pmrem?.dispose();
  const shared = { bakeDirection: { value: direction }, bakeLevel: level, bakeExtra: { value: levels.slice(1) } };
  extra.forEach((t, i) => { shared['bakeMap' + i] = { value: t }; });
  const inside = (p, v) => v.x > p.min.x - .1 && v.x < p.max.x + .1 && v.z > p.min.z - .1 && v.z < p.max.z + .1;
  const nearest = (v) => probes.reduce((best, p, i) => { const d = p.at.distanceTo(v) + (inside(p, v) ? 0 : 1000); return d < best.d ? { d, i } : best; }, { d: Infinity, i: 0 }).i;

  const variants = new Map();
  const bakedMaterial = (source, probe) => {
    const key = source.uuid + ':' + probe;
    if (variants.has(key)) return variants.get(key);
    const m = source.clone(), p = probes[probe];
    if (m.transparent) { m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; }
    if (m.emissiveIntensity > 1 || m.emissive?.getHex()) {
      const group = source.userData.lightGroup ?? 'steady';
      (panels[group] ??= []).push({ m, full: m.emissiveIntensity });
    }
    if (m.isMeshStandardMaterial) {
      m.lightMap = maps[0];
      if (p) { m.envMap = p.env; m.envMapIntensity = reflections; }
      m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, shared);
        if (p) Object.assign(s.uniforms, { probeAt: { value: p.at }, probeMin: { value: p.min }, probeMax: { value: p.max } });
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBakeWorld;').replace('#include <project_vertex>', '#include <project_vertex>\nvBakeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        const pars = 'varying vec3 vBakeWorld;\nuniform sampler2D bakeDirection;\nuniform float bakeLevel;\n'
          + (extra.length ? 'uniform float bakeExtra[' + extra.length + '];\n' + extra.map((_, i) => 'uniform sampler2D bakeMap' + i + ';').join('\n') + '\n' : '')
          + (p ? 'uniform vec3 probeAt, probeMin, probeMax;\nvec3 intoRoom(vec3 d) { vec3 q = clamp(vBakeWorld, probeMin + .01, probeMax - .01), f = max((probeMax - q) / d, (probeMin - q) / d); return q + d * min(min(f.x, f.y), f.z) - probeAt; }\n' : '');
        s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + pars)
          .replace('#include <envmap_physical_pars_fragment>', THREE.ShaderChunk.envmap_physical_pars_fragment.replace('envMapRotation * reflectVec', p ? 'envMapRotation * intoRoom(reflectVec + 1e-5)' : 'envMapRotation * reflectVec'))
          .replace('#include <lights_fragment_maps>',
            '#if defined(RE_IndirectDiffuse) && defined(USE_LIGHTMAP)\n'
            + 'vec3 bakeLight = texture2D(lightMap, vLightMapUv).rgb * bakeLevel;\n'
            + extra.map((_, i) => 'bakeLight += texture2D(bakeMap' + i + ', vLightMapUv).rgb * bakeExtra[' + i + '];\n').join('')
            + 'vec3 bakeToward = texture2D(bakeDirection, vLightMapUv).rgb * 2.0 - 1.0;\n'
            + 'float bakeBump = (0.25 + dot(inverseTransformDirection(normal, viewMatrix), bakeToward)) / max(0.25, 0.25 + dot(inverseTransformDirection(nonPerturbedNormal, viewMatrix), bakeToward));\n'
            + 'irradiance += bakeLight * clamp(bakeBump, 0.0, 2.0);\n#endif\n'
            + '#if defined(USE_ENVMAP) && defined(RE_IndirectSpecular)\nradiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) * bakeLevel;\n#endif\n');
      };
      m.customProgramCacheKey = () => 'cloth-bake-' + extra.length + '-' + !!p;
    }
    variants.set(key, m);
    return m;
  };

  const meshes = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => { if (o.isMesh && o.geometry.attributes.uv1) meshes.push(o); });
  const v = new THREE.Vector3();
  for (const mesh of meshes) {
    const g = mesh.geometry, box = new THREE.Box3().setFromObject(mesh);
    if (probes.length < 2 || box.getSize(v).length() < 4) { mesh.material = bakedMaterial(mesh.material, probes.length ? nearest(box.getCenter(v)) : 0); continue; }
    const buckets = probes.map(() => []), idx = g.index.array, pos = g.attributes.position, nor = g.attributes.normal;
    for (let i = 0; i < idx.length; i += 3) {
      v.set(0, 0, 0);
      for (let k = 0; k < 3; k++) for (const c of ['x', 'y', 'z']) v[c] += pos['get' + c.toUpperCase()](idx[i + k]) / 3 + nor['get' + c.toUpperCase()](idx[i + k]) * .05;
      buckets[nearest(v.applyMatrix4(mesh.matrixWorld))].push(idx[i], idx[i + 1], idx[i + 2]);
    }
    const source = mesh.material, used = buckets.map((b, i) => ({ b, i })).filter((e) => e.b.length);
    let start = 0;
    g.clearGroups();
    used.forEach((e, n) => { g.addGroup(start, e.b.length, n); start += e.b.length; });
    g.setIndex(used.flatMap((e) => e.b));
    mesh.material = used.map((e) => bakedMaterial(source, e.i));
  }
  return {
    scene: gltf.scene,
    info,
    groups: info.lightmaps.map((l) => l.group),
    setGroup(name, amount) {
      const i = info.lightmaps.findIndex((l) => l.group === name);
      if (i < 0) throw new Error('No light group ' + name + '. Groups: ' + info.lightmaps.map((l) => l.group).join(', '));
      levels[i] = amount;
      level.value = levels[0];
      for (let k = 1; k < levels.length; k++) shared.bakeExtra.value[k - 1] = levels[k];
      for (const p of panels[name] ?? []) p.m.emissiveIntensity = p.full * amount;
    }
  };
}
`
