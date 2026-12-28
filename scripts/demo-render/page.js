/* The GPU half of scripts/demo-render-prints.mjs: draws one camera picture with
   scene.glsl. Many small batches are summed in a float buffer (a long single draw would
   trip the GPU watchdog), cleaned of what noise is left, then developed like a small camera
   would. */
const W = 640, H = 480;
const gl = document.getElementById("c").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
gl.canvas.width = W; gl.canvas.height = H;
gl.getExtension("EXT_color_buffer_float"); gl.getExtension("EXT_float_blend");

const VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0, 1); }`;
// Lone sparks (a ray that met an LED by luck): a pixel is never brighter than its second
// brightest neighbour. Leaves the light alone, the surface colour divided out.
const DESPECKLE = `#version 300 es
precision highp float; uniform sampler2D uLight, uAlb; uniform float uN; out vec4 o;
vec3 at(ivec2 p){ return texelFetch(uLight, p, 0).rgb / uN / (texelFetch(uAlb, p, 0).rgb / uN + 0.03); }
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy), hi = textureSize(uLight, 0) - 1; vec3 c = at(p); float m1 = 0.0, m2 = 0.0;
  for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++) { if (x == 0 && y == 0) continue;
    float l = dot(at(clamp(p + ivec2(x,y), ivec2(0), hi)), vec3(0.333)); if (l > m1) { m2 = m1; m1 = l; } else m2 = max(m2, l); }
  float l = dot(c, vec3(0.333)); o = vec4(l > m2 * 1.15 ? c * (m2 * 1.15 / l) : c, texelFetch(uLight, p, 0).a);
}`;
// Edge-avoiding à-trous filter on the light alone (so layer lines, letters
// and grain stay sharp), four passes with a widening step.
const CLEAN = `#version 300 es
precision highp float; uniform sampler2D uLight, uAlb, uNor; uniform float uN; uniform int uStep; out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy), hi = textureSize(uLight, 0) - 1;
  vec4 c = texelFetch(uLight, p, 0), n = texelFetch(uNor, p, 0) / uN; vec3 a = texelFetch(uAlb, p, 0).rgb / uN + 0.03;
  float l0 = log(dot(c.rgb, vec3(0.333)) + 0.02);
  vec3 s = vec3(0); float ws = 0.0;
  for (int y=-2;y<=2;y++) for (int x=-2;x<=2;x++) {
    ivec2 q = clamp(p + ivec2(x,y) * uStep, ivec2(0), hi);
    vec4 m = texelFetch(uNor, q, 0) / uN; vec3 b = texelFetch(uAlb, q, 0).rgb / uN + 0.03;
    vec3 e = texelFetch(uLight, q, 0).rgb;
    vec3 dn = m.xyz - n.xyz, da = log(b / a); float dl = log(dot(e, vec3(0.333)) + 0.02) - l0, dz = (m.w - n.w) / (0.02 * n.w * float(uStep) + 0.05);
    float w = exp(-float(x*x+y*y) / 3.0 - dot(dn,dn) * 22.0 - dot(da,da) * 1.2 - dz*dz * 0.5 - dl*dl * (uStep == 1 ? 0.8 : 3.0));
    s += e * w; ws += w;
  }
  o = vec4(s / ws, c.a);
}`;
// Develop like a small camera: bloom around the LEDs, vignette, filmic curve, sRGB.
const DEVELOP = `#version 300 es
precision highp float; uniform sampler2D uLight, uAlb; uniform float uN; uniform int uThumb; out vec4 o;
vec3 film(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
vec3 at(ivec2 p){ return texelFetch(uLight, p, 0).rgb * (texelFetch(uAlb, p, 0).rgb / uN + 0.03); }
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(uLight, 0); vec3 c = at(p);
  if (uThumb == 1) { float a = texelFetch(uLight, p, 0).a / uN; o = vec4(pow(film(c / max(a, 1e-3) * 0.85), vec3(1.0/2.2)), a); return; }
  vec3 b = vec3(0); float bw = 0.0;
  for (int i=0;i<40;i++){ float a=float(i)*2.4, r=sqrt(float(i)+0.5)*4.5; ivec2 q=p+ivec2(vec2(cos(a),sin(a))*r);
    if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,size))) continue; float w=exp(-r*0.09); b += max(min(at(q),8.0)-1.4,0.0)*w; bw += w; }
  c += b / max(bw,1e-3) * 0.22;
  vec2 q = gl_FragCoord.xy / vec2(size) - 0.5;
  o = vec4(pow(film(c * (1.0 - 0.75 * dot(q,q)) * EXPOSURE), vec3(1.0/2.2)), 1);
}`;
const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
const program = fs => { const p = gl.createProgram(); gl.attachShader(p, shader(gl.VERTEX_SHADER, VS)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const loc = {}; return { use: () => gl.useProgram(p), at: n => (n in loc ? loc[n] : (loc[n] = gl.getUniformLocation(p, n))) }; };

let scene, despeckle, clean, develop;
const texture = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, W, H);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); return t; };
const target = (...tex) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  tex.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
  gl.drawBuffers(tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); return f; };
const bind = (prog, ...pairs) => pairs.forEach(([name, tex], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(prog.at(name), i); });
let light, albedo, normal, ping, pong, sums, fPing, fPong;
window.setup = (glsl, exposure) => {
  scene = program(glsl); despeckle = program(DESPECKLE); clean = program(CLEAN); develop = program(DEVELOP.replace("EXPOSURE", exposure.toFixed(3)));
  [light, albedo, normal, ping, pong] = Array.from({ length: 5 }, texture);
  sums = target(light, albedo, normal); fPing = target(ping); fPong = target(pong);
  return gl.getParameter(gl.RENDERER);
};
/** o: { head:[x0,z0,x1,z1], h, full, shape, done, tower, thumb, colors:[[r,g,b]×4], bands:[×4], gloss, passes, spp } → RGBA bytes, bottom row first. */
window.draw = o => {
  gl.viewport(0, 0, W, H);
  gl.bindFramebuffer(gl.FRAMEBUFFER, sums); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); scene.use();
  gl.uniform2f(scene.at("uRes"), W, H); gl.uniform4fv(scene.at("uHead"), o.head); gl.uniform1f(scene.at("uH"), o.h); gl.uniform1f(scene.at("uFull"), o.full);
  for (const [n, v] of [["uShape", o.shape], ["uDone", o.done], ["uTower", o.tower], ["uThumb", o.thumb], ["uSpp", o.spp]]) gl.uniform1i(scene.at(n), Number(v || 0));
  gl.uniform3fv(scene.at("uCol"), o.colors.flat()); gl.uniform4fv(scene.at("uBand"), o.bands); gl.uniform1f(scene.at("uGloss"), o.gloss);
  for (let i = 0; i < o.passes; i++) { gl.uniform1i(scene.at("uPass"), i); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.flush(); }
  gl.disable(gl.BLEND);
  despeckle.use(); gl.uniform1f(despeckle.at("uN"), o.passes); gl.bindFramebuffer(gl.FRAMEBUFFER, fPong); bind(despeckle, ["uLight", light], ["uAlb", albedo]); gl.drawArrays(gl.TRIANGLES, 0, 3);
  clean.use(); gl.uniform1f(clean.at("uN"), o.passes);
  let from = pong, to = [fPing, ping], next = [fPong, pong];
  for (const step of [1, 2, 4, 8]) { gl.bindFramebuffer(gl.FRAMEBUFFER, to[0]); bind(clean, ["uLight", from], ["uAlb", albedo], ["uNor", normal]); gl.uniform1i(clean.at("uStep"), step);
    gl.drawArrays(gl.TRIANGLES, 0, 3); from = to[1]; [to, next] = [next, to]; }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); develop.use(); bind(develop, ["uLight", from], ["uAlb", albedo]);
  gl.uniform1f(develop.at("uN"), o.passes); gl.uniform1i(develop.at("uThumb"), Number(o.thumb || 0));
  gl.disable(gl.BLEND); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
  const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return px;
};
