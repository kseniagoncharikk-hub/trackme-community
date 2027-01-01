// Raw WebGL, no library. One shader, eight layers.
// Order is front to back: the sharp object is accumulated over the shutter (motion blur, lens
// blur and antialiasing in one go), then echoes and the shadow are composited *under* it.
import * as geo from './geometry.js?v=641e3093'
import { mix, mul, point, smooth, trs } from './math.js?v=641e3093'
import * as tl from './timeline.js?v=641e3093'

const VS = `
attribute vec3 aP, aN, aQ, aX;
uniform mat4 uM, uLate, uVP; uniform vec2 uJit; uniform float uBend, uLoose;
varying vec3 vW, vN, vQ, vX;
void main(){
  vec3 p = aP, n = aN;
  if (uBend != 0.) { p.z += uBend * (aP.y*aP.y - .2); n = normalize(vec3(0., -2.*uBend*aP.y, 1.)); }
  p.xy += uLoose * aX.z * vec2(aX.x*.16, -.2);        // the bow slackens
  vec4 w = mix(uM * vec4(p, 1.), uLate * vec4(p, 1.), aX.z*step(.5, uLoose + 1.)); // and trails
  vW = w.xyz; vN = mat3(uM[0].xyz, uM[1].xyz, uM[2].xyz) * n; vQ = aQ; vX = aX;
  gl_Position = uVP * w;
  gl_Position.xy += uJit * gl_Position.w;
}`

const FS = `
precision highp float;
varying vec3 vW, vN, vQ, vX;
uniform sampler2D uTex; uniform vec3 uGlowAt;
uniform float uKind, uAlpha, uGhost, uGlint, uGlow, uSeed, uCut;
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)) + uSeed) * 43758.5453); }
void main(){
  vec4 tx = texture2D(uTex, vQ.xy/vQ.z);
  float a = tx.a; vec3 col = tx.rgb/max(a, .004), V = normalize(vec3(0.,0.,${geo.D}.) - vW), N = normalize(vN);
  float flare = 1.;
  if (uKind > 2.5) { gl_FragColor = tx*uAlpha; return; }   // shadow
  if (uKind > 1.5) {                                       // card: untouched art, only light on it
    float front = gl_FrontFacing ? 1. : 0.; if (front < .5) N = -N;
    a = 1.; col = mix(vec3(.975,.945,.915), col, front);
    col *= mix(vec3(.84,.75,.80), vec3(1.), smoothstep(.0,.93, clamp(dot(N, normalize(vec3(-.1,.25,1.))),0.,1.)));
    flare = 0.;
  } else if (uKind > .5) {                                 // ribbon: art while tied, same satin once free
    if (dot(N,V) < 0.) N = -N;
    float wrap = clamp(dot(N, normalize(vec3(-.45,.8,.55)))*.5+.5,0.,1.), band = sin(vX.z*9.+.6)*.5+.5;
    vec3 satin = mix(vec3(.27,.12,.56), vec3(.55,.34,.86), smoothstep(.25,.95,wrap));
    satin = mix(satin, vec3(.74,.55,.96), .42*band*wrap);
    satin = mix(satin, vec3(.82,.66,.98), .6*smoothstep(.88,.97,abs(vX.x)));
    col = mix(col, satin, vX.y); a = mix(a, 1., vX.y);
  } else if (vX.x > 1.5 && uCut > 0.) {                     // inside of the box
    col = mix(col, vec3(.93,.36,.38), .34)*(1. - .35*vX.y); a = 1.;
  }
  if (a < max(uCut, .004)) discard;
  if (uCut > 0.) a = 1.;
  col += uGlow*exp(-dot(vW-uGlowAt,vW-uGlowAt)*1.3)*vec3(.5,.27,.18)*flare;
  // Red leads, violet follows: one optical flare that lights up the highlights already in the art.
  float s = dot(vW, vec3(.66,.66,.25)), l = dot(col, vec3(.3,.5,.2));
  float g1 = exp(-pow((s-uGlint)*2.8,2.)), g2 = exp(-pow((s-uGlint+.5)*2.3,2.));
  float onViolet = smoothstep(-.05,.12, col.b-col.r);
  col += (g1*mix(vec3(1.,.44,.36), vec3(.34,.27,.42), onViolet)*(.10 + 1.2*l*l) + g2*vec3(.30,.20,.66)*(.05 + .6*l*l))*flare;
  a *= uAlpha;
  if (uGhost > 0.) { a *= uGhost*(.42 + .58*smoothstep(.1,.6,l)); col = mix(col, vec3(.98,.60,.62), .22); }
  col = clamp(col + (hash(gl_FragCoord.xy)-.5)*.016, 0., 1.);
  gl_FragColor = vec4(col*a, a);
}`

