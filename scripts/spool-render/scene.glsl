#version 300 es
// A filament spool photographed in a white studio (scripts/spool-render.mjs): path traced,
// with the light sorted by how many times it met the filament, so that the app can give the
// same picture any colour: picture(c) = o0 + o1*c + o2*c*c. o3 says what the filament is there.
// Units: cm. The spool's axis is z, its front flange faces +z.
precision highp float; precision highp int;
const float EXPOSURE = 0.50;   // white filament in the key light lands just under white
uniform vec2 uRes; uniform int uPass, uSpp, uKind, uFinish; uniform float uPlastic;
uniform int uTag; uniform vec2 uOrigin; uniform sampler2D uLogo;   // uTag: 1 with the chip; uOrigin: the corner of the part drawn
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2; layout(location=3) out vec4 o3;
const float PI = 3.14159265, TAU = 6.2831853;
const int REFILL = 0, CARDBOARD = 1, PLASTIC = 2, CLEAR = 3;   // uKind; uFinish: 0 plain, 1 silk, 2 matt
const float PITCH = 0.245, RAD = 0.118, ROW = 0.208;           // strands a little thicker than 1.75 mm, to read at 128 px
const float HW = 2.95;                                         // half the width of the winding

uint seed;
float rnd(){ seed = seed * 747796405u + 2891336453u; uint w = ((seed >> ((seed >> 28u) + 4u)) ^ seed) * 277803737u; return float((w >> 22u) ^ w) / 4294967296.0; }
float h1(float x){ return fract(sin(x * 91.3458) * 47453.5453); }
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }
float box2(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }

// The filament is the same coil in every picture, at the same place: lay two pictures over each
// other and it matches; a spool only adds its flanges around it.
float rOut(){ return 8.75; }
float rCore(){ return 4.5; }
float floorY(){ return uKind == REFILL ? -8.77 : -10.0; }

/* ── the winding: rows of strands, a little uneven like a real one ── */
float shoulder(){ return uKind == REFILL ? 0.60 : 0.12; }   // a refill has rounded shoulders, a spool square ones
float halfWidth(float r){ float s = shoulder(), x = clamp((r - rOut() + s) / s, 0.0, 1.0); return HW - s + s * sqrt(1.0 - x * x * 0.985); }
float winding(vec3 p, float r, float a, out vec2 id){
  float R = rOut() + 0.018 * sin(3.0 * a + 1.0) + 0.012 * sin(7.0 * a), best = 1e9; id = vec2(0);
  float mid = 0.5 * (R + rCore()), body = box2(vec2(r - mid, p.z), vec2(0.5 * (R - rCore()), HW), shoulder());
  if (body > 0.45) return body - 0.25;
  float rows = floor((rOut() - rCore()) / ROW), j0 = round((R - RAD - r) / ROW);
  for (int i = -1; i <= (uKind == REFILL && r > rOut() - 1.0 ? 3 : 1); i++) {   // the shoulders show deeper rows
    float j = clamp(j0 + float(i), 0.0, rows), rr = R - RAD - j * ROW, off = 0.5 * PITCH * mod(j, 2.0);
    float w = halfWidth(rOut() - RAD - j * ROW) - RAD - 0.14 * h1(j + 3.0);
    float z = p.z - off - 0.035 * sin(a * 2.0 + j * 2.4) - 0.016 * sin(a * 5.0 + j);
    float k = clamp(round(z / PITCH), ceil((-w - off) / PITCH), floor((w - off) / PITCH));
    float lift = 0.060 * (h2(vec2(k, j)) - 0.62) * (1.0 + 0.7 * sin(a * 2.0 + k * 1.7));
    float d = length(vec2(r - rr - lift, z - k * PITCH)) - RAD;
    if (d < best) { best = d; id = vec2(j, k); }
  }
  return min(best, body + 0.34);
}

