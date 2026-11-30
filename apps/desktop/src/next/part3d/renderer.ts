import { INSTANCE, VERTEX, type MeshTable, type PartModel } from "./mesh";
import { rotation, type Camera, type Vec3 } from "./math";
import { AO_FS, BLUR_FS, DEPTH_FS, DEPTH_VS, FACE_FS, FACE_VS, LINE_FS, LINE_VS, QUAD_VS } from "./shaders";

/** How hard a frame may try. */
export interface Quality {
  dpr: number;
  ao: boolean;
  lines: boolean;
}

export interface Support {
  gl: WebGL2RenderingContext;
  /** Drawn by the processor: no graphics card, a remote desktop, a blocked driver. */
  software: boolean;
}

/** A WebGL2 context, or null when there is none to be had. */
export function createContext(canvas: HTMLCanvasElement): Support | null {
  const base: WebGLContextAttributes = { alpha: true, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: "default" };
  try {
    const gl = canvas.getContext("webgl2", { ...base, failIfMajorPerformanceCaveat: true });
    if (gl) return { gl: gl as WebGL2RenderingContext, software: softwareName(gl as WebGL2RenderingContext) };
    // Chromium hands out a software context only when asked plainly, and then
    // only where it is allowed at all.
    const slow = canvas.getContext("webgl2", { ...base, antialias: false });
    return slow ? { gl: slow as WebGL2RenderingContext, software: true } : null;
  } catch {
    return null;
  }
}

function softwareName(gl: WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    return /swiftshader|llvmpipe|basic render|software|warp/i.test(name);
  } catch {
    return false;
  }
}

interface Program {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface Uploaded {
  model: PartModel;
  vertices: WebGLBuffer;
  indices: WebGLBuffer;
  vaos: WebGLVertexArrayObject[];
  /** Half the diagonal of each mesh box. */
  radius: number[];
}

interface Target {
  w: number;
  h: number;
  depth: WebGLTexture;
  raw: WebGLTexture;
  ao: WebGLTexture;
  depthFb: WebGLFramebuffer;
  rawFb: WebGLFramebuffer;
  aoFb: WebGLFramebuffer;
}

/** Directions whose farthest point always counts, so that fitting never cuts. */
const REACH: Vec3[] = [];
for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) REACH.push([x, y, z]);

/** Points spread over the part of the model worth framing, outermost ones included. Metres, model axes. */
export function samplePoints(m: PartModel, max = 12000): Float32Array {
  const dv = new DataView(m.body.buffer, m.body.byteOffset, m.body.byteLength);
  const total = m.meshes.reduce((n, t) => n + t.vertexCount * t.instances, 0);
  const step = Math.max(1, Math.ceil(total / max));
  const out: number[] = [];
  let skip = 0;
  for (const t of m.meshes) {
    const at = (v: number): Vec3 => {
      const o = t.vertexOffset + v * VERTEX;
      return [
        t.min[0] + (t.size[0] * dv.getUint16(o, true)) / 65535,
        t.min[1] + (t.size[1] * dv.getUint16(o + 2, true)) / 65535,
        t.min[2] + (t.size[2] * dv.getUint16(o + 4, true)) / 65535,
      ];
    };
    const far = new Int32Array(REACH.length).fill(-1);
    const best = new Float64Array(REACH.length).fill(-Infinity);
    // Every vertex of a small mesh, some of a huge one.
    const look = Math.max(1, Math.floor(t.vertexCount / 20000));
    for (let v = 0; v < t.vertexCount; v += look) {
      const p = at(v);
      for (let k = 0; k < REACH.length; k++) {
        const d = REACH[k]!;
        const s = d[0] * p[0] + d[1] * p[1] + d[2] * p[2];
        if (s > best[k]!) {
          best[k] = s;
          far[k] = v;
        }
      }
    }
    const outer = [...new Set(far)].filter((v) => v >= 0).map(at);
    for (let i = 0; i < t.instances; i++) {
      const x = Array.from({ length: 12 }, (_, k) => dv.getFloat32(t.instanceOffset + i * INSTANCE + 4 * k, true));
      const put = (p: Vec3) => {
        const w = [0, 1, 2].map((r) => x[4 * r]! * p[0] + x[4 * r + 1]! * p[1] + x[4 * r + 2]! * p[2] + x[4 * r + 3]!);
        if (w.every((c, k) => c >= m.focus[k]! && c <= m.focus[k + 3]!)) out.push(...w);
      };
      outer.forEach(put);
      let v = skip;
      for (; v < t.vertexCount; v += step) put(at(v));
      skip = v - t.vertexCount;
    }
  }
  if (out.length < 9) {
    const b = m.bbox;
    for (let c = 0; c < 8; c++) out.push(b[c & 1 ? 3 : 0], b[c & 2 ? 4 : 1], b[c & 4 ? 5 : 2]);
  }
  return Float32Array.from(out);
}

