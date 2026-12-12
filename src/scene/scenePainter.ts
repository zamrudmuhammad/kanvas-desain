/**
 * Draws a `Scene` (extract.ts) with WebGL2. Every operation is one instance of a quad; one fragment shader draws all of
 * them: rounded boxes with borders and gradients, blurred shadows, lines of text from a glyph atlas, and pictures.
 * Nothing is photographed: the shapes are evaluated per pixel at the zoom there is, so edges stay sharp at any scale.
 * Text lines are rasterised into an atlas at the zoom they need (a base atlas for the whole page, and a sharper one
 * for the lines in view once the camera rests).
 */

import { premult, type ImageOp, type Op, type Raster, type Scene, type Stop, type TextOp } from "./extract";

const FLOATS = 48;
const STRIDE = FLOATS * 4;
const RAMP_ROWS = 1024;
const RAMP_SIZE = 256;
const ATLAS_WIDTH = 8192;
const ATLAS_MAX_HEIGHT = 8192;
/** A text atlas may hold this many pixels (4 bytes each, plus mip levels). */
const ATLAS_MAX_PIXELS = 20_000_000;
/** A vector picture is painted at the density that stays within this many pixels, at most RASTER_MAX_TIER. */
const RASTER_MAX_PIXELS = 6_000_000;
const RASTER_MAX_TIER = 4;
const TEXT_PAD = 2;
/** Atlas tiers tried for the whole page, best first. */
const BASE_TIERS = [4, 3, 2, 1, 0.5];
/** Lower densities made besides the best one. */
const LOW_TIERS = [2.8, 2, 1.4, 1, 0.7, 0.5, 0.35, 0.25];
const MAX_IMAGE_EDGE = 4096;

const VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec2 corner;
layout(location=1) in vec4 aQuad;
layout(location=2) in vec4 aShape;
layout(location=3) in vec4 aRadii;
layout(location=4) in vec4 aFill;
layout(location=5) in vec4 aBw;
layout(location=6) in vec4 aBc;
layout(location=7) in vec4 aClip;
layout(location=8) in vec4 aM7;
layout(location=9) in vec4 aGrad;
layout(location=10) in vec4 aM9;
layout(location=11) in vec4 aUv0;
layout(location=12) in vec4 aUv1;
uniform vec2 uOrigin;
uniform float uZoom;
uniform vec2 uView;
uniform float uFlip;
out vec2 vLocal;
out vec4 vUv;
flat out vec4 fShape;
flat out vec4 fRadii;
flat out vec4 fFill;
flat out vec4 fBw;
flat out vec4 fBc;
flat out vec4 fClip;
flat out vec4 fM7;
flat out vec4 fGrad;
flat out vec4 fM9;
void main() {
  vec2 local = aQuad.xy + corner * aQuad.zw;
  vec2 screen = uOrigin + local * uZoom;
  vec2 clip = screen / uView * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y * uFlip, 0.0, 1.0);
  vLocal = local;
  vUv = vec4(mix(aUv0.xy, aUv0.zw, corner), mix(aUv1.xy, aUv1.zw, corner));
  fShape = aShape; fRadii = aRadii; fFill = aFill; fBw = aBw; fBc = aBc; fClip = aClip; fM7 = aM7; fGrad = aGrad; fM9 = aM9;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec4 vUv;
flat in vec4 fShape;
flat in vec4 fRadii;
flat in vec4 fFill;
flat in vec4 fBw;
flat in vec4 fBc;
flat in vec4 fClip;
flat in vec4 fM7;
flat in vec4 fGrad;
flat in vec4 fM9;
uniform sampler2D uAtlas;
uniform sampler2D uSharp;
uniform sampler2D uRamp;
uniform sampler2D uImage;
uniform float uScale;
uniform vec4 uPage;
uniform float uPageRadius;
out vec4 outColor;

float pickR(vec2 q, vec4 r) {
  return q.x < 0.0 ? (q.y < 0.0 ? r.x : r.w) : (q.y < 0.0 ? r.y : r.z);
}
float sdBox(vec2 q, vec2 b, vec4 r) {
  float rad = min(pickR(q, r), min(b.x, b.y));
  vec2 d = abs(q) - b + rad;
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - rad;
}
// Corners that are one ellipse: the box is squeezed so the corners are circles. The distance is kept near a real one.
float sdBoxA(vec2 q, vec2 b, vec4 r, float asp) {
  if (asp <= 0.0 || abs(asp - 1.0) < 0.002) return sdBox(q, b, r);
  q.y /= asp; b.y /= asp;
  return sdBox(q, b, r) * min(1.0, asp);
}
float cover(float d) { return clamp(0.5 - d * uScale, 0.0, 1.0); }