/* ── the flanges ── */
float ring(float r, float z, float r0, float r1, float z0, float z1, float round_){ return box2(vec2(r - 0.5*(r0+r1), z - 0.5*(z0+z1)), 0.5*vec2(r1-r0, z1-z0), round_); }
// p seen from outside the flange: z = 0 on its inner face, growing outwards
float flangePlastic(vec3 p, float r, float a){
  float d = ring(r, p.z, 4.15, 10.0, 0.0, 0.2, 0.04);
  d = min(d, ring(r, p.z, 9.72, 10.0, -0.12, 0.3, 0.07));                       // rim
  d = min(d, ring(r, p.z, 4.0, 4.32, -0.4, 0.3, 0.06));                         // collar
  float s = TAU / 4.0, b = mod(a + 0.42 + 0.5*s, s) - 0.5*s; vec2 q = r * vec2(cos(b), sin(b));
  d = max(d, -(length(vec2(max(abs(q.x - 6.75) - 0.95, 0.0), q.y)) - 0.50));    // four slots
  float s8 = TAU / 8.0, b8 = mod(a + 0.2, s8) - 0.5*s8; vec2 e = r * vec2(cos(b8), sin(b8));
  d = max(d, -box2(vec2(e.x - 9.38, e.y), vec2(0.13, 0.24), 0.08));             // holes for the filament's end
  return d;
}
float flangeClear(vec3 p, float r, float a){
  float d = ring(r, p.z, 4.15, 10.0, 0.0, 0.19, 0.04);
  d = min(d, ring(r, p.z, 9.78, 10.0, -0.14, 0.28, 0.06));
  d = min(d, ring(r, p.z, 4.0, 4.26, -0.4, 0.3, 0.05));
  if (r > 4.5 && r < 9.6) {                                                     // the grid of small holes
    vec2 c = round(p.xy / 0.56) * 0.56; float cr = length(c);
    if (cr > 4.85 && cr < 9.15) d = max(d, -(length(p.xy - c) - 0.125));
  }
  float s4 = TAU / 4.0, b = mod(a + 0.09, s4) - 0.5*s4; vec2 e = r * vec2(cos(b), sin(b));
  d = max(d, -(length(vec2(e.x - 9.5, abs(e.y) - 0.75)) - 0.13));
  return d;
}
float flangeCard(vec3 p, float r, float a){   // measured on the generic cardboard spool (assets/img/spool_filament/oem_cardboard.png)
  float d = ring(r, p.z, 2.75, 10.0, 0.0, 0.26, 0.04);
  float s = TAU / 4.0, b = mod(a, s) - 0.5*s; vec2 q = r * vec2(cos(b), abs(sin(b)));
  // four windows on the diagonals: straight ends, sides pointing at the centre, rounded corners
  float side = q.y * 0.985 - q.x * 0.172 + 0.30; vec2 e = vec2(max(side, -1.0), abs(q.x - 6.45) - 1.50);
  d = max(d, 0.32 - 0.02 - (length(max(e + 0.02, 0.0)) + min(max(e.x, e.y) + 0.02, 0.0)));
  return max(d, 0.27 - length(vec2(abs(p.x) - 8.8, abs(p.y) - 1.62)));   // two small holes left and right, where the filament end is tied
}
float hub(vec3 p, float r, float a){   // the barrel the spool turns on, eight ribs up to the collar
  float az = abs(p.z), d = ring(r, az, 2.72, 2.95, -0.1, 3.12, 0.05);
  float s = TAU / 8.0, b = mod(a + 0.5*s, s) - 0.5*s; vec2 q = r * vec2(cos(b), sin(b));
  d = min(d, max(box2(vec2(q.y, az - 1.5), vec2(0.055, 1.52), 0.02), ring(r, 0.0, 2.8, 4.1, -1.0, 1.0, 0.0)));
  return min(d, ring(r, az, 4.05, 4.25, -0.1, 3.0, 0.04));
}
float straps(vec3 p, float r, float a){   // the four bands of clear tape that hold a refill together
  float s = TAU / 4.0, b = mod(a + 0.62, s) - 0.5*s, t = r * sin(b);
  float mid = 0.5 * (rOut() + rCore()) - 0.05, prof = box2(vec2(r - mid, p.z), vec2(0.5 * (rOut() - rCore()) + 0.14, HW + 0.10), 1.22);
  return max(max(abs(prof) - 0.012, abs(t) - 0.60), 4.68 - r);   // stops before the tube
}

