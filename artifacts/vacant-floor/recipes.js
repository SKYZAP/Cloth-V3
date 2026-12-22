// boxes: [{ min: [x,y,z], max: [x,y,z], albedo: [r,g,b], faces? }] — walls, floor slab and ceiling slab, in metres.
//   albedo = average LINEAR color of that surface's texture. faces = visible sides only: 0 +x, 1 -x, 2 +y, 3 -y, 4 +z, 5 -z.
// lights: [{ center: [x,y,z], halfX, halfZ, color: [r,g,b] }] — panels facing down, center.y ~1 cm below the ceiling.
function createLightBake(renderer, { boxes, lights, texel = 0.1, passes = 384 }) {
  const AX = [[1, 2], [2, 0], [0, 1]], n = boxes.length, charts = [];
  boxes.forEach((b, i) => (b.faces ?? [0, 1, 2, 3, 4, 5]).forEach((f) => {
    const a = f >> 1, [u, v] = AX[a], w = Math.max(2, Math.ceil((b.max[u] - b.min[u]) / texel)), h = Math.max(2, Math.ceil((b.max[v] - b.min[v]) / texel));
    charts.push({ i, f, a, u, v, w, h });
  }));
  charts.sort((p, q) => q.h - p.h);
  const area = charts.reduce((s, c) => s + (c.w + 2) * (c.h + 2), 0), widest = Math.max(...charts.map((c) => c.w + 2));
  const W = Math.max(widest, Math.ceil(Math.sqrt(area) * 1.08));
  let px = 0, py = 0, row = 0;
  for (const c of charts) { if (px + c.w + 2 > W) { px = 0; py += row; row = 0; } c.x = px + 1; c.y = py + 1; px += c.w + 2; row = Math.max(row, c.h + 2); }
  const H = py + row;
  if (Math.max(W, H) > renderer.capabilities.maxTextureSize) throw new Error('Lightmap atlas is too large: raise texel or list only visible faces');

  const data = (arr, w, h) => { const t = new THREE.DataTexture(arr, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
  const pos = new Float32Array(W * H * 4), rect = new Float32Array(n * 6 * 4), box = new Float32Array(n * 3 * 4), lamp = new Float32Array(lights.length * 2 * 4);
  boxes.forEach((b, i) => { box.set(b.min, i * 12); box.set(b.max, i * 12 + 4); box.set(b.albedo, i * 12 + 8); });
  lights.forEach((l, i) => { lamp.set([...l.center, l.halfX], i * 8); lamp.set([...l.color, l.halfZ], i * 8 + 4); });
  for (const c of charts) {
    const b = boxes[c.i]; rect.set([c.x, c.y, c.w, c.h], (c.i * 6 + c.f) * 4);
    for (let y = -1; y <= c.h; y++) for (let x = -1; x <= c.w; x++) {
      const p = [0, 0, 0], at = (k, q, m) => b.min[k] + (b.max[k] - b.min[k]) * (Math.min(m - 1, Math.max(0, q)) + 0.5) / m;
      p[c.a] = c.f & 1 ? b.min[c.a] - 0.002 : b.max[c.a] + 0.002; p[c.u] = at(c.u, x, c.w); p[c.v] = at(c.v, y, c.h);
      const inside = boxes.some((o) => p.every((q, k) => q > o.min[k] && q < o.max[k]));
      pos.set([...p, inside ? 0 : c.f + 1], ((c.y + y) * W + c.x + x) * 4);
    }
  }

  const target = (filter, type) => new THREE.WebGLRenderTarget(W, H, { type, minFilter: filter, magFilter: filter, depthBuffer: false });
  let read = target(THREE.NearestFilter, THREE.FloatType), write = target(THREE.NearestFilter, THREE.FloatType), pass = 0;
  const out = target(THREE.LinearFilter, THREE.HalfFloatType);
  const vertexShader = 'void main(){gl_Position=vec4(position.xy,0.,1.);}';
  const bakeMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    uniforms: { uPos: { value: data(pos, W, H) }, uBox: { value: data(box, 3, n) }, uRect: { value: data(rect, 6, n) }, uLamp: { value: data(lamp, 2, Math.max(1, lights.length)) }, uPrev: { value: null }, uPass: { value: 0 } },
    vertexShader: 'in vec3 position;' + vertexShader,
    fragmentShader: `precision highp float;precision highp int;precision highp sampler2D;
uniform sampler2D uPos,uBox,uRect,uLamp,uPrev;uniform int uPass;out vec4 o;uint rs;
float R(){rs=rs*747796405u+2891336453u;uint x=((rs>>((rs>>28u)+4u))^rs)*277803737u;return float((x>>22u)^x)/4294967296.;}
vec3 B(int i,int k){return texelFetch(uBox,ivec2(k,i),0).rgb;}
bool blocked(vec3 p,vec3 d,float far){vec3 r=1./d;for(int i=0;i<${n};i++){vec3 a=(B(i,0)-p)*r,b=(B(i,1)-p)*r,s=min(a,b),e=max(a,b);float t0=max(max(s.x,s.y),s.z),t1=min(min(e.x,e.y),e.z);if(t0<=t1&&t0>0.&&t0<far)return true;}return false;}
vec3 bounce(vec3 p,vec3 d){vec3 r=1./d;float best=1e9;int id=-1;
 for(int i=0;i<${n};i++){vec3 a=(B(i,0)-p)*r,b=(B(i,1)-p)*r,s=min(a,b),e=max(a,b);float t0=max(max(s.x,s.y),s.z),t1=min(min(e.x,e.y),e.z);if(t0<=t1&&t0>0.&&t0<best){best=t0;id=i;}}
 if(id<0)return vec3(0);vec3 lo=B(id,0),hi=B(id,1),h=p+d*best,q=min(abs(h-lo),abs(h-hi));int a=q.x<q.y&&q.x<q.z?0:q.y<q.z?1:2;
 vec4 c=texelFetch(uRect,ivec2(a*2+(d[a]>0.?1:0),id),0);if(c.z<1.)return vec3(0);int u=(a+1)%3,v=(a+2)%3;
 vec2 f=clamp((vec2(h[u],h[v])-vec2(lo[u],lo[v]))/(vec2(hi[u],hi[v])-vec2(lo[u],lo[v])),0.,.9999);
 return B(id,2)*texelFetch(uPrev,ivec2(c.xy+f*c.zw),0).rgb;}
void main(){ivec2 px=ivec2(gl_FragCoord.xy);vec4 g=texelFetch(uPos,px,0);int f=int(g.w+.5)-1;if(f<0){o=vec4(0);return;}
 rs=uint(px.x)*1973u+uint(px.y)*9277u+uint(uPass)*26699u+7u;R();R();vec3 p=g.xyz,n=vec3(0);n[f/2]=(f&1)==1?-1.:1.;
 vec3 E=vec3(0),pickE=vec3(0),pickD=vec3(0,1,0);float sum=0.,pickW=0.,pickR=0.;
 for(int i=0;i<${lights.length};i++){vec4 a=texelFetch(uLamp,ivec2(0,i),0),b=texelFetch(uLamp,ivec2(1,i),0);vec3 d=a.xyz+vec3((R()*2.-1.)*a.w,0,(R()*2.-1.)*b.w)-p;float r=length(d);d/=r;
  float k=max(dot(n,d),0.)*max(d.y,0.)*4.*a.w*b.w/max(r*r,.01),w=k*max(b.r,max(b.g,b.b));if(w<=0.)continue;sum+=w;if(R()*sum<w){pickE=b.rgb*k;pickD=d;pickW=w;pickR=r;}}
 if(sum>0.&&!blocked(p,pickD+1e-6,pickR-.004))E+=pickE*sum/pickW;
 vec3 t=abs(n.y)>.5?vec3(1,0,0):vec3(0,1,0),s=cross(n,t);float u=R(),a=6.2831853*R(),r=sqrt(u);E+=bounce(p,normalize(t*cos(a)*r+s*sin(a)*r+n*sqrt(1.-u))+1e-6);
 o=vec4(mix(texelFetch(uPrev,px,0).rgb,min(E,vec3(500)),2./float(uPass+2)),1);}`
  });
  const spreadMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: { uPrev: { value: null } }, vertexShader: 'in vec3 position;' + vertexShader,
    fragmentShader: `precision highp float;precision highp sampler2D;uniform sampler2D uPrev;out vec4 o;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 c=texelFetch(uPrev,p,0);if(c.a<.5){vec4 s=vec4(0);for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec4 q=texelFetch(uPrev,clamp(p+ivec2(x,y),ivec2(0),textureSize(uPrev,0)-1),0);s+=q*q.a/float(1+x*x+y*y);}c=s.a>0.?s/s.a:vec4(0);}o=vec4(c.rgb,1);}`
  });
  const cam = new THREE.Camera(), tri = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)), bakeMat);
  tri.frustumCulled = false;
  const draw = (mat, to) => { const old = renderer.getRenderTarget(); tri.material = mat; renderer.setRenderTarget(to); renderer.render(tri, cam); renderer.setRenderTarget(old); };

  return {
    texture: out.texture, width: W, height: H,
    get progress() { return Math.min(1, pass / passes); },
    step(count = 4) {
      if (pass >= passes) return true;
      for (let k = 0; k < count && pass < passes; k++) { bakeMat.uniforms.uPrev.value = read.texture; bakeMat.uniforms.uPass.value = pass++; draw(bakeMat, write); [read, write] = [write, read]; }
      spreadMat.uniforms.uPrev.value = read.texture; draw(spreadMat, out);
      return pass >= passes;
    },
    mesh(i, material) {
      const b = boxes[i], p = [], nor = [], uv = [], uv1 = [], idx = [];
      for (const c of charts) {
        if (c.i !== i) continue;
        const base = p.length / 3, neg = c.f & 1, nn = [0, 0, 0]; nn[c.a] = neg ? -1 : 1;
        for (const [s, t] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
          const q = [0, 0, 0]; q[c.a] = neg ? b.min[c.a] : b.max[c.a]; q[c.u] = s ? b.max[c.u] : b.min[c.u]; q[c.v] = t ? b.max[c.v] : b.min[c.v];
          p.push(...q); nor.push(...nn); uv.push(c.a === 0 ? q[2] : q[0], c.a === 1 ? q[2] : q[1]); uv1.push((c.x + s * c.w) / W, (c.y + t * c.h) / H);
        }
        idx.push(...(neg ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]).map((k) => k + base));
      }
      const g = new THREE.BufferGeometry(); g.setIndex(idx);
      for (const [name, arr, size] of [['position', p, 3], ['normal', nor, 3], ['uv', uv, 2], ['uv1', uv1, 2]]) g.setAttribute(name, new THREE.Float32BufferAttribute(arr, size));
      out.texture.channel = 1; material.lightMap = out.texture; material.lightMapIntensity = 1;
      return new THREE.Mesh(g, material);
    }
  };
}