const LAG = 26, FRAMES = 6, ONE = trs([0, 0, 0], [0, 0, 0])

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'high-performance' })
    if (!gl) throw new Error('WebGL is not available')
    this.gl = gl; this.canvas = canvas; this.tier = 2; this.cardTex = null
    this.build()
  }

  build() {
    const gl = this.gl, sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s))
      return s
    }
    const p = gl.createProgram()
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    ['aP', 'aN', 'aQ', 'aX'].forEach((n, k) => gl.bindAttribLocation(p, k, n))
    gl.linkProgram(p); gl.useProgram(p)
    this.u = {}
    for (let k = 0; k < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); k++) { const n = gl.getActiveUniform(p, k).name; this.u[n] = gl.getUniformLocation(p, n) }
    const up = ({ v, i }, usage = gl.STATIC_DRAW) => {
      const m = { vb: gl.createBuffer(), ib: gl.createBuffer(), n: i.length }
      gl.bindBuffer(gl.ARRAY_BUFFER, m.vb); gl.bufferData(gl.ARRAY_BUFFER, v, usage)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, i, gl.STATIC_DRAW)
      return m
    }
    this.rib = geo.ribbonArray()
    this.mesh = {
      tree: up(geo.treeMesh()), treeShadow: up(geo.treeShadowMesh()), shadow: up(geo.shadowMesh()),
      body: up(geo.bodyMesh()), lid: up(geo.lidMesh()), bow: up(geo.bowMesh()), card: up(geo.cardMesh()), ribbon: up({ v: this.rib, i: geo.ribbonIndex() }, gl.DYNAMIC_DRAW),
    }
    for (let k = 0; k < 4; k++) gl.enableVertexAttribArray(k)
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND)
  }

  texture(source) {
    const gl = this.gl, t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE)
    return t
  }
  setTree(img) { this.treeTex = this.texture(img) }
  setGift(img) { this.giftTex = this.texture(img) }
  setCard(img) {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 2048
    c.getContext('2d').drawImage(img, 0, 0, 1024, 2048)
    if (this.cardTex) this.gl.deleteTexture(this.cardTex)
    this.cardTex = this.texture(c)
  }

  resize(w, h, dpr) {
    this.w = w; this.h = h
    const k = Math.min(dpr, [1, 1.5, 2][this.tier])
    this.canvas.width = Math.round(w * k); this.canvas.height = Math.round(h * k)
    const portrait = smooth(1.15, 0.85, w / h) // 1 on phones: leave room for the headline
    const D = geo.D, halfH = Math.max(mix(2.75, 3.75, portrait), 1.86 / (w / h)), shift = mix(-0.02, -0.12, portrait)
    this.tan = halfH / D; this.shift = shift; this.aspect = w / h
    const n = 1, f = 40
    this.view = trs([0, 0, -D], [0, 0, 0]); this.inv = trs([0, 0, D], [0, 0, 0])
    this.vp = mul([1 / (this.tan * this.aspect), 0, 0, 0, 0, 1 / this.tan, 0, 0, 0, -shift, -(f + n) / (f - n), -1, 0, 0, -2 * f * n / (f - n), 0], this.view)
  }

  /** View-space home of the card, so that it lands on the HTML rectangle to the pixel. */
  setTarget(r) {
    const z = -7, k = this.tan * 7
    this.target = {
      pos: [((r.left + r.width / 2) / this.w * 2 - 1) * k * this.aspect, (1 - (r.top + r.height / 2) / this.h * 2 - this.shift) * k, z],
      size: r.width / this.w * 2 * k * this.aspect,
    }
  }

  draw(name, { m, late = m, alpha = 1, blur = 0, kind = 0, tex, cut = 0.82, loose = 0, bend = 0, ghost = 0, offset }, pass) {
    const gl = this.gl, u = this.u, mesh = this.mesh[name]
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ib)
    for (let k = 0; k < 4; k++) gl.vertexAttribPointer(k, 3, gl.FLOAT, false, geo.STRIDE * 4, k * 12)
    gl.uniformMatrix4fv(u.uM, false, m); gl.uniformMatrix4fv(u.uLate, false, late)
    gl.uniform1f(u.uKind, kind); gl.uniform1f(u.uCut, cut); gl.uniform1f(u.uLoose, loose)
    gl.uniform1f(u.uBend, bend); gl.uniform1f(u.uGhost, ghost); gl.uniform1f(u.uAlpha, alpha * (pass.weight ?? 1))
    const px = pass.jx ?? 0, py = pass.jy ?? 0 // half a pixel for antialiasing, more for defocus
    gl.uniform2f(u.uJit, px * (blur / this.aspect + 1.2 / this.canvas.width) + (offset?.[0] ?? 0), py * (blur + 1.2 / this.canvas.height) + (offset?.[1] ?? 0))
    gl.drawElements(gl.TRIANGLES, mesh.n, gl.UNSIGNED_SHORT, 0)
  }

  objects(t, a, ptr, ghost = 0, offset) {
    const list = [], tree = tl.tree(t, a, ptr)
    if (tree.show && this.treeTex) list.push(['tree', { m: tree.m, late: tl.tree(t - 95, a, ptr).m, tex: this.treeTex, cut: 0, alpha: tree.alpha, blur: tree.blur, ghost, offset }])
    const look = tl.giftLook(t, a), body = tl.body(t, a, ptr)
    const c = tl.card(t, a, point(mul(this.view, body), 0, 0, -1.35), this.target)
    if (c.show && !ghost && this.cardTex) list.push(['card', { m: mul(this.inv, c.m), kind: 2, tex: this.cardTex, bend: c.bend }])
    if (look.show && this.giftTex) {
      const frames = Array.from({ length: FRAMES }, (_, k) => tl.lid(t - k * LAG, a, ptr)), tex = this.giftTex
      const L = { tex, alpha: look.lidAlpha, blur: look.lidBlur, ghost, offset }
      if (t > a.open + 200) { // tied, the strips are simply part of the picture on the body
        geo.ribbon(this.rib, t, a, frames, LAG)
      } else geo.ribbon(this.rib, t, { ...a, open: 1e9 }, frames, LAG)
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.mesh.ribbon.vb); this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.rib)
      list.push(['lid', { m: frames[0], ...L }], ['bow', { m: frames[0], late: tl.lid(t - mix(14, 105, smooth(550, 1150, t - a.leave)), a, ptr), loose: tl.untie(t, a, 0.5), ...L }])
      list.push(['ribbon', { m: ONE, kind: 1, ...L }], ['body', { m: body, tex, alpha: look.bodyAlpha, blur: look.bodyBlur, ghost, offset }])
    }
    return list
  }

  pass(list, pass, func) {
    const gl = this.gl
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.colorMask(false, false, false, false); gl.depthMask(true); gl.depthFunc(gl.LESS)
    for (const [n, o] of list) this.draw(n, o, pass)
    gl.colorMask(true, true, true, true); gl.depthMask(false); gl.depthFunc(gl.EQUAL); gl.blendFunc(...func)
    for (const [n, o] of list) this.draw(n, o, pass)
    gl.depthMask(true)
  }

  render(t, a, ptr = [0, 0]) {
    const gl = this.gl, u = this.u
    if (gl.isContextLost() || !this.treeTex) return
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniformMatrix4fv(u.uVP, false, this.vp)
    const look = tl.giftLook(t, a)
    gl.uniform1f(u.uGlint, look.glint); gl.uniform1f(u.uGlow, look.glow)
    gl.uniform3fv(u.uGlowAt, point(tl.body(t, a, ptr[0]), 0, 0.35, -1.3))

    const o = t - a.open, l = t - a.leave
    const moving = t - a.start < 1500 || (l > 0 && l < 1200) || (o > 0 && o < tl.OPEN_MS)
    const n = moving ? [2, 5, 8][this.tier] : [2, 3, 4][this.tier]
    const shutter = mix(20, 5, smooth(1150, 1450, o))
    for (let k = 0; k < n; k++) {
      const r = Math.sqrt((k + 0.5) / n), g = k * 2.39996
      gl.uniform1f(u.uSeed, k * 1.7 + (t % 1000) * 0.01)
      this.pass(this.objects(t - (moving ? shutter * k / n : 0), a, ptr[0]), { weight: 1 / n, jx: n > 1 ? r * Math.cos(g) : 0, jy: n > 1 ? r * Math.sin(g) : 0 }, [gl.ONE, gl.ONE])
    }
    const under = [gl.ONE_MINUS_DST_ALPHA, gl.ONE], e = tl.echo(t, a)
    if (this.tier > 0) for (let k = 1; k <= 3; k++) {
      const isTree = l < 300, s = isTree ? e * 0.8 : e * 0.8
      const g = s * [0, 0.85, 0.6, 0.36][k]
      if (g > 0.02) this.pass(this.objects(t - 46 * k, a, mix(ptr[0], ptr[1], k / 3), g, [-0.022 * e * k, -0.008 * e * k]), {}, under)
    }
    const sh = tl.shadow(t, a)
    gl.disable(gl.DEPTH_TEST); gl.blendFunc(...under)
    // Higher object: wider, fainter shadow.
    const cast = (name, tex, x, y, up, alpha) => tex && alpha > 0.01 && this.draw(name, {
      m: trs([x, y, 0], [0, 0, 0], [1 + up * 0.16, 1 + up * 0.22, 1]), tex, kind: 3, alpha: alpha * (1 - Math.min(0.6, Math.max(-0.1, up) * 0.55)),
    }, {})
    cast('treeShadow', this.treeTex, 0, 0, tl.tree(t, a, ptr[0]).y, sh.tree)
    if (sh.gift > 0) { const c = point(tl.body(t, a, ptr[0]), 0, -0.25, -1.4); cast('shadow', this.giftTex, c[0], -1.98, Math.max(-0.3, c[1] + 0.25), sh.gift) }
    gl.enable(gl.DEPTH_TEST)
  }
}