/* ── the TigerTag chip: a round black sticker with the logo, 30 mm ── */
const float TAG_R = 1.5;
vec3 tagAt(){
  // the same spot on every spool: against the coil (refill, under the tape; clear spool, behind the flange) or glued on the flange
  float a = 1.7357, z = uKind == CARDBOARD ? 3.322 : uKind == PLASTIC ? 3.262 : HW + 0.045;
  return vec3(6.6 * vec2(cos(a), sin(a)), z);
}
float tagLogo(vec2 p){ vec2 q = (p - tagAt().xy) / (TAG_R * 0.80) * 0.5 + 0.5; return any(lessThan(q, vec2(0))) || any(greaterThan(q, vec2(1))) ? 0.0 : textureLod(uLogo, vec2(q.x, 1.0 - q.y), 0.0).r; }

/* ── the scene: x = the opaque things, y = the transparent ones ── */
const int M_FIL = 1, M_CARD = 2, M_PLAS = 3, M_TAG = 4;
vec2 map(vec3 p, out int m, out vec2 id){
  float r = length(p.xy), a = atan(p.y, p.x), clear = 1e9, d = winding(p, r, a, id), e; m = M_FIL;
  vec3 q = vec3(p.xy, abs(p.z) - 3.05);
  if (uKind == REFILL) {
    e = ring(r, p.z, 4.05, 4.36, -3.02, 3.02, 0.03); if (e < d) { d = e; m = M_CARD; }
    clear = straps(p, r, a);
  } else if (uKind == CARDBOARD) {
    e = min(flangeCard(q, r, a), ring(r, p.z, 2.6, 2.86, -3.2, 3.2, 0.03)); if (e < d) { d = e; m = M_CARD; }
  } else {
    e = min(uKind == CLEAR ? flangeClear(q, r, a) : flangePlastic(q, r, a), hub(p, r, a));
    if (uKind == CLEAR) clear = e; else if (e < d) { d = e; m = M_PLAS; }
  }
  if (uTag > 0) { vec3 c = tagAt(); e = box2(vec2(length(p.xy - c.xy), p.z - c.z), vec2(TAG_R, 0.018), 0.012); if (e < d) { d = e; m = M_TAG; } }
  return vec2(d, clear);
}
vec3 normalOf(vec3 p, bool clear){ int m; vec2 id; const vec2 k = vec2(1,-1); const float e = 0.004;
  vec2 A = map(p+k.xyy*e,m,id), B = map(p+k.yyx*e,m,id), C = map(p+k.yxy*e,m,id), D = map(p+k.xxx*e,m,id);
  return normalize(clear ? k.xyy*A.y + k.yyx*B.y + k.yxy*C.y + k.xxx*D.y : k.xyy*A.x + k.yyx*B.x + k.yxy*C.x + k.xxx*D.x); }

/* ── the studio: a big soft box up on the left, a strip on the right, white all around ── */
float glow(vec3 d, vec3 to, float inner, float outer){ return smoothstep(outer, inner, dot(d, normalize(to))); }
float env(vec3 d, bool silk){   // silk mirrors the studio: darker walls, so the lights draw bands on it
  return (silk ? 0.22 : 0.62) + 0.25 * d.y + (silk ? 1.55 : 1.0) * (4.6 * glow(d, vec3(-0.62, 0.80, 0.55), 0.93, 0.80) + 2.4 * glow(d, vec3(0.95, 0.42, 0.30), 0.95, 0.86) + 1.5 * glow(d, vec3(0.10, 0.25, 1.0), 0.96, 0.84));
}
vec3 around(vec3 n, vec3 l){ vec3 u = normalize(abs(n.y) < 0.9 ? cross(n, vec3(0,1,0)) : cross(n, vec3(1,0,0))); return u*l.x + cross(n,u)*l.y + n*l.z; }
vec3 cosine(vec3 n){ float a = TAU*rnd(), r2 = rnd(), s = sqrt(r2); return around(n, vec3(cos(a)*s, sin(a)*s, sqrt(1.0-r2))); }
vec3 facet(vec3 n, float rough){ float a = TAU*rnd(), u = rnd(), al = rough*rough, c = sqrt((1.0-u)/(1.0+(al*al-1.0)*u)); float s = sqrt(1.0-c*c); return around(n, vec3(cos(a)*s, sin(a)*s, c)); }
float schlick(float f0, float c){ return f0 + (1.0-f0)*pow(clamp(1.0-c,0.0,1.0),5.0); }

