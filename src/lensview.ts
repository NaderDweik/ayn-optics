// "The lens on the world": live camera seen through each lens tint, with a draggable split line.
import { getLang, onLang, tx } from './i18n';
import { tints } from './data';

interface Opts {
  getTint(): string;
  setTint(id: string): void;
  fallbackImage?: string;
}

/** Optical model per tint. T = linear RGB transmission. */
interface Optic {
  T: [number, number, number];
  glare: number; // polarised glare cut 0..1
  contrast: number; // S-curve amount 0..1
  vig: number;
  rim: number;
  rimCol: [number, number, number];
}
const OPTICS: Record<string, Optic> = {
  ember: { T: [0.17, 0.12, 0.07], glare: 0.85, contrast: 0.35, vig: 0.22, rim: 0.05, rimCol: [1.0, 0.22, 0.06] },
  ice: { T: [0.11, 0.13, 0.16], glare: 0.9, contrast: 0.3, vig: 0.22, rim: 0.05, rimCol: [0.1, 0.4, 1.0] },
  smoke: { T: [0.14, 0.16, 0.14], glare: 0.5, contrast: 0.25, vig: 0.18, rim: 0.02, rimCol: [0.3, 0.35, 0.3] },
  amber: { T: [0.58, 0.44, 0.17], glare: 0.55, contrast: 0.6, vig: 0.2, rim: 0.04, rimCol: [1.0, 0.55, 0.08] },
  clear: { T: [0.93, 0.92, 0.86], glare: 0.3, contrast: 0.08, vig: 0.06, rim: 0.015, rimCol: [0.6, 0.78, 1.0] },
};
const DEFAULT_OPTIC = OPTICS.smoke;

// packed params: T(3) gain glare contrast vig rim rimCol(3)
const toParams = (id: string): number[] => {
  const o = OPTICS[id] ?? DEFAULT_OPTIC;
  const avg = (o.T[0] + o.T[1] + o.T[2]) / 3;
  return [...o.T, (1 / avg) * 0.75, o.glare, o.contrast, o.vig, o.rim, ...o.rimCol];
};

const VS = `#version 300 es
in vec2 p; out vec2 vUv;
void main(){ vUv = p*0.5+0.5; gl_Position = vec4(p,0.,1.); }`;

const FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uRes, uVid;
uniform float uSplit, uFlip;
uniform vec3 uT, uRimCol;
uniform float uGain, uGlare, uContrast, uVig, uRim;
in vec2 vUv; out vec4 o;
vec3 toLin(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(vec3(0.04045), c)); }
vec3 toSrgb(vec3 c){ c = clamp(c, 0., 1.); return mix(c*12.92, 1.055*pow(c, vec3(1./2.4))-0.055, step(vec3(0.0031308), c)); }
void main(){
  float s = max(uRes.x/uVid.x, uRes.y/uVid.y);
  vec2 uv = (vUv-0.5)*uRes/(uVid*s)+0.5;
  if (uFlip > 0.5) uv.x = 1.-uv.x;
  vec3 srgb = texture(uTex, uv).rgb;
  if (vUv.x < uSplit) { o = vec4(srgb, 1.); return; }
  vec3 c = toLin(srgb);
  // polarisation: soft-knee compression of bright, low-saturation (specular) light
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float sat = (mx-mn)/max(mx, 1e-4);
  float mask = smoothstep(0.35, 0.8, l) * (1. - smoothstep(0.08, 0.4, sat));
  float knee = 0.35;
  float lc = l > knee ? knee + (l-knee)/(1. + (l-knee)*4.) : l;
  c *= mix(1., lc/max(l, 1e-4), mask*uGlare);
  // spectral transmission, then exposure compensation (eye adapts)
  c *= uT * uGain;
  // vignette + fresnel-ish rim reflection of the lens colour
  vec2 q = (vUv-0.5)*vec2(uRes.x/uRes.y, 1.);
  float r = length(q) / (0.5*length(vec2(uRes.x/uRes.y, 1.)));
  c *= 1. - uVig*smoothstep(0.35, 1.0, r);
  float f = pow(smoothstep(0.55, 1.0, r), 2.5);
  c += uRimCol * f * uRim * (0.4 + 0.6*l);
  // contrast S-curve in display space
  vec3 d = toSrgb(c);
  d = mix(d, d*d*(3.-2.*d), uContrast);
  o = vec4(d, 1.);
}`;

const CSS = `
.lv{position:fixed;inset:0;z-index:60;background:var(--bg,#0c0b09);color:var(--ink,#efe6d2);font:400 14px/1.4 inherit;font-family:inherit;opacity:0;transition:opacity .3s;overflow:hidden}
.lv.on{opacity:1}
.lv-stage{position:absolute;inset:0;touch-action:none;cursor:ew-resize;user-select:none;-webkit-user-select:none}
.lv canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.lv-line{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:rgba(239,230,210,.9);pointer-events:none}
.lv-handle{position:absolute;top:50%;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:2px solid var(--ink,#efe6d2);background:rgba(12,11,9,.55);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);pointer-events:none;display:flex;align-items:center;justify-content:center}
.lv-handle::before,.lv-handle::after{content:"";width:6px;height:6px;border-top:2px solid var(--ink,#efe6d2);border-left:2px solid var(--ink,#efe6d2);transform:rotate(-45deg);margin:0 3px}
.lv-handle::after{transform:rotate(135deg)}
.lv-tag{position:absolute;top:22px;padding:7px 12px;border-radius:99px;background:rgba(12,11,9,.55);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--ink,#efe6d2);pointer-events:none;max-width:42vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lv-tag.a{left:20px}.lv-tag.b{right:80px}
.lv-close{position:absolute;top:14px;right:14px;width:44px;height:44px;border-radius:50%;border:1px solid rgba(239,230,210,.35);background:rgba(12,11,9,.55);color:var(--ink,#efe6d2);font:300 26px/1 inherit;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.lv-close:hover,.lv-close:focus-visible{border-color:var(--red,#f2c230);outline:none}
.lv-bar{position:absolute;left:0;right:0;bottom:0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));display:flex;justify-content:center;gap:16px;background:linear-gradient(to top,rgba(12,11,9,.82),rgba(12,11,9,0))}
.lv-sw{width:44px;height:44px;border-radius:50%;border:0;padding:0;background:transparent;cursor:pointer;position:relative}
.lv-sw i{position:absolute;inset:8px;border-radius:50%;background:var(--c);box-shadow:inset 0 0 0 1px rgba(255,255,255,.18)}
.lv-sw::after{content:"";position:absolute;inset:2px;border-radius:50%;border:2px solid transparent;transition:border-color .2s}
.lv-sw[aria-pressed=true]::after{border-color:var(--ink,#efe6d2)}
.lv-sw:focus-visible::after{border-color:var(--red,#f2c230)}
.lv-msg{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:18px;text-align:center;padding:32px;color:var(--mute,#9a948d);font-size:16px}
.lv-msg.on{display:flex}
.lv-msg button{min-height:44px;padding:0 26px;border-radius:99px;border:1px solid var(--ink,#efe6d2);background:transparent;color:var(--ink,#efe6d2);font:inherit;font-size:13px;letter-spacing:.12em;text-transform:uppercase;cursor:pointer}
.lv-msg button:hover,.lv-msg button:focus-visible{border-color:var(--red,#f2c230);color:var(--red,#f2c230);outline:none}
@media (prefers-reduced-motion:reduce){.lv{transition:none}.lv-sw::after{transition:none}}
`;

const STR = {
  naked: { en: 'Naked eye', ar: 'بالعين المجرّدة' },
  through: { en: 'Through {lens}', ar: 'عبر {lens}' },
  off: { en: 'Camera off — allow it to see your street through the lens.', ar: 'الكاميرا مغلقة — اسمح بها لترى شارعك عبر العدسة.' },
  retry: { en: 'Try again', ar: 'إعادة المحاولة' },
  close: { en: 'Close', ar: 'إغلاق' },
};

let styled = false;
const injectStyle = () => {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.appendChild(s);
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  parent?.appendChild(e);
  return e;
};

export function initLensView(opts: Opts): { open(): void; close(): void } {
  injectStyle();
  let teardown: (() => void) | null = null;
  let refresh: (() => void) | null = null;
  onLang(() => refresh?.());

  function open(): void {
    if (teardown) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const prevFocus = document.activeElement as HTMLElement | null;

    // ---- DOM
    const root = el('div', 'lv');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    const stage = el('div', 'lv-stage', root);
    const canvas = el('canvas', '', stage);
    const line = el('div', 'lv-line', stage);
    const handle = el('div', 'lv-handle', stage);
    const tagA = el('div', 'lv-tag a', stage);
    const tagB = el('div', 'lv-tag b', stage);
    const msg = el('div', 'lv-msg', root);
    const msgText = el('p', '', msg);
    const retry = el('button', '', msg);
    retry.type = 'button';
    const closeBtn = el('button', 'lv-close', root);
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    const bar = el('div', 'lv-bar', root);
    const swatches = new Map<string, HTMLButtonElement>();
    for (const t of tints) {
      const b = el('button', 'lv-sw', bar);
      b.type = 'button';
      b.style.setProperty('--c', t.css);
      el('i', '', b);
      b.addEventListener('click', () => select(t.id));
      swatches.set(t.id, b);
    }
    document.body.appendChild(root);
    requestAnimationFrame(() => root.classList.add('on'));

    // ---- state
    let split = 0.5;
    let cur = toParams(opts.getTint());
    let from = cur;
    let to = cur;
    let fadeStart = 0;
    let raf = 0;
    let dead = false;
    let stream: MediaStream | null = null;
    let flip = 0;
    let imgReady = false;
    let source: HTMLVideoElement | HTMLImageElement | null = null;
    let session = 0;

    const lensName = () => {
      const t = tints.find((x) => x.id === opts.getTint());
      return t ? tx(t.name) : '';
    };
    refresh = () => {
      const lang = getLang();
      root.dir = lang === 'ar' ? 'rtl' : 'ltr';
      tagA.textContent = STR.naked[lang];
      tagB.textContent = STR.through[lang].replace('{lens}', lensName());
      msgText.textContent = STR.off[lang];
      retry.textContent = STR.retry[lang];
      closeBtn.setAttribute('aria-label', STR.close[lang]);
      root.setAttribute('aria-label', tagB.textContent);
      const sel = opts.getTint();
      for (const t of tints) {
        const b = swatches.get(t.id)!;
        b.setAttribute('aria-label', tx(t.name));
        b.title = tx(t.name);
        b.setAttribute('aria-pressed', String(t.id === sel));
      }
      // labels stay on their physical side (left = naked, right = lens) regardless of dir
      tagA.style.left = '20px'; tagA.style.right = 'auto';
      tagB.style.right = '80px'; tagB.style.left = 'auto';
    };
    refresh();

    function select(id: string): void {
      if (id === opts.getTint()) return;
      opts.setTint(id);
      from = cur.slice();
      to = toParams(id);
      fadeStart = reduce ? 0 : performance.now();
      if (reduce) cur = to.slice();
      refresh?.();
    }

    // ---- split drag
    const setSplit = (clientX: number) => {
      const r = stage.getBoundingClientRect();
      split = Math.min(0.98, Math.max(0.02, (clientX - r.left) / r.width));
      line.style.left = handle.style.left = split * 100 + '%';
    };
    setSplit(innerWidth / 2);
    // tags track the split so neither collides with the line
    let dragging = false;
    stage.addEventListener('pointerdown', (e) => {
      dragging = true;
      stage.setPointerCapture(e.pointerId);
      setSplit(e.clientX);
    });
    stage.addEventListener('pointermove', (e) => { if (dragging) setSplit(e.clientX); });
    const endDrag = () => { dragging = false; };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);

    // ---- GL
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
    let prog: WebGLProgram | null = null;
    let vs: WebGLShader | null = null;
    let fs: WebGLShader | null = null;
    let buf: WebGLBuffer | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let tex: WebGLTexture | null = null;
    const U: Record<string, WebGLUniformLocation | null> = {};
    if (gl) {
      const mk = (type: number, src: string) => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return s;
      };
      vs = mk(gl.VERTEX_SHADER, VS);
      fs = mk(gl.FRAGMENT_SHADER, FS);
      prog = gl.createProgram()!;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) console.warn('lensview shader:', gl.getShaderInfoLog(fs), gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      for (const n of ['uTex', 'uRes', 'uVid', 'uSplit', 'uFlip', 'uT', 'uRimCol', 'uGain', 'uGlare', 'uContrast', 'uVig', 'uRim']) U[n] = gl.getUniformLocation(prog, n);
      vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.uniform1i(U.uTex, 0);
    }

    const upload = (src: TexImageSource) => {
      if (!gl) return;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    };

    // ---- camera / fallback
    const stopStream = () => {
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      if (source instanceof HTMLVideoElement) { source.pause(); source.srcObject = null; }
    };

    async function start(): Promise<void> {
      const my = ++session;
      msg.classList.remove('on');
      stopStream();
      source = null;
      imgReady = false;
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera api');
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
        if (dead || my !== session) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        flip = s.getVideoTracks()[0]?.getSettings().facingMode === 'user' ? 1 : 0;
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        v.srcObject = s;
        await v.play();
        if (dead || my !== session) { stopStream(); return; }
        source = v;
      } catch {
        if (dead || my !== session) return;
        stopStream();
        if (opts.fallbackImage) {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            if (dead || my !== session) return;
            flip = 0;
            upload(img);
            imgReady = true;
            source = img;
          };
          img.onerror = () => { if (!dead && my === session) msg.classList.add('on'); };
          img.src = opts.fallbackImage;
        } else {
          msg.classList.add('on');
        }
      }
    }
    retry.addEventListener('click', () => { void start(); });
    void start();

    // ---- loop
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!gl || !source) return;
      const dpr = Math.min(devicePixelRatio || 1, 1.5);
      const w = Math.min(1280, Math.round(canvas.clientWidth * dpr));
      const h = Math.round(canvas.clientHeight * dpr * (w / Math.max(1, canvas.clientWidth * dpr)));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      let vw: number, vh: number;
      if (source instanceof HTMLVideoElement) {
        if (source.readyState < 2 || !source.videoWidth) return;
        vw = source.videoWidth; vh = source.videoHeight;
        upload(source);
      } else {
        if (!imgReady) return;
        vw = source.naturalWidth; vh = source.naturalHeight;
      }
      if (!reduce && fadeStart) {
        const k = Math.min(1, (now - fadeStart) / 300);
        const e = k * k * (3 - 2 * k);
        cur = from.map((a, i) => a + (to[i] - a) * e);
        if (k >= 1) fadeStart = 0;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform2f(U.uRes, canvas.width, canvas.height);
      gl.uniform2f(U.uVid, vw, vh);
      gl.uniform1f(U.uSplit, split);
      gl.uniform1f(U.uFlip, flip);
      gl.uniform3f(U.uT, cur[0], cur[1], cur[2]);
      gl.uniform1f(U.uGain, cur[3]);
      gl.uniform1f(U.uGlare, cur[4]);
      gl.uniform1f(U.uContrast, cur[5]);
      gl.uniform1f(U.uVig, cur[6]);
      gl.uniform1f(U.uRim, cur[7]);
      gl.uniform3f(U.uRimCol, cur[8], cur[9], cur[10]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    raf = requestAnimationFrame(frame);

    // ---- close
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      // keyboard users move the split with the arrow keys
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const r = stage.getBoundingClientRect();
        setSplit(r.left + (split + (e.key === 'ArrowRight' ? 0.05 : -0.05)) * r.width);
      }
      // keep focus inside the dialog
      if (e.key === 'Tab') {
        const f = [...root.querySelectorAll<HTMLElement>('button')].filter((b) => b.offsetParent);
        if (!f.length) return;
        const i = f.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    closeBtn.addEventListener('click', () => close());
    closeBtn.focus({ preventScroll: true });

    teardown = () => {
      dead = true;
      session++;
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      stopStream();
      source = null;
      if (gl) {
        gl.deleteTexture(tex);
        gl.deleteBuffer(buf);
        gl.deleteVertexArray(vao);
        if (prog) { if (vs) gl.detachShader(prog, vs); if (fs) gl.detachShader(prog, fs); gl.deleteProgram(prog); }
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
      canvas.width = canvas.height = 1;
      root.remove();
      refresh = null;
      prevFocus?.focus?.({ preventScroll: true });
    };
  }

  function close(): void {
    const t = teardown;
    teardown = null;
    t?.();
  }

  return { open, close };
}
