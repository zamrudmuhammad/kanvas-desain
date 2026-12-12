/**
 * A WebGL2 painter for page pictures: textured rectangles with rounded corners, in screen pixels. It knows nothing about
 * pages or the camera; `PageEngine` decides which texture goes where.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageTexture {
  texture: WebGLTexture;
  /** Pixels in the picture. */
  width: number;
  height: number;
  bytes: number;
}

const VERTEX = `#version 300 es
in vec2 corner;
uniform vec4 uQuad;
uniform vec4 uUv;
uniform vec2 uView;
out vec2 vUv;
out vec2 vScreen;
void main() {
  vec2 p = uQuad.xy + corner * uQuad.zw;
  vScreen = p;
  vUv = mix(uUv.xy, uUv.zw, corner);
  vec2 clip = p / uView * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vScreen;
uniform sampler2D uTex;
uniform vec4 uClip;
uniform float uRadius;
out vec4 color;
float roundBox(vec2 p, vec2 half_, float r) {
  vec2 q = abs(p) - half_ + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}
void main() {
  vec2 half_ = uClip.zw * 0.5;
  float d = roundBox(vScreen - (uClip.xy + half_), half_, uRadius);
  float cover = clamp(0.5 - d, 0.0, 1.0);
  vec4 t = texture(uTex, vUv);
  color = vec4(t.rgb * cover, cover);
}`;

/** Pixels uploaded in one frame. */
const STRIP_PIXELS = 1_200_000;

export const intersect = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
};

export class PageGL {
  readonly gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private uniforms: Record<"quad" | "uv" | "view" | "clip" | "radius" | "tex", WebGLUniformLocation | null>;
  private view = { width: 0, height: 0 };
  readonly maxTexture: number;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl || gl.isContextLost()) throw new Error("WebGL2 context lost — tutup lalu buka ulang aplikasi");
    this.gl = gl;
    this.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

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
    gl.bindAttribLocation(program, 0, "corner");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "program");
    this.program = program;
    const at = (name: string) => gl.getUniformLocation(program, name);
    this.uniforms = {
      quad: at("uQuad"),
      uv: at("uUv"),
      view: at("uView"),
      clip: at("uClip"),
      radius: at("uRadius"),
      tex: at("uTex"),
    };

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program);
    gl.uniform1i(this.uniforms.tex, 0);
  }

  /** The view's size in CSS pixels and the backing store's density. */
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
    // The canvas is shared with the scene layer, which draws through a vertex array of its own.
    gl.bindVertexArray(null);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.program);
    gl.uniform2f(this.uniforms.view, this.view.width, this.view.height);
    gl.activeTexture(gl.TEXTURE0);
  }

  /**
   * Paints `texture` as if it covered `at` in full, but only inside `clip` (a rounded rectangle) and the view.
   * `radius` is the clip's corner radius in screen pixels.
   */
  draw(texture: PageTexture, at: Rect, clip: Rect, radius: number) {
    const visible = intersect(intersect(at, clip) ?? { x: 0, y: 0, w: 0, h: 0 }, {
      x: 0,
      y: 0,
      w: this.view.width,
      h: this.view.height,
    });
    if (!visible) return;
    const { gl, uniforms } = this;
    gl.bindTexture(gl.TEXTURE_2D, texture.texture);
    gl.uniform4f(uniforms.quad, visible.x, visible.y, visible.w, visible.h);
    gl.uniform4f(
      uniforms.uv,
      (visible.x - at.x) / at.w,
      (visible.y - at.y) / at.h,
      (visible.x + visible.w - at.x) / at.w,
      (visible.y + visible.h - at.y) / at.h,
    );
    gl.uniform4f(uniforms.clip, clip.x, clip.y, clip.w, clip.h);
    gl.uniform1f(uniforms.radius, Math.min(radius, clip.w / 2, clip.h / 2));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * Makes a texture of `bitmap` in strips, one a frame, so a page-sized picture never holds the main thread for a whole
   * upload. Resolves with null if `abandon()` turns true part way (the half-made texture is freed).
   */
  async upload(bitmap: ImageBitmap, mips: boolean, abandon: () => boolean, pause?: () => boolean): Promise<PageTexture | null> {
    const { gl } = this;
    const { width, height } = bitmap;
    const levels = mips ? Math.floor(Math.log2(Math.max(width, height))) + 1 : 1;
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const rows = Math.max(32, Math.floor(STRIP_PIXELS / width));
    for (let y = 0; y < height; y += rows) {
      // While the canvas is being moved, the next strip waits (a strip is a few milliseconds that would land in a frame).
      for (let waited = 0; pause?.() && waited < 120; waited++) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const h = Math.min(rows, height - y);
      const strip = h === height ? bitmap : await createImageBitmap(bitmap, 0, y, width, h);
      if (abandon()) {
        if (strip !== bitmap) strip.close();
        gl.deleteTexture(texture);
        return null;
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, gl.RGBA, gl.UNSIGNED_BYTE, strip);
      if (strip !== bitmap) strip.close();
      if (y + rows < height) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    if (mips) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    const base = width * height * 4;
    return { texture, width, height, bytes: mips ? Math.round((base * 4) / 3) : base };
  }

  release(texture: PageTexture) {
    this.gl.deleteTexture(texture.texture);
  }
}
