/* The GPU half of scripts/spool-render.mjs: sums many small passes of scene.glsl in float
   buffers (one long draw would trip the GPU watchdog) and hands the four sums back. */
const gl = document.getElementById("c").getContext("webgl2", { antialias: false });
gl.getExtension("EXT_color_buffer_float"); gl.getExtension("EXT_float_blend");
const VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0, 1); }`;
let prog;
window.setup = glsl => {
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, glsl)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  return gl.getParameter(gl.RENDERER);
};
/** o: { size, kind, finish, plastic, tag, crop, logo, spp, passes } → 4 × w × w × 4 floats, bottom row first
    (w = size, or crop.size: only that square of the picture, its corner given from the top left). */
window.draw = async o => {
  const W = o.crop?.size || o.size, at = n => gl.getUniformLocation(prog, n), tex = [0, 1, 2, 3].map(() => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, W, W); return t; });
  const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  tex.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)); gl.drawBuffers(tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  gl.viewport(0, 0, W, W); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.useProgram(prog);
  gl.uniform2f(at("uRes"), o.size, o.size); gl.uniform2f(at("uOrigin"), o.crop?.x || 0, o.crop ? o.size - o.crop.y - W : 0);
  if (o.logo) { const n = Math.sqrt(o.logo.length); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, o.logo); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.uniform1i(at("uLogo"), 0); }
  for (const [n, v] of [["uTag", o.tag || 0], ["uSpp", o.spp], ["uKind", o.kind], ["uFinish", o.finish]]) gl.uniform1i(at(n), v); gl.uniform1f(at("uPlastic"), o.plastic);
  gl.enable(gl.SCISSOR_TEST); const T = 128, one = new Uint8Array(4 * 4);
  for (let i = 0; i < o.passes; i++) { gl.uniform1i(at("uPass"), i);
    for (let y = 0; y < W; y += T) { gl.scissor(0, y, W, T); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.flush(); }
    if (i % 2) { const s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); while (gl.clientWaitSync(s, 0, 0) === gl.TIMEOUT_EXPIRED) await new Promise(r => setTimeout(r, 2)); gl.deleteSync(s); } }
  gl.disable(gl.SCISSOR_TEST);
  const out = new Float32Array(W * W * 16);
  for (let i = 0; i < 4; i++) { gl.readBuffer(gl.COLOR_ATTACHMENT0 + i); gl.readPixels(0, 0, W, W, gl.RGBA, gl.FLOAT, out, i * W * W * 4); }
  for (let i = 0; i < out.length; i++) out[i] /= o.passes;
  tex.forEach(t => gl.deleteTexture(t)); gl.deleteFramebuffer(f); return out;
};
