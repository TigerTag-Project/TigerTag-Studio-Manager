#version 300 es
// The camera picture of a demo print: a path-traced printer (scripts/demo-render-prints.mjs).
// Units: centimetres. The nozzle tip is always at y = 0 (a CoreXY: the bed goes down as the
// object grows), so the object stands on the bed at y = -uH.
precision highp float;
precision highp int;
layout(location=0) out vec4 outColor;    // light, and how much of the pixel is the object (thumbnail)
layout(location=1) out vec4 outAlbedo;   // guides for the denoiser (page.js): surface colour,
layout(location=2) out vec4 outNormal;   // direction and distance of what the pixel shows

uniform vec2  uRes;
uniform int   uPass;        // which batch of samples (one draw call each)
uniform int   uSpp;         // samples in this batch
uniform vec4  uHead;        // head x, z at the shutter's opening, x, z at its closing
uniform float uH;           // printed height
uniform float uFull;        // the finished object's height
uniform int   uShape;       // 0 cube, 1 vase, 2 tower, 3 planter
uniform int   uDone;        // 1: finished (closed top)
uniform int   uTower;       // 1: a prime tower stands beside the object
uniform vec3  uCol[4];      // filament colours (linear)
uniform vec4  uBand;        // where each colour starts, 0..1 of the full height
uniform float uGloss;       // filament roughness
uniform int   uThumb;       // 1: the object alone in a white studio, on nothing (the slicer's thumbnail)
vec4 gA, gN;

const float PI = 3.14159265;
const float FAR = 1e4;

// ── Random numbers: the same sequence for a pixel in every frame, so what noise is
//    left stays still like a texture and costs the video nothing ─────────────────
uvec3 gSeed;
uvec3 pcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 rnd3() { gSeed = pcg3(gSeed); return vec3(gSeed) * (1.0 / 4294967296.0); }
float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}