export class PartRenderer {
  private gl: WebGL2RenderingContext;
  private face: Program;
  private line: Program;
  private depth: Program;
  private aoP: Program;
  private blur: Program;
  private empty: WebGLVertexArrayObject;
  private up: Uploaded | null = null;
  private target: Target | null = null;
  private center: Vec3 = [0, 0, 0];
  private reach = 1;
  dark = false;
  gone = false;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.face = this.program(FACE_VS, FACE_FS);
    this.line = this.program(LINE_VS, LINE_FS);
    this.depth = this.program(DEPTH_VS, DEPTH_FS);
    this.aoP = this.program(QUAD_VS, AO_FS);
    this.blur = this.program(QUAD_VS, BLUR_FS);
    this.empty = gl.createVertexArray()!;
  }

  private program(vs: string, fs: string): Program {
    const gl = this.gl;
    const p = gl.createProgram();
    if (!p) throw new Error("part3d: no program");
    const shaders = [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].map((type, i) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, i ? fs : vs);
      gl.compileShader(s);
      gl.attachShader(p, s);
      return s;
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`part3d: ${shaders.map((s) => gl.getShaderInfoLog(s)).join(" ")} ${gl.getProgramInfoLog(p)}`);
    }
    for (const s of shaders) gl.deleteShader(s);
    const u: Program["u"] = {};
    const n = (gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number) || 0;
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(p, i)?.name;
      if (name) u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  }

  /** Replace what is drawn. Keeps the frame of reference when only the detail changes. */
  setModel(model: PartModel) {
    this.drop();
    const gl = this.gl;
    // Vertices and instances first, indices after: one slice each.
    const split = model.meshes.reduce((n, t) => Math.max(n, t.instanceOffset + t.instances * INSTANCE), 0);
    const buffer = (target: number, data: Uint8Array) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return b;
    };
    gl.bindVertexArray(null);
    const vertices = buffer(gl.ARRAY_BUFFER, model.body.subarray(0, split));
    const indices = buffer(gl.ELEMENT_ARRAY_BUFFER, model.body.subarray(split));
    const vaos = model.meshes.map((t) => {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
      for (let a = 0; a < 6; a++) gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(0, 3, gl.UNSIGNED_SHORT, true, VERTEX, t.vertexOffset);
      gl.vertexAttribPointer(1, 2, gl.SHORT, true, VERTEX, t.vertexOffset + 8);
      gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, VERTEX, t.vertexOffset + 12);
      for (let r = 0; r < 3; r++) {
        gl.vertexAttribPointer(3 + r, 4, gl.FLOAT, false, INSTANCE, t.instanceOffset + 16 * r);
        gl.vertexAttribDivisor(3 + r, 1);
      }
      return vao;
    });
    gl.bindVertexArray(null);
    const b = model.bbox;
    this.center = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
    this.reach = Math.max(Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2, 1e-5);
    this.up = { model, vertices, indices, vaos, radius: model.meshes.map((t) => Math.hypot(...t.size) / 2) };
    this.base = split;
  }
  /** Where the index buffer starts in the body. */
  private base = 0;

  get model(): PartModel | null {
    return this.up?.model ?? null;
  }

  private drop() {
    const gl = this.gl;
    if (!this.up) return;
    gl.deleteBuffer(this.up.vertices);
    gl.deleteBuffer(this.up.indices);
    for (const v of this.up.vaos) gl.deleteVertexArray(v);
    this.up = null;
  }

  private dropTarget() {
    const gl = this.gl;
    const t = this.target;
    if (!t) return;
    for (const x of [t.depth, t.raw, t.ao]) gl.deleteTexture(x);
    for (const f of [t.depthFb, t.rawFb, t.aoFb]) gl.deleteFramebuffer(f);
    this.target = null;
  }

  private ensureTarget(w: number, h: number): Target {
    if (this.target && this.target.w === w && this.target.h === h) return this.target;
    this.dropTarget();
    const gl = this.gl;
    const tex = (internal: number, format: number, type: number, filter: number) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    };
    const fb = (attach: number, t: WebGLTexture) => {
      const f = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, attach, gl.TEXTURE_2D, t, 0);
      return f;
    };
    const depth = tex(gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.NEAREST);
    const raw = tex(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    const ao = tex(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.target = { w, h, depth, raw, ao, depthFb: fb(gl.DEPTH_ATTACHMENT, depth), rawFb: fb(gl.COLOR_ATTACHMENT0, raw), aoFb: fb(gl.COLOR_ATTACHMENT0, ao) };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return this.target;
  }

  private shared(p: Program, c: Camera, w: number, h: number, bias: number) {
    const gl = this.gl;
    const r = rotation(c.q);
    gl.useProgram(p.p);
    gl.uniformMatrix3fv(p.u.uRot!, false, [r[0]!, r[3]!, r[6]!, r[1]!, r[4]!, r[7]!, r[2]!, r[5]!, r[8]!]);
    const [cx, cy, cz] = this.center;
    gl.uniform3f(p.u.uCenter!, cx, cy, cz);
    // Camera x, y are measured from the model's origin; the shader works from its middle.
    const ox = c.x - (r[0]! * cx + r[1]! * cy + r[2]! * cz);
    const oy = c.y - (r[3]! * cx + r[4]! * cy + r[5]! * cz);
    gl.uniform4f(p.u.uView!, (2 * c.scale) / w, (2 * c.scale) / h, ox, oy);
    gl.uniform2f(p.u.uDepth!, 1 / (this.reach * 1.02), bias);
  }

  private each(c: Camera, p: Program, minPx: number, draw: (t: MeshTable, px: number) => void) {
    const gl = this.gl;
    const up = this.up!;
    up.model.meshes.forEach((t, i) => {
      const px = up.radius[i]! * c.scale;
      if (px < minPx || !t.instances) return;
      gl.bindVertexArray(up.vaos[i]!);
      gl.uniform3f(p.u.uMin!, ...t.min);
      gl.uniform3f(p.u.uSize!, ...t.size);
      draw(t, px);
    });
  }

  private type(t: MeshTable) {
    return t.wide === 4 ? this.gl.UNSIGNED_INT : this.gl.UNSIGNED_SHORT;
  }

  /** `w`, `h` are CSS pixels. */
  render(c: Camera, w: number, h: number, q: Quality) {
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    const W = Math.max(1, Math.round(w * q.dpr));
    const H = Math.max(1, Math.round(h * q.dpr));
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    if (!this.up || this.gone) return;

    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);

    let ao: WebGLTexture | null = null;
    if (q.ao) {
      const t = this.ensureTarget(Math.max(1, W >> 1), Math.max(1, H >> 1));
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.depthFb);
      gl.viewport(0, 0, t.w, t.h);
      gl.drawBuffers([gl.NONE]);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      this.shared(this.depth, c, w, h, 0);
      this.each(c, this.depth, 1.5, (m) => {
        if (m.opaque) gl.drawElementsInstanced(gl.TRIANGLES, m.opaque, this.type(m), m.indexOffset - this.base, m.instances);
      });
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(this.empty);
      const metres = [w / c.scale / t.w, 2 * this.reach * 1.02] as const;
      const radius = Math.min(26, Math.max(5, (0.05 * this.reach) / metres[0]));
      for (const [prog, fb, inputs] of [[this.aoP, t.rawFb, [["uZ", t.depth]]], [this.blur, t.aoFb, [["uZ", t.depth], ["uAoRaw", t.raw]]]] as const) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.useProgram(prog.p);
        inputs.forEach(([name, tex], i) => {
          gl.activeTexture(gl.TEXTURE0 + i);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.uniform1i(prog.u[name] ?? null, i);
        });
        gl.uniform2f(prog.u.uTexel ?? null, 1 / t.w, 1 / t.h);
        gl.uniform2f(prog.u.uWorld ?? null, ...metres);
        gl.uniform1f(prog.u.uRadius ?? null, radius);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.enable(gl.DEPTH_TEST);
      ao = t.ao;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, ao);

    const f = this.face;
    this.shared(f, c, w, h, 0);
    gl.uniform1i(f.u.uAo ?? null, 0);
    gl.uniform2f(f.u.uPixel ?? null, 1 / W, 1 / H);
    gl.uniform1f(f.u.uAoOn ?? null, ao ? 1 : 0);
    gl.uniform1f(f.u.uDark ?? null, this.dark ? 1 : 0);
    gl.uniform1f(f.u.uClear ?? null, 0);
    gl.uniform1f(f.u.uReach ?? null, this.reach);
    // Faces step back a little so that their own edges win.
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 1);
    let clear = false;
    this.each(c, f, 0.4, (m) => {
      if (m.opaque) gl.drawElementsInstanced(gl.TRIANGLES, m.opaque, this.type(m), m.indexOffset - this.base, m.instances);
      clear ||= m.clear > 0;
    });
    gl.disable(gl.POLYGON_OFFSET_FILL);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    if (q.lines) {
      const l = this.line;
      this.shared(l, c, w, h, 1.5e-4);
      gl.uniform1f(l.u.uDark ?? null, this.dark ? 1 : 0);
      for (const tangent of [false, true]) {
        this.each(c, l, 12, (m, px) => {
          const count = tangent ? m.tangent : m.sharp;
          if (!count) return;
          // Small parts would be all line and no part.
          const fade = Math.min(1, (px - 12) / 70);
          gl.uniform1f(l.u.uAlpha ?? null, fade * (tangent ? 0.07 : 0.27));
          const at = m.lineOffset + (tangent ? m.sharp * m.wide : 0) - this.base;
          gl.drawElementsInstanced(gl.LINES, count, this.type(m), at, m.instances);
        });
      }
    }
    if (clear) {
      this.shared(f, c, w, h, 0);
      gl.uniform1f(f.u.uClear ?? null, 1);
      this.each(c, f, 0.4, (m) => {
        if (m.clear) gl.drawElementsInstanced(gl.TRIANGLES, m.clear, this.type(m), m.indexOffset + m.opaque * m.wide - this.base, m.instances);
      });
    }
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  /** Everything on the graphics card, given back now rather than at collection. */
  dispose() {
    if (this.gone) return;
    this.gone = true;
    const gl = this.gl;
    this.drop();
    this.dropTarget();
    for (const p of [this.face, this.line, this.depth, this.aoP, this.blur]) gl.deleteProgram(p.p);
    gl.deleteVertexArray(this.empty);
  }
}
