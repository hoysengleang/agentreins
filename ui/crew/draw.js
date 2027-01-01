// Paints people with the graphics card (WebGL 2, no library). Everyone is painted into one hidden picture; crew.js then
// copies each of them to their place on the page. That way one page needs only one connection to the graphics card.
import { BONES, PARTS } from "./body.js";
import { DESK, FRONT, place, skeleton } from "./pose.js";

const VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in uvec4 aJoint;
layout(location = 3) in vec4 aWeight;
layout(location = 4) in float aOpen;
uniform vec4 uBones[${BONES.length * 3}];
uniform vec4 uView;   // metres to clip space: x, y, and the point in the middle
uniform float uFuzz, uShells;
out vec3 vRest, vNormal, vAt;
out float vOpen, vHigh;
void main() {
  float high = uShells > 1.0 ? float(gl_InstanceID) / (uShells - 1.0) : 0.0;
  vec4 p = vec4(aPos + aNormal * uFuzz * high, 1.0);
  vec4 a = vec4(0.0), b = a, c = a;
  for (int i = 0; i < 4; i++) { int j = int(aJoint[i]) * 3; a += uBones[j] * aWeight[i]; b += uBones[j + 1] * aWeight[i]; c += uBones[j + 2] * aWeight[i]; }
  vec3 at = vec3(dot(a, p), dot(b, p), dot(c, p));
  at.y -= uFuzz * high * high * 0.45; // wool and hair hang a little
  vRest = aPos; vHigh = high; vOpen = aOpen; vAt = at;
  vNormal = vec3(dot(a.xyz, aNormal), dot(b.xyz, aNormal), dot(c.xyz, aNormal));
  // seen from a little above, and from close enough that near things look bigger
  float y = at.y - uView.w, z = at.z, up = y * 0.9945 - z * 0.1045, deep = y * 0.1045 + z * 0.9945, close = 5.2 / (5.2 - deep);
  gl_Position = vec4((at.x - uView.z) * close * uView.x, up * close * uView.y, -deep * 0.5, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vRest, vNormal, vAt;
in float vOpen, vHigh;
uniform int uPaint;
uniform vec3 uColor, uColor2;
uniform vec4 uFace, uFace2;  // lids, brow, frown, smile; mouth, look x, look y, big eye
uniform vec4 uGlow;          // the light of the screen
uniform float uGrey, uNight, uShow;
out vec4 color;

float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float soft(float d, float w) { return clamp(0.5 - d / w, 0.0, 1.0); }
/** How far from an arc: a mouth or a brow. */
float arc(vec2 p, vec2 half_, float rise) { float t = clamp(p.x / half_.x, -1.0, 1.0); return length(vec2(p.x - t * half_.x, p.y - rise * (t * t - 0.4))) - half_.y; }

void main() {
  vec3 n = normalize(vNormal), base = uColor;
  float shine = 0.0, glow = 0.0, open = vOpen, wrap = 0.35;
  vec3 warm = vec3(0.0);
  if (uPaint == 0) { // skin, and the face on it
    wrap = 0.5; warm = vec3(0.26, 0.05, 0.03); shine = 0.07; base *= vec3(0.93, 0.87, 0.86);
    vec2 p = vRest.xy; float w = max(fwidth(p.x) + fwidth(p.y), 0.0012) * 0.9, front = step(0.03, vRest.z) * step(1.40, p.y);
    if (front > 0.0) {
      vec2 q = vec2(abs(p.x), p.y); vec3 ink = vec3(0.022, 0.014, 0.011), line = mix(uColor2, ink, 0.45);
      base = mix(base, vec3(0.86, 0.23, 0.16), 0.24 * exp(-dot(q - vec2(0.083, 1.502), q - vec2(0.083, 1.502)) / 0.00075));
      for (float s = -1.0; s < 2.0; s += 2.0) {
        float big = s > 0.0 ? uFace2.w : 0.0; vec2 e = p - vec2(s * 0.0525, 1.549); vec2 r = vec2(0.0155, 0.0212) * (1.0 + big * 0.75);
        float lid = 1.0 - uFace.x, open_ = max(lid, 0.02);
        vec2 look = vec2(uFace2.y * 0.0075, uFace2.z * 0.0065) * (1.0 + big);
        vec2 d = (e - look) / (r * vec2(1.0, mix(0.14, 1.0, open_)));
        base = mix(base, ink, soft((length(d) - 1.0) * r.x, w));
        base = mix(base, vec3(1.0), soft(length(e - look - vec2(0.0052, 0.0075) * (1.0 + big)) - 0.0050 * (1.0 + big), w) * step(0.55, lid));
        vec2 b = e - vec2(s * 0.002, 0.0415 + uFace.y * 0.0135 + big * 0.012); b.y += s * b.x * (0.10 + uFace.z * 0.55);
        base = mix(base, line, soft(arc(b, vec2(0.0225, 0.0042), -0.0065), w) * 0.92);
      }
      // the mouth: a line when shut; open, everything between its upper and its lower edge
      vec2 m = p - vec2(0.0, 1.4585);
      float smile = uFace.w, gape = uFace2.x, wide = mix(0.0265, 0.0245 + 0.006 * smile, gape), t = clamp(m.x / wide, -1.0, 1.0);
      float upper = (t * t - 0.4) * 0.0135 * smile + 0.004 * gape, deep = gape * 0.034 * sqrt(max(1.0 - t * t, 0.0)), lower = upper - deep;
      float within = soft(max(m.y - upper, lower - m.y) * 0.85, w) * step(0.06, gape) * soft(abs(m.x) - wide, w);
      vec3 inside = mix(vec3(0.20, 0.022, 0.022), vec3(0.80, 0.24, 0.20), smoothstep(0.012, 0.004, m.y - lower) * step(0.3, gape));
      inside = mix(inside, vec3(0.95, 0.93, 0.88), soft(upper - 0.0062 - m.y, w) * smoothstep(0.35, 0.6, gape * smile));
      base = mix(base, inside, within);
      base = mix(base, vec3(0.27, 0.06, 0.045), soft(arc(m, vec2(0.0265, 0.0030), 0.0145 * smile), w) * (1.0 - smoothstep(0.04, 0.12, gape)));
    }
  } else if (uPaint == 1 || uPaint == 5) { // wool, or hair: thin layers with holes in them, so only threads are left
    bool hair = uPaint == 5;
    vec3 q = hair ? vec3(vRest.x / 0.0068, vRest.y / 0.032, vRest.z / 0.0082) : vRest / 0.0078;
    if (hair) q.y += hash(vec3(floor(q.x), 7.0, floor(q.z))) * 9.0; // locks start at different heights, or they'd lie in rows like tiles
    vec3 cell = floor(q);
    float r = hash(cell + 40.0), tall = hair ? 0.42 + 0.58 * r : 0.3 + 0.7 * r;
    if (vHigh > 0.0) {
      vec3 f = fract(q) - 0.5; f -= n * dot(f, n);
      if (vHigh > tall || length(f) > 0.68 * (1.0 - vHigh / tall * 0.72)) discard;
    }
    wrap = hair ? 0.3 : 0.55;
    if (hair) {
      float lock = 0.5 + 0.5 * sin(vRest.x * 150.0 + sin(vRest.y * 34.0) * 1.6 + vRest.z * 90.0);
      base *= mix(0.60, 1.10, vHigh) * mix(0.93, 1.06, r) * mix(0.86, 1.08, lock); shine = 0.14;
    } else {
      float rib = 0.5 + 0.5 * sin(atan(vRest.x, vRest.z) * 46.0), trim = max(smoothstep(1.296, 1.306, vRest.y), smoothstep(0.90, 0.885, vRest.y));
      base *= mix(0.72, 1.07, vHigh) * mix(0.95, 1.045, r); base *= mix(1.0, mix(0.86, 1.03, rib), trim);
    }
    open *= mix(0.80, 1.0, vHigh);
  } else if (uPaint == 2) { // the lead's jacket, with a shirt and a tie in the opening
    vec2 p = vRest.xy; float w = 0.0022, x = abs(p.x), front = step(0.02, vRest.z);
    float v = x - (p.y - 1.075) * 0.36, collar_ = x - (p.y - 1.075) * 0.36 - 0.034 * smoothstep(1.10, 1.17, p.y) * smoothstep(1.335, 1.25, p.y);
    float inside = soft(v, w) * step(1.075, p.y) * front;
    base = mix(base, base * 1.55 + 0.012, soft(collar_, w) * step(1.085, p.y) * front);
    base = mix(base, vec3(0.90, 0.89, 0.85), inside);
    float tie = x - mix(0.0165, 0.0095, smoothstep(1.08, 1.27, p.y)); tie = min(tie, max(x - 0.0165, abs(p.y - 1.288) - 0.014));
    base = mix(base, uColor2, soft(tie, w) * inside);
    base = mix(base, base * 0.35, soft(abs(p.x) - 0.0014, w) * step(p.y, 1.075) * front);
    base = mix(base, vec3(0.05, 0.045, 0.04), soft(length(p - vec2(0.018, 1.035)) - 0.0068, w) * front);
    base *= mix(0.94, 1.05, hash(floor(vRest / 0.004))); wrap = 0.42;
  } else if (uPaint == 3) { base *= mix(0.93, 1.05, hash(floor(vRest / 0.005))); // trousers and caps
  } else if (uPaint == 4) { base = mix(base, vec3(0.88, 0.86, 0.80), smoothstep(0.024, 0.020, vRest.y)); shine = 0.18; // shoes with a pale sole
  } else if (uPaint == 6) { // laptop: its back faces us, with a small lit mark
    float lid = smoothstep(0.018, 0.022, vRest.y); vec2 p = vRest.xy - vec2(0.0, 0.118); shine = 0.35;
    float ring_ = abs(length(p) - 0.0155) - 0.0036, stem = max(abs(p.x - 0.0165) - 0.0034, abs(p.y - 0.002) - 0.019);
    glow = lid * step(0.11, vRest.z) * soft(min(ring_, stem), 0.0022);
  } else if (uPaint == 7) { base = mix(vec3(0.93, 0.90, 0.82), base, step(0.0, n.z)); // a book: covers outside, paper inside
  } else if (uPaint == 8) { base = mix(base, uColor2, smoothstep(0.0015, 0.0, abs(vRest.y + 0.008) - 0.009)); shine = 0.45; // a mug with a band
  } else if (uPaint == 9) { float rim = length(vRest.xy); base = rim > 0.078 ? vec3(0.32, 0.17, 0.08) : base; shine = 0.6; }

  base = mix(base, vec3(dot(base, vec3(0.3, 0.55, 0.15))) * 0.72 + 0.16, uGrey);
  vec3 sun = normalize(vec3(-0.50, 0.72, 0.62)), back = normalize(vec3(0.85, 0.30, -0.55));
  float day = 1.0 - uNight, lit = clamp((dot(n, sun) + wrap) / (1.0 + wrap), 0.0, 1.0);
  lit *= lit * 0.35 + 0.65;
  vec3 sky = mix(vec3(0.60, 0.68, 0.72), vec3(0.16, 0.22, 0.27), uNight), ground = mix(vec3(0.42, 0.37, 0.30), vec3(0.07, 0.08, 0.08), uNight), key = mix(vec3(1.16, 1.06, 0.92), vec3(0.50, 0.55, 0.60), uNight);
  vec3 light = mix(ground, sky, n.y * 0.5 + 0.5) * open + key * lit * mix(open, 1.0, 0.55);
  vec3 c = base * light;
  c += base * warm * (1.0 - abs(lit * 2.0 - 0.9)) * day;                          // light that goes through skin comes out red
  float edge = pow(clamp(1.0 - n.z, 0.0, 1.0), 2.6);
  c += (base * 0.75 + 0.10) * edge * clamp(dot(n, back) + 0.35, 0.0, 1.0) * mix(vec3(0.95, 0.90, 0.78), vec3(0.62, 0.82, 0.86), uNight) * 1.05 * open;
  c += shine * pow(max(dot(n, normalize(sun + vec3(0.0, 0.0, 1.0))), 0.0), 34.0) * key * open;
  vec3 to = vec3(0.0, ${(DESK + 0.12).toFixed(2)}, 0.24) - vAt; float far = dot(to, to);
  c += base * uGlow.rgb * uGlow.a * clamp(dot(n, normalize(to)) + 0.25, 0.0, 1.0) / (1.0 + far * 11.0);
  c = mix(c, vec3(1.0, 0.98, 0.92) * mix(0.96, 1.25, uNight), glow);
  c = c / (1.0 + max(max(c.r, c.g), c.b) * 0.16) * 1.10;                          // bright things keep their color
  color = vec4(pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0) * uShow;
}`;

const PAINT = { skin: 0, wool: 1, suit: 2, cloth: 3, shoe: 4, hair: 5, laptop: 6, book: 7, mug: 8, lens: 9 };
const linear = new Map();
/** "#rrggbb" as the graphics card wants it: three numbers for the amount of light. */
export function light(hex) {
  let c = linear.get(hex);
  if (!c) linear.set(hex, c = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2));
  return c;
}

export class Painter {
  /** Null when this browser or computer can't do it. The page then shows drawn faces instead. */
  static create() {
    try {
      const canvas = new OffscreenCanvas(256, 256), gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: true });
      return gl && new Painter(canvas, gl);
    } catch { return null; }
  }

  constructor(canvas, gl) {
    this.canvas = canvas; this.gl = gl; this.parts = new Map(); this.bones = new Float32Array(BONES.length * 12);
    const program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(program, s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    this.at = new Proxy({}, { get: (seen, name) => (seen[name] ??= gl.getUniformLocation(program, name)) });
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
    // a flat board that hides what's behind it: the card in front of its agent
    this.board = this.upload({ pos: new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), normal: new Float32Array(12), joints: new Uint8Array(16).fill(BONES.length - 1), weights: new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0]), open: new Uint8Array(4), index: new Uint16Array([0, 1, 2, 0, 2, 3]), count: 6 });
  }

  get lost() { return this.gl.isContextLost(); }

  upload(m) {
    const { gl } = this, vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    [[m.pos, 3, gl.FLOAT, false], [m.normal, 3, gl.FLOAT, false], [m.joints, 4, gl.UNSIGNED_BYTE, null], [m.weights, 4, gl.UNSIGNED_BYTE, true], [m.open, 1, gl.UNSIGNED_BYTE, true]].forEach(([data, size, type, norm], i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); gl.enableVertexAttribArray(i);
      if (norm === null) gl.vertexAttribIPointer(i, size, type, 0, 0); else gl.vertexAttribPointer(i, size, type, norm, 0, 0);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.index, gl.STATIC_DRAW);
    return { vao, count: m.count };
  }

  has(name) { return this.parts.has(name); }
  add(name, mesh) { this.parts.set(name, this.upload(mesh)); }

  /** Start a new picture with room for `w` by `h` dots. */
  begin(w, h, night) {
    const { gl, canvas } = this, tall = Math.ceil(h / 256) * 256;
    this.peak = Math.max(tall, (this.peak ?? 0) - 2); // the most that was needed lately
    if (canvas.width !== w || canvas.height < tall || canvas.height > this.peak * 2 + 256) { canvas.width = w; canvas.height = tall; } // changing it is slow, so not often
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(this.at.uNight, night); gl.uniform1f(this.at.uShow, 1);
  }

  /**
   * Paint one person into `box`, a part of the picture in dots. `view` is { scale: dots per metre, x, y: the point of the
   * world in the middle }. `card` is the board they stand behind, or null. `feet`: only what shows below a carried card.
   */
  person(box, view, look, pose, { card = null, feet = false } = {}) {
    const { gl, at, bones } = this, f = pose.face, last = (BONES.length - 1) * 12;
    gl.viewport(box.x, this.canvas.height - box.y - box.h, box.w, box.h);
    gl.uniform4f(at.uView, (2 * view.scale) / box.w, (2 * view.scale) / box.h, view.x, view.y);
    if (card) { // it leaves no color, only depth
      bones.set([card.right - card.left, 0, 0, (card.left + card.right) / 2, 0, card.top - card.bottom, 0, (card.top + card.bottom) / 2, 0, 0, 1, FRONT], last);
      gl.uniform4fv(at.uBones, bones); gl.uniform1f(at.uShells, 1); gl.uniform1f(at.uFuzz, 0);
      gl.colorMask(false, false, false, false); gl.bindVertexArray(this.board.vao); gl.drawElements(gl.TRIANGLES, this.board.count, gl.UNSIGNED_SHORT, 0); gl.colorMask(true, true, true, true);
    }
    skeleton(pose, bones);
    gl.uniform4fv(at.uBones, bones);
    gl.uniform4f(at.uFace, f.lids, f.brow, f.frown, f.smile); gl.uniform4f(at.uFace2, f.mouth, f.eyes[0], f.eyes[1], f.big);
    gl.uniform1f(at.uGrey, look.grey ? 1 : 0);
    gl.uniform4f(at.uGlow, 0.55, 0.8, 0.75, pose.laptop * 0.9);
    this.fine = view.scale;
    if (feet) { this.part("trousers", look.pants, look.pants); this.part("shoes", "#3a3431", "#ffffff"); return; }
    this.part("head", look.skin, look.hair); this.part("hands", look.skin, look.hair);
    if (look.lead) this.part("jacket", look.shirt, look.tie); else this.part("jumper", look.shirt, look.shirt);
    this.part(look.style, look.hair, look.hair);
    if (look.style === "cap") this.part("hat", look.cap, look.cap);
    for (const [thing, color, other] of [["laptop", "#c9ccc6", "#ffffff"], ["book", look.accent, "#f2ead8"], ["mug", "#f1ece0", look.accent], ["lens", "#c8a04a", "#ffffff"]]) {
      if (pose[thing] < 0.02) continue;
      bones.set(place(pose, thing), last);
      gl.uniform4fv(at.uBones, bones);
      this.part(thing, color, other);
    }
  }

  part(name, color, other) {
    const p = this.parts.get(name), { gl, at } = this, fuzz = PARTS[name].fuzz ?? 0;
    if (!p) return;
    const shells = fuzz ? Math.max(5, Math.min(11, Math.ceil(fuzz * this.fine * 1.25))) : 1; // threads get a layer per dot, not more
    gl.uniform1i(at.uPaint, PAINT[PARTS[name].paint]); gl.uniform3fv(at.uColor, light(color)); gl.uniform3fv(at.uColor2, light(other));
    gl.uniform1f(at.uShells, shells); gl.uniform1f(at.uFuzz, fuzz);
    gl.bindVertexArray(p.vao);
    if (shells > 1) gl.drawElementsInstanced(gl.TRIANGLES, p.count, gl.UNSIGNED_SHORT, 0, shells); else gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_SHORT, 0);
  }

  /** The finished picture, ready to be copied from. Close it afterwards. */
  end() { return this.canvas.transferToImageBitmap(); }
}