void trace(vec3 ro, vec3 rd, inout vec3 L0, inout vec3 L1, inout vec3 L2, inout vec4 info){
  vec3 thr = vec3(1); int met = 0; bool seen = true;   // seen: still on the camera's own straight line
  bool inside = false, veiled = false, silk = false; float gain = EXPOSURE;   // veiled: seen through clear plastic
  for (int bounce = 0; bounce < 9; bounce++) {
    // up to the spool's bounding ball, then march
    float b = dot(ro, rd), c = dot(ro, ro) - 121.0, h = b*b - c, t = 0.0, tEnd = 0.0, fy = floorY();
    float tFloor = rd.y < -1e-4 ? (fy - ro.y) / rd.y : 1e9;
    int m = 0; vec2 id = vec2(0); bool hit = false, hitClear = false;
    if (h > 0.0 && -b + sqrt(h) > 0.0) {
      t = max(-b - sqrt(h), 0.0); tEnd = min(-b + sqrt(h), tFloor);
      float freeIn = inside ? -log(max(rnd(), 1e-6)) / 0.42 : 1e9, gone = 0.0;   // clear plastic scatters a little on the way
      for (int i = 0; i < 320 && t < tEnd; i++) {
        vec2 d = map(ro + rd*t, m, id);
        if (d.x < -0.012 && !inside && t > 0.02) { t += d.x; continue; }   // stepped into a strand: back out
        if (d.x < 0.0008) { hit = true; break; }
        if (!inside && d.y < 0.0008) { hit = true; hitClear = true; break; }
        if (inside) { if (d.y > 0.002) { inside = false; }
          else { float s = max(min(d.x, -d.y), 0.004); gone += s; if (gone > freeIn) { hit = true; m = 0; break; } t += s; continue; } }
        t += clamp(min(d.x, d.y) * 0.80, 0.0009, d.x < 0.6 ? 0.12 : 1e3);
      }
    }
    if (!hit) {
      if (tFloor < 1e8) {   // the white floor
        vec3 p = ro + rd*tFloor; ro = p + vec3(0,0.002,0);
        rd = cosine(vec3(0,1,0)); thr *= 0.82; inside = false;
        if (seen) gain = veiled ? 0.80 : 1.06;        // the paper under the spool is burnt to white: only the contact shadow stays
        seen = false; continue;
      }
      vec3 v = seen ? thr * (veiled ? 1.02 : 1.4) : thr * env(rd, silk) * gain;   // the backdrop itself is white
      if (met == 0) L0 += v; else if (met == 1) L1 += v; else L2 += v; return;
    }
    vec3 p = ro + rd*t;
    if (inside && !hitClear && m == 0) {   // scattered inside the clear plastic
      float a = TAU*rnd(), z = 1.0 - 2.0*rnd(); rd = vec3(sqrt(1.0-z*z)*vec2(cos(a), sin(a)), z); ro = p; thr *= 0.985; seen = false; continue;
    }
    silk = false; vec3 n = normalOf(p, hitClear); if (dot(n, rd) > 0.0 && !hitClear) n = -n;
    float cs = max(dot(n, -rd), 0.0);
    if (hitClear) {
      if (rnd() < schlick(0.05, cs)) { vec3 hn = facet(n, 0.16); rd = reflect(rd, hn); if (dot(rd, n) <= 0.0) rd = reflect(rd, n); ro = p + n*0.003; seen = false; continue; }
      if (rnd() < 0.05) { rd = rnd() < 0.5 ? cosine(n) : cosine(-n); seen = false; }                // its satin surface
      if (dot(rd, n) > 0.0) ro = p + n*0.003; else { ro = p - n*0.004; inside = true; if (seen) veiled = true; thr *= uKind == REFILL ? 0.98 : mix(0.30, 0.93, smoothstep(0.05, 0.60, cs)); }   // a rim reads as a thin grey line
      continue;
    }
    inside = false;
    float r = length(p.xy), a = atan(p.y, p.x); vec3 alb = vec3(0.5); float f0 = 0.04, rough = 0.4, metal = 0.0; bool fil = m == M_FIL;
    if (fil) {
      if (uFinish == 1) { rough = 0.34; metal = 0.78; } else if (uFinish == 2) { rough = 0.75; f0 = 0.02; } else rough = 0.30;
      if (seen && uTag == 0) { float nr = dot(n.xy, p.xy) / max(r, 1e-3);
        float turn = 0.5 + 0.40 * (0.42*nr + 0.9*n.z) + 0.16 * sin(a + 1.2 + 0.05*id.x), run = (p.z / (2.0*HW) + 0.5) * 0.8 + (rOut() - r) * 0.23;
        info += vec4(clamp(turn, 0.0, 1.0), 1.0 - abs(1.0 - 2.0*fract(run*0.5)), h2(id + floor(a*vec2(90.0, 57.0))), 1.0); }
    } else if (m == M_CARD) {
      float g = noise(p.xy*0.9 + p.z) * 0.5 + noise(p.xy*vec2(7.0, 21.0) + p.z*7.0) * 0.5;
      alb = mix(vec3(0.60, 0.355, 0.155), vec3(0.67, 0.42, 0.20), g); if (abs(n.z) < 0.5) alb *= 0.80 + 0.2*noise(vec2(a*70.0, p.z*30.0)); rough = 0.85; f0 = 0.02;
    } else if (m == M_TAG) { alb = vec3(mix(0.014, 0.80, tagLogo(p.xy))); rough = 0.38; if (seen) info += vec4(1); }
    else { alb = vec3(uPlastic); rough = 0.42 + 0.06*noise(p.xy*30.0); }
    seen = false; ro = p + n*0.0025;
    if (rnd() < 0.5) {   // the shine
      vec3 hn = facet(n, rough), d = reflect(rd, hn); if (dot(d, n) <= 0.0) return;
      float f = schlick(f0, max(dot(hn, -rd), 0.0)); 
      if (fil && metal > 0.0 && rnd() < 0.72) { thr *= metal * 2.0 / 0.72; met++; silk = true; } else thr *= f * 2.0 / (fil && metal > 0.0 ? 0.28 : 1.0);
      rd = d;
    } else { rd = cosine(n); thr *= 2.0 * (1.0 - schlick(f0, cs)); if (fil) { thr *= 1.0 - metal; met++; } else thr *= alb; }
    if (bounce > 3) { float q = clamp(max(thr.x, max(thr.y, thr.z)), 0.05, 0.95); if (rnd() > q) return; thr /= q; }
  }
}

void main(){
  seed = uint(gl_FragCoord.x) * 1973u + uint(gl_FragCoord.y) * 9277u + uint(uPass) * 26699u + 1u; for (int i = 0; i < 3; i++) rnd();
  vec3 dir = normalize(vec3(-0.60, 0.17, 0.80)), cam = dir * 95.0, f = -dir, s = normalize(cross(f, vec3(0,1,0))), u = cross(s, f);
  float view = 11.15; vec2 shift = vec2(0.0, -0.1);
  vec3 L0 = vec3(0), L1 = vec3(0), L2 = vec3(0); vec4 info = vec4(0);
  for (int i = 0; i < uSpp; i++) {
    vec2 q = (gl_FragCoord.xy + uOrigin + vec2(rnd(), rnd()) + vec2(rnd(), rnd()) - 0.5 - uRes*0.5) / (uRes.y*0.5) * view + shift;
    trace(cam, normalize(s*q.x + u*q.y + f*95.0), L0, L1, L2, info);
  }
  float k = 1.0 / float(uSpp); o0 = vec4(L0*k, 1); o1 = vec4(L1*k, 1); o2 = vec4(L2*k, 1); o3 = info*k;
}