// ── The printed object ──────────────────────────────────────────────────────
float sdBox2(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float seg2(vec2 p, vec2 a, vec2 b) { vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float ngon(float a, float n) { float k = 2.0 * PI / n; return cos(PI / n) / cos(mod(a, k) - PI / n); }

// Signed distance (about) to the outline at height y: the four objects.
float outline(vec2 p, float y) {
  float h = y / uFull;
  if (uShape == 0) return sdBox2(p, vec2(3.6), 0.12);
  float a = atan(p.y, p.x), rho = length(p);
  if (uShape == 1) {
    float R = 2.35 + 1.55 * sin(h * 3.6 + 0.35) * (1.0 - 0.25 * h) + 0.5 * h;
    float r = R * (1.0 + 0.085 * cos(9.0 * (a + 1.5 * h)));
    return (rho - r) * 0.8;
  }
  if (uShape == 2) return sdBox2(rot(1.9 * h) * p, vec2(mix(3.1, 1.9, h)), 0.35) * 0.93;
  float R = mix(3.2, 4.7, h), f = abs(fract(h * 2.0) * 2.0 - 1.0);
  return (rho - R * mix(ngon(a, 9.0), ngon(a + PI / 9.0, 9.0), f)) * 0.86;
}
bool hollow() { return uShape == 1 || uShape == 3; }

// Letters cut into the calibration cube, as on every calibration cube.
float letters(vec3 p) {
  float d = FAR;
  vec2 q = vec2(p.x, p.y - uFull * 0.5);
  d = min(d, max(min(seg2(q, vec2(-1.3, -1.7), vec2(1.3, 1.7)), seg2(q, vec2(1.3, -1.7), vec2(-1.3, 1.7))) - 0.36, abs(p.z - 3.6) - 0.22));
  q = vec2(-p.z, p.y - uFull * 0.5);
  float yy = min(min(seg2(q, vec2(0.0, -1.7), vec2(0.0, 0.1)), seg2(q, vec2(0.0, 0.1), vec2(1.3, 1.7))), seg2(q, vec2(0.0, 0.1), vec2(-1.3, 1.7)));
  return min(d, max(yy - 0.36, abs(p.x - 3.6) - 0.22));
}
const vec3 TOWER = vec3(8.4, 0.0, -5.2);

// Walls, sparse infill seen from above, closed floor (and top once finished).
float printed(float d2, vec2 xz, float y, float wall, float cell) {
  float shell = abs(d2 + wall * 0.5) - wall * 0.5;
  float d = min(shell, max(d2, y - 0.14));
  if (cell > 0.0) {
    vec2 g = abs(fract((rot(PI * 0.25) * xz) / cell) - 0.5) * cell;
    d = min(d, max(d2 + wall * 0.5, min(g.x, g.y) - 0.045));
    if (uDone == 1) d = min(d, max(d2, uFull - 0.14 - y));
  }
  return d;
}
float mapObject(vec3 p) {                    // p.y = height above the bed
  float d = FAR;
  float b = printed(outline(p.xz, p.y), p.xz, p.y, hollow() ? (uShape == 1 ? 0.14 : 0.34) : 0.2, hollow() ? 0.0 : 1.05);
  if (uShape == 0) b = max(b, -letters(p));
  d = b;
  if (uTower == 1) { vec3 q = p - TOWER; d = min(d, printed(sdBox2(q.xz, vec2(1.7, 1.2), 0.25), q.xz, p.y, 0.16, 0.8)); }
  return max(d, max(p.y - uH, -p.y));
}
vec3 bandColor(float h) { return h >= uBand.w ? uCol[3] : h >= uBand.z ? uCol[2] : h >= uBand.y ? uCol[1] : uCol[0]; }

// ── The toolhead, in its own frame (nozzle tip at the origin) ─────────────────
float sdBox(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
float cone(vec3 p, float y0, float y1, float r0, float r1) {
  float t = clamp((p.y - y0) / (y1 - y0), 0.0, 1.0);
  return max((length(p.xz) - mix(r0, r1, t)) * 0.85, max(y0 - p.y, p.y - y1));
}
int gPart;                                   // which part of the head the last mapHead() was nearest to
float mapHead(vec3 p) {
  float d, m; gPart = 0;
  d = sdBox(p - vec3(0, 6.5, -0.1), vec3(2.55, 3.5, 2.1), 0.45);                              // 0 body
  d = min(d, sdBox(p - vec3(0, 2.75, -0.1), vec3(1.95, 0.7, 1.7), 0.3));
  vec3 c = p - vec3(0, 6.7, 2.15);
  m = max(sdBox(c, vec3(2.35, 3.05, 0.42), 0.36), -(length(c.xy + vec2(0, 0.55)) - 1.42));    // 1 cover, open at the fan
  if (m < d) { d = m; gPart = 1; }
  m = max(length(c.xy + vec2(0, 0.55)) - 1.42, abs(c.z - 0.02) - 0.1); if (m < d) { d = m; gPart = 2; }   // 2 fan
  m = max(abs(length(c.xy + vec2(0, 0.55)) - 1.42) - 0.07, abs(c.z - 0.3) - 0.17); if (m < d) { d = m; gPart = 5; }
  vec3 q = vec3(abs(p.x), p.y, p.z);
  vec3 u = q - vec3(1.32, 1.45, 0.45); u.x += u.y * -0.28; m = sdBox(u, vec3(0.3, 0.95, 0.85), 0.12); if (m < d) { d = m; gPart = 0; }   // air ducts
  m = sdBox(p - vec3(0, 1.32, 0), vec3(0.72, 0.52, 0.62), 0.12); if (m < d) { d = m; gPart = 3; }          // 3 heater sock
  m = min(cone(p, 0.0, 0.5, 0.07, 0.34), cone(p, 0.48, 0.85, 0.4, 0.4)); if (m < d) { d = m; gPart = 4; }   // 4 brass nozzle
  m = sdBox(p - vec3(0, 9.95, -0.6), vec3(0.5, 0.35, 0.5), 0.15); if (m < d) { d = m; gPart = 0; }
  return d;
}

// ── Analytic shapes ─────────────────────────────────────────────────────────
vec2 slab(vec3 ro, vec3 ird, vec3 lo, vec3 hi, out vec3 n) {
  vec3 a = (lo - ro) * ird, b = (hi - ro) * ird, mn = min(a, b), mx = max(a, b);
  float t0 = max(mn.x, max(mn.y, mn.z)), t1 = min(mx.x, min(mx.y, mx.z));
  n = -sign(ird) * vec3(equal(mn, vec3(t0)));
  return vec2(t0, t1);
}
// Cylinder along axis k (0 x, 1 y, 2 z) through c.
float rod(vec3 ro, vec3 rd, vec3 c, int k, float r, out vec3 n) {
  vec3 o = ro - c, d = rd; o[k] = 0.0; d[k] = 0.0;
  float A = dot(d, d), B = dot(o, d), C = dot(o, o) - r * r, D = B * B - A * C;
  if (D < 0.0 || A < 1e-9) return FAR;
  float t = (-B - sqrt(D)) / A; n = (o + d * t) / r;
  return t > 1e-3 ? t : FAR;
}
float capsule(vec3 ro, vec3 rd, vec3 a, vec3 b, float r, out vec3 n) {
  vec3 ba = b - a, oa = ro - a;
  float bb = dot(ba, ba), bd = dot(ba, rd), bo = dot(ba, oa), rdo = dot(rd, oa), oo = dot(oa, oa);
  float A = bb - bd * bd, B = bb * rdo - bo * bd, C = bb * oo - bo * bo - r * r * bb, h = B * B - A * C;
  if (h < 0.0) return FAR;
  float t = (-B - sqrt(h)) / A, y = bo + t * bd;
  if (!(y > 0.0 && y < bb)) {
    vec3 oc = y <= 0.0 ? oa : ro - b; float b2 = dot(rd, oc), c2 = dot(oc, oc) - r * r; h = b2 * b2 - c2;
    if (h < 0.0) return FAR; t = -b2 - sqrt(h); y = y <= 0.0 ? 0.0 : bb;
  }
  if (t < 1e-3) return FAR;
  n = normalize(ro + rd * t - a - ba * clamp(y / bb, 0.0, 1.0));
  return t;
}

// ── The scene ───────────────────────────────────────────────────────────────
const vec3 LO = vec3(-18, -25, -18), HI = vec3(18, 16, 19);
struct Hit { float t; vec3 n; int id; };
// ids: 1 room, 2 chrome, 3 bed plate, 4 dark plastic, 5 belt, 6 aluminium, 7 tube, 8 object, 9 head, 10 screw, 11 light grey
vec2 gHead;
void box(vec3 ro, vec3 ird, vec3 c, vec3 h, int id, inout Hit H) {
  vec3 n; vec2 t = slab(ro, ird, c - h, c + h, n);
  if (t.x < t.y && t.x > 1e-3 && t.x < H.t) { H.t = t.x; H.n = n; H.id = id; }
}
void bar(vec3 ro, vec3 rd, vec3 c, int k, float r, int id, inout Hit H) {
  vec3 n; float t = rod(ro, rd, c, k, r, n);
  if (t < H.t) { H.t = t; H.n = n; H.id = id; }
}
vec3 tubeAt(float t) {
  vec3 a = vec3(gHead.x, 10.2, gHead.y - 0.6), b = vec3(gHead.x * 0.8, 17.5, gHead.y - 3.0), c = vec3(-6.0, 15.5, -17.5);
  return mix(mix(a, b, t), mix(b, c, t), t);
}
Hit trace(vec3 ro, vec3 rd, float tmax) {
  Hit H; H.t = tmax; H.id = 0; H.n = vec3(0);
  vec3 ird = 1.0 / (rd + vec3(equal(rd, vec3(0))) * 1e-7), n;
  float y = -uH;
  if (uThumb == 0) {
  // the room, from inside
  vec3 e = max((LO - ro) * ird, (HI - ro) * ird); float te = min(e.x, min(e.y, e.z));
  if (te < H.t) { H.t = te; H.n = -sign(rd) * vec3(equal(e, vec3(te))); H.id = 1; }
  // gantry
  bar(ro, rd, vec3(0, 4.3, gHead.y - 1.2), 0, 0.42, 2, H);
  bar(ro, rd, vec3(0, 8.7, gHead.y - 1.2), 0, 0.42, 2, H);
  box(ro, ird, vec3(0, 6.0, gHead.y - 2.4), vec3(18, 0.32, 0.06), 5, H);
  box(ro, ird, vec3(0, 7.2, gHead.y - 2.4), vec3(18, 0.32, 0.06), 5, H);
  box(ro, ird, vec3(-16.9, 6.4, gHead.y - 1.4), vec3(1.2, 3.4, 1.9), 4, H);
  box(ro, ird, vec3( 16.9, 6.4, gHead.y - 1.4), vec3(1.2, 3.4, 1.9), 4, H);
  bar(ro, rd, vec3(-17.0, 10.6, 0), 2, 0.4, 2, H);
  bar(ro, rd, vec3( 17.0, 10.6, 0), 2, 0.4, 2, H);
  // Z axis
  bar(ro, rd, vec3(-14.6, 0, -16.4), 1, 0.42, 2, H);
  bar(ro, rd, vec3( 14.6, 0, -16.4), 1, 0.42, 2, H);
  bar(ro, rd, vec3(-12.4, 0, -16.6), 1, 0.36, 10, H);
  bar(ro, rd, vec3( 12.4, 0, -16.6), 1, 0.36, 10, H);
  // bed: spring-steel sheet, heated plate, arms
  box(ro, ird, vec3(0, y - 0.06, 0), vec3(12.8, 0.06, 12.8), 3, H);
  box(ro, ird, vec3(0, y - 0.06, 13.3), vec3(2.6, 0.06, 0.6), 3, H);
  box(ro, ird, vec3(0, y - 0.5, 0), vec3(12.5, 0.36, 12.5), 4, H);
  box(ro, ird, vec3(0, y - 1.7, -14.3), vec3(15.4, 0.9, 1.6), 6, H);
  // frame: corner posts, top beam, the purge chute behind
  box(ro, ird, vec3(0, 12.7, -17.2), vec3(18, 1.1, 0.8), 4, H);
  box(ro, ird, vec3(-8.5, 0.8, -17.0), vec3(3.4, 3.4, 1.0), 11, H);
  box(ro, ird, vec3(-8.5, 0.6, -15.98), vec3(2.8, 2.4, 0.03), 4, H);
  // purge line, along the front of the sheet
  box(ro, ird, vec3(-4.0, y + 0.02, 11.5), vec3(6.0, 0.02, 0.06), 8, H);
  // filament tube
  vec3 bc, bn; vec2 tb = slab(ro, ird, vec3(min(gHead.x, -6.0) - 1.0, 9.8, -18), vec3(max(gHead.x, -6.0) + 1.0, 16, gHead.y + 0.5), bn);
  if (tb.x < tb.y && tb.y > 0.0 && tb.x < H.t) {
    vec3 a = tubeAt(0.0);
    for (int i = 1; i <= 8; i++) { vec3 b = tubeAt(float(i) / 8.0); float t = capsule(ro, rd, a, b, 0.2, n); if (t < H.t) { H.t = t; H.n = n; H.id = 7; } a = b; }
  }
  // toolhead
  vec3 hp = vec3(gHead.x, 0, gHead.y), hn; vec2 t = slab(ro, ird, hp + vec3(-2.65, 0, -2.3), hp + vec3(2.65, 10.35, 2.65), hn);
  if (t.x < t.y && t.y > 0.0 && t.x < H.t) {
    float s = max(t.x, 1e-3), lim = min(t.y, H.t);
    for (int i = 0; i < 70 && s < lim; i++) {
      float d = mapHead(ro + rd * s - hp);
      if (d < 0.004) { H.t = s; H.id = 9; break; }
      s += d;
    }
  }
  }
  // the print
  float ext = uTower == 1 ? 10.2 : 5.4;
  vec3 on; vec2 t = slab(ro, ird, vec3(-5.4, y, uTower == 1 ? -6.6 : -5.4), vec3(ext, y + uH, 5.4), on);
  if (uH > 0.0 && t.x < t.y && t.y > 0.0 && t.x < H.t) {
    float s = max(t.x, 1e-3), lim = min(t.y, H.t); vec3 o = ro - vec3(0, y, 0);
    for (int i = 0; i < 90 && s < lim; i++) {
      float d = mapObject(o + rd * s);
      if (d < 0.006) { H.t = s; H.id = 8; break; }
      s += max(d * 0.9, 0.006);
    }
  }
  return H;
}

// ── Lights: two LED bars, and daylight through the glass door in front ─────────
struct Light { vec3 c, u, v, n, e; };
Light led(int i) {
  Light L;
  if (i == 0) { L.c = vec3(-17.0, 13.4, 1.0); L.u = vec3(0, 0, 13); L.v = vec3(0.28, 0.28, 0); L.n = normalize(vec3(1, -1, 0)); L.e = vec3(0.93, 1.0, 1.06) * 62.0; }
  else        { L.c = vec3(3.0, 13.6, 18.3); L.u = vec3(11, 0, 0); L.v = vec3(0, 0.25, -0.25); L.n = normalize(vec3(0, -1, -1)); L.e = vec3(1.0, 0.98, 0.93) * 30.0; }
  return L;
}
float ledHit(vec3 ro, vec3 rd, int i, out vec3 e) {
  Light L = led(i); float dn = dot(rd, L.n); e = L.e;
  if (dn >= 0.0) return FAR;
  float t = dot(L.c - ro, L.n) / dn; if (t < 1e-3) return FAR;
  vec3 q = ro + rd * t - L.c;
  return abs(dot(q, L.u)) < dot(L.u, L.u) && abs(dot(q, L.v)) < dot(L.v, L.v) ? t : FAR;
}

// ── Surfaces ────────────────────────────────────────────────────────────────
struct Mat { vec3 alb; float rough; vec3 f0; vec3 emit; };
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
void surface(vec3 p, vec3 rd, inout Hit H, out Mat m) {
  m.alb = vec3(0.04); m.rough = 0.5; m.f0 = vec3(0.04); m.emit = vec3(0);
  vec3 b = vec3(0);
  if (H.id == 1) {
    m.alb = vec3(0.075, 0.078, 0.084); m.rough = 0.55;
    if (H.n.z > 0.5) {                                             // back: moulded panel, ribs, a recess
      float rib = smoothstep(0.42, 0.5, abs(fract(p.y / 2.6) - 0.5));
      m.alb *= 1.0 - 0.55 * rib; b.y += (fract(p.y / 2.6) - 0.5) * rib * 1.4;
      float fr = sdBox2(p.xy - vec2(5.5, -4.5), vec2(6.0, 7.0), 0.8);
      m.alb *= fr < 0.0 ? 0.72 : 1.0; if (abs(fr) < 0.16) { b.xy += 0.6 * sign(p.xy - vec2(5.5, -4.5)) * vec2(0.6, 0.8); }
    } else if (abs(H.n.x) > 0.5) {                                 // sides: vent slots
      vec2 q = vec2(p.z, p.y); bool vent = q.y < 3.0 && q.y > -12.0 && abs(q.x + 2.0) < 11.0;
      vec2 g = vec2(mod(q.x + 0.9 * floor(q.y / 1.3), 1.8) - 0.9, mod(q.y, 1.3) - 0.65);
      if (vent && sdBox2(g, vec2(0.62, 0.2), 0.2) < 0.0) m.alb = vec3(0.006);
      else m.alb *= H.n.x < 0.0 ? 1.7 : 1.2;
    } else if (H.n.z < -0.5) {                                     // front: the glass door, a dim room behind
      m.alb = vec3(0.02); m.rough = 0.05; m.emit = vec3(0.16, 0.19, 0.24) * smoothstep(-22.0, 14.0, p.y);
    } else if (H.n.y > 0.5) m.alb = vec3(0.03);
    m.alb *= 0.9 + 0.2 * noise2(p.xy * 9.0 + p.zz * 7.0);
  } else if (H.id == 2) { m.alb = vec3(0); m.f0 = vec3(0.72, 0.73, 0.75); m.rough = 0.13; }
  else if (H.id == 10) { m.alb = vec3(0); m.f0 = vec3(0.55, 0.54, 0.52); m.rough = 0.25; b.y = sin(p.y * 14.0 + atan(p.z + 16.6, p.x)) * 0.7; }
  else if (H.id == 3) {                                            // textured PEI: gold grain
    float g = hash2(floor(p.xz * 34.0)), g2 = noise2(p.xz * 11.0), wear = noise2(p.xz * 0.55);
    m.alb = mix(vec3(0.12, 0.085, 0.038), vec3(0.3, 0.215, 0.105), g * 0.7 + 0.3 * g2) * (0.8 + 0.12 * wear);
    m.f0 = vec3(0.16, 0.11, 0.05); m.rough = 0.42;
    b = vec3(hash2(floor(p.xz * 34.0) + 3.0) - 0.5, 0, hash2(floor(p.xz * 34.0) + 9.0) - 0.5) * 0.55;
  } else if (H.id == 4) { m.alb = vec3(0.028, 0.029, 0.032); m.rough = 0.42; b = vec3(noise2(p.xy * 30.0), noise2(p.yz * 30.0), noise2(p.zx * 30.0)) * 0.12 - 0.06; }
  else if (H.id == 5) { m.alb = vec3(0.045, 0.035, 0.03) * (fract(p.x * 2.5) < 0.5 ? 0.45 : 1.3); m.rough = 0.7; }
  else if (H.id == 6) { m.alb = vec3(0.05); m.f0 = vec3(0.42); m.rough = 0.38; }
  else if (H.id == 11) { m.alb = vec3(0.11, 0.113, 0.12); m.rough = 0.4; }
  else if (H.id == 7) { m.alb = vec3(0.72, 0.74, 0.74); m.rough = 0.3; }
  else if (H.id == 8) {
    float h = p.y + uH; vec3 q = vec3(p.x, h, p.z);
    bool line = p.z > 11.3;
    if (!line) {
      vec2 e = vec2(0.006, -0.006);
      H.n = normalize(e.xyy * mapObject(q + e.xyy) + e.yyx * mapObject(q + e.yyx) + e.yxy * mapObject(q + e.yxy) + e.xxx * mapObject(q + e.xxx));
      float L = 0.12, k = floor(h / L), f = fract(h / L) - 0.5;   // layers: a rounded bead each, never two alike
      if (abs(H.n.y) < 0.6) { b.y += f * 1.25 + (hash1(k) - 0.5) * 0.22; b.xz += H.n.xz * (hash1(k + 7.0) - 0.5) * 0.1; }
      else {                                                       // top: the strokes of the last layer
        float s = (rot(PI * (mod(floor(uH * 50.0), 2.0) < 0.5 ? 0.25 : -0.25)) * p.xz).x / 0.09; b.xz += vec2(0.7071, 0.7071) * (fract(s) - 0.5) * 0.5;
      }
    }
    vec3 c = bandColor(clamp((h - 0.02) / uFull, 0.0, 1.0));
    m.alb = line ? uCol[0] : c; m.rough = uGloss; m.f0 = vec3(0.05);
  } else if (H.id == 9) {
    vec3 q = p - vec3(gHead.x, 0, gHead.y); vec2 e = vec2(0.004, -0.004);
    H.n = normalize(e.xyy * mapHead(q + e.xyy) + e.yyx * mapHead(q + e.yyx) + e.yxy * mapHead(q + e.yxy) + e.xxx * mapHead(q + e.xxx));
    mapHead(q);
    m.rough = 0.36; m.alb = vec3(0.03, 0.031, 0.034);
    vec2 f = q.xy - vec2(0, 6.15);
    if (gPart == 0) {                                              // body: side vents
      if (abs(H.n.x) > 0.8 && q.y > 4.2 && q.y < 8.6 && abs(q.z + 0.3) < 1.3 && fract(q.y * 1.7) < 0.42) m.alb = vec3(0.004);
    } else if (gPart == 1) {
      m.alb = vec3(0.4, 0.41, 0.42); m.rough = 0.33;
      if (abs(q.y - 8.95) < 0.09 && abs(q.x) < 1.5) { m.alb = lin(vec3(1.0, 0.48, 0.06)); }   // an orange line, Tiger's own
    } else if (gPart == 2) {
      float r = length(f), a = atan(f.y, f.x);                     // blades, blurred by their speed
      m.alb = r < 0.5 ? vec3(0.05) : vec3(0.012 + 0.012 * (0.5 + 0.5 * sin(a * 9.0 + r * 3.0))); m.rough = 0.3;
    } else if (gPart == 3) { m.alb = vec3(0.02, 0.021, 0.023); m.rough = 0.6; }
    else if (gPart == 4) { m.alb = vec3(0.02, 0.012, 0.004); m.f0 = vec3(0.83, 0.58, 0.26); m.rough = 0.24; }
    else if (gPart == 5) { m.alb = vec3(0.02); m.rough = 0.2; }
  }
  if (H.id != 8 || dot(b, b) > 0.0) H.n = normalize(H.n + b);
  if (dot(H.n, rd) > 0.0) H.n = normalize(H.n - 1.02 * dot(H.n, rd) * rd);
}

mat3 basis(vec3 n) { float s = n.z >= 0.0 ? 1.0 : -1.0, a = -1.0 / (s + n.z), b = n.x * n.y * a; return mat3(vec3(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3(b, s + n.y * n.y * a, -n.y), n); }
float ggxD(float nh, float a) { float a2 = a * a, d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
float smithV(float nl, float nv, float a) { float k = a * 0.5; return 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k)); }

vec3 radiance(vec3 ro, vec3 rd) {
  vec3 L = vec3(0), T = vec3(1); bool seen = true, scattered = false;
  for (int k = 0; k < 4; k++) {
    Hit H = trace(ro, rd, FAR); vec3 e;
    if (uThumb == 1 && H.id == 0) {                                // the studio: light from above and the left
      if (k > 0) L += T * (0.55 + 1.5 * pow(max(dot(rd, normalize(vec3(-0.5, 0.8, 0.45))), 0.0), 2.0));
      return L;
    }
    if (uThumb == 0) for (int i = 0; i < 2; i++) { float t = ledHit(ro, rd, i, e); if (t < H.t) { if (seen) L += min(T * e, vec3(k == 0 ? 60.0 : scattered ? 0.4 : 8.0)); if (k == 0) gA = vec4(1); return L; } }
    vec3 p = ro + rd * H.t; Mat m; surface(p, rd, H, m);
    L += T * m.emit;
    if (k == 0) { gA = vec4(m.alb + m.f0, 1); gN = vec4(H.n, H.t); }
    vec3 n = H.n, v = -rd; float nv = max(dot(n, v), 1e-3), a = max(m.rough * m.rough, 0.004);
    vec3 r = rnd3(), o = p + n * 0.012;
    bool glossy = a < 0.03;                                        // a mirror finds the lights by itself
    if (!glossy && uThumb == 0) {                                                 // one light, one point on it
      int i = r.z < 0.65 ? 0 : 1; Light S = led(i); float pick = i == 0 ? 0.65 : 0.35;
      vec3 d = S.c + S.u * (2.0 * r.x - 1.0) + S.v * (2.0 * r.y - 1.0) - o; float d2 = dot(d, d), dl = sqrt(d2); d /= dl;
      float nl = dot(n, d), ln = -dot(S.n, d);
      if (nl > 0.0 && ln > 0.0 && trace(o, d, dl - 0.05).id == 0) {
        vec3 h = normalize(d + v), F = m.f0 + (1.0 - m.f0) * pow(1.0 - max(dot(h, v), 0.0), 5.0);
        vec3 f = m.alb / PI * (1.0 - F) + F * min(ggxD(max(dot(n, h), 0.0), a) * smithV(nl, nv, a), 12.0);
        vec3 c = T * f * S.e * (nl * ln * 4.0 * length(S.u) * length(S.v) / (max(d2, 9.0) * pick));
        L += k == 0 ? c : min(c, vec3(1.2));                       // no lone sparks
      }
    }
    if (k == 3) break;
    r = rnd3();
    vec3 Fv = m.f0 + (1.0 - m.f0) * pow(1.0 - nv, 5.0) * (1.0 - m.rough * 0.7);
    float ps = clamp(max(Fv.x, max(Fv.y, Fv.z)), 0.08, dot(m.alb, vec3(1)) < 1e-4 ? 1.0 : 0.92);
    if (dot(m.alb, vec3(1)) < 1e-4) ps = 1.0;
    if (r.z < ps) {
      float c = sqrt((1.0 - r.x) / (1.0 + (a * a - 1.0) * r.x)), s = sqrt(max(0.0, 1.0 - c * c)), f = 2.0 * PI * r.y;
      vec3 h = basis(n) * vec3(s * cos(f), s * sin(f), c); rd = reflect(rd, h);
      if (dot(rd, n) <= 0.0) break;
      T *= Fv / ps; seen = glossy; scattered = scattered || !glossy;
    } else {
      float s = sqrt(r.x), f = 2.0 * PI * r.y; rd = basis(n) * vec3(s * cos(f), s * sin(f), sqrt(1.0 - r.x));
      T *= m.alb * (1.0 - Fv) / (1.0 - ps); seen = false; scattered = true;
    }
    ro = o;
    if (max(T.x, max(T.y, T.z)) < 0.01) break;
  }
  return L;
}

void main() {
  vec3 eye = vec3(9.0, 8.6, 17.4), at = vec3(-0.5, -2.7, -1.0); float zoom = 0.76;
  if (uThumb == 1) { at = vec3(0, -uFull * 0.5, 0); eye = at + vec3(13, 13, 23); zoom = max(uFull * 0.62, 6.2) / 29.5; }
  vec3 w = normalize(at - eye), u = normalize(cross(w, vec3(0, 1, 0))), v = cross(u, w), sum = vec3(0); vec4 A = vec4(0), N = vec4(0); float cover = 0.0;
  for (int i = 0; i < uSpp; i++) {
    gSeed = uvec3(gl_FragCoord.xy, uPass * uSpp + i); rnd3(); vec3 r = rnd3();
    vec2 q = (gl_FragCoord.xy + r.xy * 1.3 - 0.15 - 0.5 * uRes) / uRes.y * 2.0;
    q *= zoom * (uThumb == 1 ? 1.0 : 1.0 + 0.11 * dot(q, q));      // a cheap wide lens
    gHead = mix(uHead.xy, uHead.zw, r.z);                          // open shutter: the head's motion blur
    gA = vec4(0); gN = vec4(0, 0, 0, 60);
    sum += min(radiance(eye, normalize(q.x * u + q.y * v + w)), vec3(30));
    A += gA; N += gN; cover += gA.a;
  }
  outColor = vec4(sum, cover) / float(uSpp); outAlbedo = A / float(uSpp); outNormal = N / float(uSpp);
}