function hash2i(ix, iy, seed) {
  let n = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function tileableFbm(u, v, basePeriod = 8, octaves = 4, seed = 1) {
  let sum = 0, amp = 0.55, norm = 0, p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    const x = u * p, y = v * p, ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const x0 = ((ix % p) + p) % p, x1 = (x0 + 1) % p, y0 = ((iy % p) + p) % p, y1 = (y0 + 1) % p;
    const a = hash2i(x0, y0, seed + o * 97), b = hash2i(x1, y0, seed + o * 97);
    const c = hash2i(x0, y1, seed + o * 97), d = hash2i(x1, y1, seed + o * 97);
    sum += ((a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy) * amp;
    norm += amp; amp *= 0.5; p *= 2;
  }
  return sum / norm;
}
function heightToNormalCanvas(heightData, size, strength = 2.4) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d'), out = ctx.createImageData(size, size);
  const at = (x, y) => heightData[((y + size) % size) * size + ((x + size) % size)] / 255;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (at(x+1,y-1) + 2*at(x+1,y) + at(x+1,y+1) - at(x-1,y-1) - 2*at(x-1,y) - at(x-1,y+1)) * strength;
    const dy = (at(x-1,y+1) + 2*at(x,y+1) + at(x+1,y+1) - at(x-1,y-1) - 2*at(x,y-1) - at(x+1,y-1)) * strength;
    const inv = 1 / Math.hypot(dx, dy, 1), i = (y * size + x) * 4;
    out.data[i] = (-dx*inv*0.5 + 0.5)*255; out.data[i+1] = (-dy*inv*0.5 + 0.5)*255;
    out.data[i+2] = (inv*0.5 + 0.5)*255; out.data[i+3] = 255;
  }
  ctx.putImageData(out, 0, 0); return c;
}