void main() {
  vec2 p = vLocal;
  float kind = fM7.z;
  float keep = cover(sdBox(p - (uPage.xy + uPage.zw * 0.5), uPage.zw * 0.5, vec4(uPageRadius)));
  if (fClip.z > 0.0) {
    keep *= cover(sdBox(p - (fClip.xy + fClip.zw * 0.5), fClip.zw * 0.5, vec4(fM7.x)));
  }
  if (keep <= 0.0) discard;
  vec4 color = vec4(0.0);
  vec2 half_ = fShape.zw * 0.5;
  vec2 q = p - (fShape.xy + half_);
  if (kind < 0.5) {
    float outer = cover(sdBoxA(q, half_, fRadii, fM9.w));
    vec4 base = fFill;
    if (fM9.x > 0.5) {
      vec2 gp = p;
      float fade = 1.0;
      bool outside = false;
      if (fBc.z > 0.5) {
        vec2 qq = p - fFill.xy;
        vec2 ts = fFill.zw;
        vec2 wrapped = qq - ts * floor(qq / ts);
        gp = vec2(fBc.x > 0.5 ? wrapped.x : qq.x, fBc.y > 0.5 ? wrapped.y : qq.y);
        outside = (fBc.x < 0.5 && (qq.x < 0.0 || qq.x >= ts.x)) || (fBc.y < 0.5 && (qq.y < 0.0 || qq.y >= ts.y));
        // A pattern finer than a pixel or two would shimmer; it fades out instead.
        fade = clamp((min(ts.x, ts.y) * uScale - 2.0) / 3.0, 0.0, 1.0);
      }
      float t = fM9.x < 1.5 ? dot(gp - fGrad.xy, fGrad.zw) + 0.5 : length((gp - fGrad.xy) * fGrad.zw);
      t = clamp(t, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0;
      vec4 g = texture(uRamp, vec2(t, (fM7.w + 0.5) / ${RAMP_ROWS}.0));
      base = outside ? vec4(0.0) : vec4(g.rgb * g.a, g.a) * fade;
    }
    float bw = fBw.x + fBw.y + fBw.z + fBw.w;
    if (bw > 0.0) {
      vec2 inner = vec2(fShape.z - fBw.w - fBw.y, fShape.w - fBw.x - fBw.z);
      vec2 center = vec2(fShape.x + fBw.w + inner.x * 0.5, fShape.y + fBw.x + inner.y * 0.5);
      float shrink = max(max(fBw.x, fBw.y), max(fBw.z, fBw.w));
      float cin = cover(sdBoxA(p - center, max(inner * 0.5, vec2(0.0)), max(fRadii - shrink, 0.0), fM9.w));
      color = (base * cin + fBc * (1.0 - cin)) * outer;
    } else {
      color = base * outer;
    }
  } else if (kind < 1.5) {
    float a;
    if (fM9.z > 0.5) a = texture(uSharp, vUv.zw).a; else a = texture(uAtlas, vUv.xy).a;
    color = fFill * a;
  } else if (kind < 2.5) {
    float d = sdBoxA(q, half_, fRadii, fM9.w);
    float sigma = max(fM9.y, 0.01);
    color = fFill / (1.0 + exp(d / (sigma * 0.6)));
  } else if (kind < 3.5) {
    float outer = cover(sdBoxA(q, half_, fRadii, fM9.w));
    color = texture(uImage, vUv.xy) * outer;
  } else {
    // Inset shadow: the box shrunk by the spread and moved by the offset stays clear; the rest of the element is shadowed.
    float sigma = max(fM9.y, 0.01);
    float elem = cover(sdBoxA(q, half_, fRadii, fM9.w));
    float d = sdBoxA(q - fBw.xy, max(half_ - fBw.z, vec2(0.0)), max(fRadii - fBw.z, vec4(0.0)), fM9.w);
    float clear = 1.0 / (1.0 + exp(d / (sigma * 0.6)));
    color = fFill * (1.0 - clear) * elem;
  }
  outColor = color * (keep * fM7.y);
}`;

const BLIT_VERTEX = `#version 300 es
layout(location=0) in vec2 corner;
uniform vec4 uRect;
uniform vec4 uUv;
uniform vec2 uView;
out vec2 vUv;
void main() {
  vec2 p = uRect.xy + corner * uRect.zw;
  vUv = mix(uUv.xy, uUv.zw, corner);
  vec2 clip = p / uView * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

const BLIT_FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 outColor;
void main() { outColor = texture(uTex, vUv); }`;

/** A page already drawn at one zoom, held as a texture: while the zoom stays, a pan only copies it. */
interface PageCache {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
  /** Device pixels. */
  width: number;
  height: number;
  /** The part of the page it holds, in page CSS pixels. */
  rect: { x: number; y: number; w: number; h: number };
  /** What it was drawn for: zoom x density and the page's size on screen. */
  scale: number;
  boxW: number;
  boxH: number;
}

/** A cache is at most this many device pixels on a side. */
const CACHE_MAX_EDGE = 4096;
/** The share of the view a cache holds beyond what is on screen, each side, so an ordinary pan stays inside it. */
const CACHE_MARGIN = 0.4;
/** The zoom has to hold still this long before a page is cached (while zooming, drawing it directly is cheaper). */
const CACHE_STABLE_MS = 120;

export interface Texture {
  texture: WebGLTexture;
  width: number;
  height: number;
}

interface Batch {
  start: number;
  count: number;
  image: Raster | null;
}

interface Atlas {
  texture: WebGLTexture;
  tier: number;
  width: number;
  height: number;
  /** op index → uv rect [u0, v0, u1, v1] */
  uvs: Map<number, [number, number, number, number]>;
}

interface RasterTexture {
  texture: WebGLTexture;
  /** Device pixels per CSS pixel it was painted at. */
  tier: number;
}

export interface PageProgram {
  scene: Scene;
  data: Float32Array;
  buffer: WebGLBuffer;
  batches: Batch[];
  rows: Map<Op, number>;
  textOps: { op: TextOp; index: number }[];
  base: Atlas | null;
  /** The text atlas at every density it was made for, lowest first (`base` is the one in use). */
  atlases: Atlas[];
  sharp: (Atlas & { rect: { x: number; y: number; w: number; h: number } }) | null;
  rasters: Map<Raster, RasterTexture>;
  imageOps: { op: ImageOp; index: number }[];
  bytes: number;
  cache: PageCache | null;
  /** The zoom and size last drawn, and when they last changed. */
  lastKey: string;
  keyAt: number;
}

const canvasOf = (frame: HTMLIFrameElement, width: number, height: number) => {
  const doc = frame.contentDocument ?? document;
  const canvas = doc.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

export class ScenePainter {
  readonly gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private corner: WebGLBuffer;
  private ramp: WebGLTexture;
  private rampData: Uint8ClampedArray;
  private rampNext = 0;
  private view = { width: 0, height: 0 };
  private vao: WebGLVertexArrayObject;
  private blit!: { program: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl || gl.isContextLost()) throw new Error("WebGL2 context lost — tutup lalu buka ulang aplikasi");
    this.gl = gl;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("WebGL2 shader unavailable (context lost)");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || "shader compile failed");
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "program");
    this.program = program;
    for (const name of ["uOrigin", "uZoom", "uView", "uFlip", "uAtlas", "uSharp", "uRamp", "uImage", "uScale", "uPage", "uPageRadius"]) {
      this.u[name] = gl.getUniformLocation(program, name);
    }
    const blit = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, BLIT_VERTEX], [gl.FRAGMENT_SHADER, BLIT_FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "blit shader");
      gl.attachShader(blit, shader);
    }
    gl.linkProgram(blit);
    if (!gl.getProgramParameter(blit, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(blit) ?? "blit program");
    this.blit = { program: blit, u: {} };
    for (const name of ["uRect", "uUv", "uView", "uTex"]) this.blit.u[name] = gl.getUniformLocation(blit, name);
    this.vao = gl.createVertexArray()!;
    this.corner = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.ramp = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.ramp);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, RAMP_SIZE, RAMP_ROWS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.rampData = new Uint8ClampedArray(RAMP_SIZE * 4);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  resize(width: number, height: number, density: number) {
    const w = Math.max(1, Math.round(width * density));
    const h = Math.max(1, Math.round(height * density));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.view = { width, height };
  }

  /** Gets the context ready to draw into the shared canvas (the stage has cleared it). */
  begin() {
    const { gl } = this;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(this.u.uView, this.view.width, this.view.height);
    gl.uniform1f(this.u.uFlip, 1);
    gl.uniform1i(this.u.uAtlas, 0);
    gl.uniform1i(this.u.uRamp, 1);
    gl.uniform1i(this.u.uImage, 2);
    gl.uniform1i(this.u.uSharp, 3);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.ramp);
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Gradient ramps

  /** Rows of the shared ramp texture hold one gradient each. */
  private addRamp(stops: Stop[]): number {
    const { gl } = this;
    const row = this.rampNext++ % RAMP_ROWS;
    const data = this.rampData;
    for (let i = 0; i < RAMP_SIZE; i++) {
      const t = i / (RAMP_SIZE - 1);
      let a = stops[0];
      let b = stops[stops.length - 1];
      if (t <= stops[0].pos) b = a;
      else if (t >= stops[stops.length - 1].pos) a = b;
      else {
        for (let s = 0; s < stops.length - 1; s++) {
          if (t >= stops[s].pos && t <= stops[s + 1].pos) {
            a = stops[s];
            b = stops[s + 1];
            break;
          }
        }
      }
      const span = b.pos - a.pos;
      const k = span > 1e-6 ? (t - a.pos) / span : 0;
      // CSS blends premultiplied colours.
      const pa = premult(a.color);
      const pb = premult(b.color);
      const r = pa[0] + (pb[0] - pa[0]) * k;
      const g = pa[1] + (pb[1] - pa[1]) * k;
      const bl = pa[2] + (pb[2] - pa[2]) * k;
      const al = pa[3] + (pb[3] - pa[3]) * k;
      const un = al > 1e-6 ? 1 / al : 0;
      data[i * 4] = r * un * 255;
      data[i * 4 + 1] = g * un * 255;
      data[i * 4 + 2] = bl * un * 255;
      data[i * 4 + 3] = al * 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.ramp);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, RAMP_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return row;
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Pages

  async load(scene: Scene): Promise<PageProgram> {
    const { gl } = this;
    const ops = scene.ops;
    const data = new Float32Array(Math.max(1, ops.length) * FLOATS);
    const buffer = gl.createBuffer()!;
    const program: PageProgram = {
      scene,
      data,
      buffer,
      batches: [],
      rows: new Map(),
      textOps: [],
      base: null,
      atlases: [],
      sharp: null,
      rasters: new Map(),
      imageOps: [],
      bytes: data.byteLength,
      cache: null,
      lastKey: "",
      keyAt: 0,
    };
    ops.forEach((op, index) => {
      if (op.t === "text") program.textOps.push({ op, index });
      else if (op.t === "image") program.imageOps.push({ op, index });
      else if (op.t === "box" && op.gradient) program.rows.set(op, this.addRamp(op.gradient.stops));
    });
    // Text first: the atlas decides each line's uv; pictures are painted once at their base size.
    this.buildBase(program);
    for (const { op } of program.imageOps) this.paintRaster(program, op.raster, this.rasterTier(op.raster));
    this.fill(program);
    return program;
  }

  /** Writes every instance (and the batches that share a picture) from the scene and the current atlases. */
  private fill(program: PageProgram) {
    const { gl } = this;
    const { data, scene } = program;
    const ops = scene.ops;
    program.batches = [];
    let batch: Batch | null = null;
    const textUv = new Map<number, number>();
    program.textOps.forEach(({ index }, i) => textUv.set(index, i));
    ops.forEach((op, index) => {
      const o = index * FLOATS;
      data.fill(0, o, o + FLOATS);
      const clip = op.clip;
      data[o + 24] = clip ? clip.x : 0;
      data[o + 25] = clip ? clip.y : 0;
      data[o + 26] = clip ? clip.w : 0;
      data[o + 27] = clip ? clip.h : 0;
      data[o + 28] = clip ? clip.r : 0;
      data[o + 29] = op.opacity;
      const put = (offset: number, v: number[]) => v.forEach((n, i) => (data[o + offset + i] = n));
      let image: Raster | null = null;
      if (op.t === "box") {
        put(0, [op.x, op.y, op.w, op.h]);
        put(4, [op.x, op.y, op.w, op.h]);
        put(8, op.radii);
        data[o + 30] = 0;
        data[o + 39] = op.aspect ?? 0;
        if (op.fill) put(12, premult(op.fill));
        if (op.border) {
          put(16, op.border.widths);
          put(20, premult(op.border.color));
        }
        if (op.gradient) {
          if (op.tile) {
            // A tiled gradient has no flat fill or border: its slots carry the tile (origin and size, repeat flags).
            put(12, [op.tile.x, op.tile.y, op.tile.w, op.tile.h]);
            put(20, [op.tile.repeatX ? 1 : 0, op.tile.repeatY ? 1 : 0, 1, 0]);
          }
          put(32, op.gradient.a);
          data[o + 36] = op.gradient.kind === "linear" ? 1 : 2;
          data[o + 31] = program.rows.get(op) ?? 0;
        }
      } else if (op.t === "shadow") {
        const reach = op.inset ? 0 : op.sigma * 3;
        put(0, [op.x - reach, op.y - reach, op.w + reach * 2, op.h + reach * 2]);
        put(4, [op.x, op.y, op.w, op.h]);
        put(8, op.radii);
        put(12, premult(op.color));
        data[o + 30] = op.inset ? 4 : 2;
        data[o + 37] = op.sigma;
        data[o + 39] = op.aspect ?? 0;
        if (op.inset) put(16, [op.inset.dx, op.inset.dy, op.inset.spread, 0]);
      } else if (op.t === "text") {
        const base = program.base?.uvs.get(index);
        const sharp = program.sharp?.uvs.get(index);
        const tier = program.base?.tier ?? 1;
        const pad = TEXT_PAD / tier;
        put(0, [op.x - pad, op.y - pad, op.w + pad * 2, op.h + pad * 2]);
        put(4, [op.x, op.y, op.w, op.h]);
        put(12, premult(op.color));
        data[o + 30] = 1;
        if (base) put(40, base);
        if (sharp && program.sharp) {
          const sp = TEXT_PAD / program.sharp.tier;
          // The sharp cell has its own padding, so its quad differs a little; use the sharp pad for both.
          put(0, [op.x - sp, op.y - sp, op.w + sp * 2, op.h + sp * 2]);
          put(44, sharp);
          data[o + 38] = 1;
        } else if (!base) {
          data[o + 29] = 0;
        }
        void textUv;
      } else {
        put(0, [op.x, op.y, op.w, op.h]);
        put(4, [op.x, op.y, op.w, op.h]);
        put(8, op.radii);
        put(40, op.uv);
        data[o + 30] = 3;
        image = op.raster;
      }
      if (!batch || batch.image !== image) {
        batch = { start: index, count: 0, image };
        program.batches.push(batch);
      }
      batch.count++;
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, program.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Text atlas

  /**
   * Draws `lines` into one atlas at `tier` device pixels per CSS pixel. Returns null when they do not fit.
   */
  private rasterise(scene: Scene, lines: { op: TextOp; index: number }[], tier: number): Atlas | null {
    type Cell = { index: number; op: TextOp; w: number; h: number; x: number; y: number };
    const cells: Cell[] = lines.map(({ op, index }) => ({
      index,
      op,
      w: Math.ceil(op.w * tier) + TEXT_PAD * 2,
      h: Math.ceil(op.h * tier) + TEXT_PAD * 2,
      x: 0,
      y: 0,
    }));
    if (cells.some((c) => c.w > ATLAS_WIDTH)) return null;
    // Shelf packing, tallest first.
    const order = [...cells].sort((a, b) => b.h - a.h);
    let shelfY = 0;
    let shelfH = 0;
    let cursor = 0;
    for (const cell of order) {
      if (cursor + cell.w > ATLAS_WIDTH) {
        shelfY += shelfH;
        shelfH = 0;
        cursor = 0;
      }
      cell.x = cursor;
      cell.y = shelfY;
      cursor += cell.w;
      shelfH = Math.max(shelfH, cell.h);
    }
    const height = Math.ceil((shelfY + shelfH) / 64) * 64;
    const usedWidth = Math.max(64, Math.ceil(Math.max(...cells.map((c) => c.x + c.w)) / 64) * 64);
    if (height > ATLAS_MAX_HEIGHT || usedWidth * height > ATLAS_MAX_PIXELS) return null;
    const canvas = canvasOf(scene.frame, usedWidth, Math.max(64, height));
    const ctx = canvas.getContext("2d")!;
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#fff";
    const spacingSupported = "letterSpacing" in ctx;
    let lastFont = "";
    for (const cell of cells) {
      const { op } = cell;
      ctx.setTransform(tier, 0, 0, tier, cell.x + TEXT_PAD, cell.y + TEXT_PAD);
      if (op.font !== lastFont) {
        ctx.font = op.font;
        lastFont = op.font;
      }
      if (spacingSupported) (ctx as unknown as { letterSpacing: string }).letterSpacing = op.spacing;
      const metrics = ctx.measureText(op.text);
      const ascent = metrics.fontBoundingBoxAscent ?? parseFloat(op.font.match(/([\d.]+)px/)?.[1] ?? "16") * 0.8;
      const squeeze = metrics.width > 0 ? op.w / metrics.width : 1;
      // The page laid the line out itself; a slightly different width here is rounding, so fit it exactly.
      if (Math.abs(squeeze - 1) > 0.002 && Math.abs(squeeze - 1) < 0.08) ctx.scale(squeeze, 1);
      ctx.fillText(op.text, 0, ascent);
    }
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const uvs = new Map<number, [number, number, number, number]>();
    for (const cell of cells) {
      uvs.set(cell.index, [cell.x / canvas.width, cell.y / canvas.height, (cell.x + cell.w) / canvas.width, (cell.y + cell.h) / canvas.height]);
    }
    return { texture, tier, width: canvas.width, height: canvas.height, uvs };
  }

  private buildBase(program: PageProgram) {
    if (program.textOps.length === 0) return;
    for (const tier of BASE_TIERS) {
      const atlas = this.rasterise(program.scene, program.textOps, tier);
      if (atlas) {
        program.base = atlas;
        program.atlases = [atlas];
        program.bytes += Math.round(atlas.width * atlas.height * 4 * (4 / 3));
        // The same lines at lower densities, drawn at their own size: a zoomed-out page uses the one nearest its need instead
        // of shrinking the biggest one through mip levels alone, which makes small text soft.
        for (const low of LOW_TIERS) {
          if (low >= atlas.tier - 0.01) continue;
          const smaller = this.rasterise(program.scene, program.textOps, low);
          if (!smaller) continue;
          program.atlases.unshift(smaller);
          program.bytes += Math.round(smaller.width * smaller.height * 4 * (4 / 3));
        }
        program.atlases.sort((a, b) => a.tier - b.tier);
        return;
      }
    }
  }

  /** The atlas for a zoom needing `need` device pixels per CSS pixel: the smallest one that is dense enough. */
  private atlasFor(program: PageProgram, need: number): Atlas | null {
    let best: Atlas | null = null;
    for (const atlas of program.atlases) {
      if (atlas.tier >= need * 0.95) {
        best = atlas;
        break;
      }
    }
    return best ?? program.atlases[program.atlases.length - 1] ?? null;
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Pictures

  /** The density a picture is painted at, once, at load: as sharp as RASTER_MAX_PIXELS allows for a vector, natural size for a bitmap. */
  private rasterTier(raster: Raster) {
    if (!raster.vector) return 1;
    const area = Math.max(1, raster.width * raster.height);
    return Math.max(1, Math.min(RASTER_MAX_TIER, Math.sqrt(RASTER_MAX_PIXELS / area)));
  }

  private paintRaster(program: PageProgram, raster: Raster, tier: number) {
    const { gl } = this;
    const existing = program.rasters.get(raster);
    if (existing && existing.tier >= tier) return;
    let width = Math.max(1, Math.round(raster.width * tier));
    let height = Math.max(1, Math.round(raster.height * tier));
    const limit = Math.min(1, MAX_IMAGE_EDGE / width, MAX_IMAGE_EDGE / height);
    width = Math.max(1, Math.floor(width * limit));
    height = Math.max(1, Math.floor(height * limit));
    const canvas = canvasOf(program.scene.frame, width, height);
    const ctx = canvas.getContext("2d")!;
    try {
      raster.paint(ctx, width, height);
    } catch {
      return;
    }
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    } catch {
      gl.deleteTexture(texture);
      return;
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (existing) {
      gl.deleteTexture(existing.texture);
      program.bytes -= Math.round(raster.width * existing.tier * raster.height * existing.tier * 4 * (4 / 3));
    }
    program.rasters.set(raster, { texture, tier: width / Math.max(1, raster.width) });
    program.bytes += Math.round(width * height * 4 * (4 / 3));
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Drawing

  /**
   * Draws the page with its top-left at (`x`,`y`) on screen at `zoom`, inside a `w`x`h` rounded rectangle (screen px).
   */
  draw(program: PageProgram, x: number, y: number, w: number, h: number, zoom: number, density: number, radius: number) {
    const { gl, u } = this;
    gl.uniform2f(u.uOrigin, x, y);
    gl.uniform1f(u.uZoom, zoom);
    gl.uniform1f(u.uScale, zoom * density);
    gl.uniform4f(u.uPage, 0, 0, w / zoom, h / zoom);
    gl.uniform1f(u.uPageRadius, radius / zoom);
    this.drawBatches(program);
  }

  private drawBatches(program: PageProgram) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, program.base?.texture ?? null);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, program.sharp?.texture ?? program.base?.texture ?? null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.ramp);
    gl.bindBuffer(gl.ARRAY_BUFFER, program.buffer);
    for (const batch of program.batches) {
      if (batch.image) {
        const held = program.rasters.get(batch.image);
        if (!held) continue;
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, held.texture);
      }
      const base = batch.start * STRIDE;
      for (let i = 0; i < 12; i++) {
        gl.enableVertexAttribArray(i + 1);
        gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, STRIDE, base + i * 16);
        gl.vertexAttribDivisor(i + 1, 1);
      }
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.count);
    }
  }

  /**
   * Draws a page at (`x`,`y`) on screen, `w`x`h` big. While the zoom holds still the page is drawn once into a texture that
   * holds the view and a margin around it; a pan then only copies that texture, which costs next to nothing however heavy
   * the page is. While the zoom changes, or the camera leaves the texture, the page is drawn directly as before.
   */
  drawPage(program: PageProgram, x: number, y: number, w: number, h: number, zoom: number, density: number, radius: number, now: number) {
    const scale = zoom * density;
    const wanted = this.atlasFor(program, scale);
    if (wanted && wanted !== program.base) {
      program.base = wanted;
      this.fill(program);
    }
    const key = `${scale}|${w}|${h}`;
    if (key !== program.lastKey) {
      program.lastKey = key;
      program.keyAt = now;
    }
    const viewW = this.view.width;
    const viewH = this.view.height;
    const devW = Math.ceil(viewW * density);
    const devH = Math.ceil(viewH * density);
    // The part of the page on screen, in page pixels.
    const vx0 = Math.max(0, -x / zoom);
    const vy0 = Math.max(0, -y / zoom);
    const vx1 = Math.min(w / zoom, (viewW - x) / zoom);
    const vy1 = Math.min(h / zoom, (viewH - y) / zoom);
    if (vx1 <= vx0 || vy1 <= vy0) return;
    const holds = (c: PageCache) =>
      c.scale === scale && c.boxW === w && c.boxH === h && c.rect.x <= vx0 + 1e-6 && c.rect.y <= vy0 + 1e-6 && c.rect.x + c.rect.w >= vx1 - 1e-6 && c.rect.y + c.rect.h >= vy1 - 1e-6;
    let cache = program.cache;
    if (!(cache && holds(cache))) {
      const stable = now - program.keyAt >= CACHE_STABLE_MS;
      if (!stable || devW > CACHE_MAX_EDGE || devH > CACHE_MAX_EDGE) {
        this.draw(program, x, y, w, h, zoom, density, radius);
        return;
      }
      cache = this.buildCache(program, w, h, zoom, density, radius, vx0, vy0, vx1, vy1);
    }
    this.copyCache(cache, x, y, zoom, density);
  }

  private buildCache(
    program: PageProgram,
    w: number,
    h: number,
    zoom: number,
    density: number,
    radius: number,
    vx0: number,
    vy0: number,
    vx1: number,
    vy1: number,
  ): PageCache {
    const { gl, u } = this;
    const s = zoom * density;
    // Device-pixel aligned, so the copy is exact: the margin goes where the view is, within the edge limit.
    const grow = (lo: number, hi: number, limit: number) => {
      const want = (hi - lo) * s;
      const room = Math.max(0, Math.min(CACHE_MAX_EDGE, Math.ceil(want * (1 + CACHE_MARGIN * 2))) - want);
      const a = Math.max(0, Math.floor(lo * s - room / 2));
      const b = Math.min(Math.ceil(limit * s), Math.ceil(hi * s + room / 2));
      return [a, b] as const;
    };
    const [x0, x1] = grow(vx0, vx1, w / zoom);
    const [y0, y1] = grow(vy0, vy1, h / zoom);
    const width = Math.min(CACHE_MAX_EDGE, x1 - x0);
    const height = Math.min(CACHE_MAX_EDGE, y1 - y0);
    let cache = program.cache;
    if (!cache || cache.width !== width || cache.height !== height) {
      if (cache) this.freeCache(program);
      const texture = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      cache = { texture, fbo, width, height, rect: { x: 0, y: 0, w: 0, h: 0 }, scale: 0, boxW: 0, boxH: 0 };
      program.cache = cache;
      program.bytes += width * height * 4;
    }
    cache.rect = { x: x0 / s, y: y0 / s, w: width / s, h: height / s };
    cache.scale = s;
    cache.boxW = w;
    cache.boxH = h;
    // Draw the page into it: the same shader, with the page's corner at (-x0, -y0) and the output flipped so row 0 is the top.
    gl.bindFramebuffer(gl.FRAMEBUFFER, cache.fbo);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(u.uView, width / density, height / density);
    gl.uniform1f(u.uFlip, -1);
    gl.uniform2f(u.uOrigin, -x0 / density, -y0 / density);
    gl.uniform1f(u.uZoom, zoom);
    gl.uniform1f(u.uScale, s);
    gl.uniform4f(u.uPage, 0, 0, w / zoom, h / zoom);
    gl.uniform1f(u.uPageRadius, radius / zoom);
    this.drawBatches(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform2f(u.uView, this.view.width, this.view.height);
    gl.uniform1f(u.uFlip, 1);
    return cache;
  }

  /** Puts the cache on screen with its page corner at (`x`,`y`). */
  private copyCache(cache: PageCache, x: number, y: number, zoom: number, density: number) {
    const { gl } = this;
    const s = zoom * density;
    const left = x + (cache.rect.x * s) / density;
    const top = y + (cache.rect.y * s) / density;
    const cw = cache.width / density;
    const ch = cache.height / density;
    // Only what is on screen.
    const sx0 = Math.max(left, 0);
    const sy0 = Math.max(top, 0);
    const sx1 = Math.min(left + cw, this.view.width);
    const sy1 = Math.min(top + ch, this.view.height);
    if (sx1 <= sx0 || sy1 <= sy0) return;
    gl.useProgram(this.blit.program);
    gl.uniform2f(this.blit.u.uView, this.view.width, this.view.height);
    gl.uniform4f(this.blit.u.uRect, sx0, sy0, sx1 - sx0, sy1 - sy0);
    gl.uniform4f(this.blit.u.uUv, (sx0 - left) / cw, (sy0 - top) / ch, (sx1 - left) / cw, (sy1 - top) / ch);
    gl.uniform1i(this.blit.u.uTex, 4);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, cache.texture);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.useProgram(this.program);
  }

  private freeCache(program: PageProgram) {
    const cache = program.cache;
    if (!cache) return;
    this.gl.deleteFramebuffer(cache.fbo);
    this.gl.deleteTexture(cache.texture);
    program.bytes -= cache.width * cache.height * 4;
    program.cache = null;
  }

  /** A page that is off screen gives its cache back. */
  dropCache(program: PageProgram) {
    this.freeCache(program);
  }

  release(program: PageProgram) {
    const { gl } = this;
    this.freeCache(program);
    gl.deleteBuffer(program.buffer);
    for (const atlas of program.atlases) gl.deleteTexture(atlas.texture);
    if (program.atlases.length === 0 && program.base) gl.deleteTexture(program.base.texture);
    if (program.sharp) gl.deleteTexture(program.sharp.texture);
    for (const held of program.rasters.values()) gl.deleteTexture(held.texture);
    program.rasters.clear();
    program.scene.dispose();
  }
}
