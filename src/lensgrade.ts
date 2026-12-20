export type TintId = 'ember' | 'ice' | 'smoke' | 'amber' | 'clear';

interface Grade {
  contrast: number;
  saturate: number;
  brightness: number;
  sepia: number;
  hue: number; // deg
  rgb: string; // faint lens colour
}

const GRADES: Record<TintId, Grade> = {
  ember: { contrast: 1.18, saturate: 1.35, brightness: 0.82, sepia: 0.15, hue: -12, rgb: '255,90,40' },
  ice: { contrast: 1.15, saturate: 1.2, brightness: 0.85, sepia: 0, hue: 8, rgb: '90,160,255' },
  smoke: { contrast: 1.12, saturate: 1.05, brightness: 0.78, sepia: 0, hue: 0, rgb: '40,40,48' },
  amber: { contrast: 1.3, saturate: 1.25, brightness: 0.95, sepia: 0.35, hue: 0, rgb: '255,170,40' },
  clear: { contrast: 1.04, saturate: 1, brightness: 1.02, sepia: 0, hue: 0, rgb: '255,255,255' },
};

/** The grade as numbers, at strength k (same maths as filterFor), for renderers that apply it themselves. */
export type GradeParams = { contrast: number; saturate: number; brightness: number; sepia: number; hue: number };
function paramsFor(id: TintId, k: number): GradeParams {
  const g = GRADES[id];
  const m = (v: number) => 1 + (v - 1) * k;
  return { contrast: m(g.contrast), saturate: m(g.saturate), brightness: m(g.brightness), sepia: g.sepia * k, hue: g.hue * k };
}
const IDENTITY: GradeParams = { contrast: 1, saturate: 1, brightness: 1, sepia: 0, hue: 0 };

/** Build a filter string; k=1 full lens strength, k=0 identity. */
function filterFor(id: TintId, k: number): string {
  const g = GRADES[id];
  const m = (v: number) => (1 + (v - 1) * k).toFixed(3);
  const parts = [
    `contrast(${m(g.contrast)})`,
    `saturate(${m(g.saturate)})`,
    `brightness(${m(g.brightness)})`,
  ];
  if (g.sepia) parts.push(`sepia(${(g.sepia * k).toFixed(3)})`);
  if (g.hue) parts.push(`hue-rotate(${(g.hue * k).toFixed(2)}deg)`);
  return parts.join(' ');
}

const CSS = `
.mesa-lens{position:fixed;left:0;top:0;width:120px;height:120px;margin:0;z-index:9999;
  pointer-events:none;opacity:0;transition:opacity .25s ease;will-change:transform,opacity}
.mesa-lens.on{opacity:1}
.mesa-lens-in{position:absolute;inset:0;border-radius:50%;pointer-events:none;overflow:hidden;
  transform:scale(1);transition:transform .22s cubic-bezier(.2,.8,.2,1);
  -webkit-backdrop-filter:var(--lens-f);backdrop-filter:var(--lens-f);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.34),inset 0 0 14px rgba(255,255,255,.10),inset 0 -6px 14px -8px rgba(var(--lens-rgb),.55),
    0 0 0 1px rgba(0,0,0,.28)}
.mesa-lens-in::before{content:"";position:absolute;inset:0;border-radius:50%;pointer-events:none;
  background:rgba(var(--lens-rgb),.06);transition:background .4s ease}
.mesa-lens-in::after{content:"";position:absolute;inset:0;border-radius:50%;pointer-events:none;
  background:radial-gradient(ellipse 34% 20% at 30% 20%,rgba(255,255,255,.30),rgba(255,255,255,.05) 60%,transparent 76%),radial-gradient(ellipse 22% 10% at 72% 84%,rgba(255,255,255,.10),transparent 80%)}
.mesa-lens.link .mesa-lens-in{transform:scale(1.08)}
.mesa-lens.down .mesa-lens-in{transform:scale(.85)}
.mesa-grade,.mesa-wipe{position:fixed;inset:0;z-index:40;pointer-events:none}
.mesa-grade{display:none!important}
#gl{filter:var(--grade-f,none);transition:filter .6s ease}
.mesa-wipe{opacity:0;-webkit-backdrop-filter:var(--wipe-f);backdrop-filter:var(--wipe-f);
  -webkit-mask-image:linear-gradient(115deg,#000 0,#000 40%,transparent 60%,transparent 100%);
  mask-image:linear-gradient(115deg,#000 0,#000 40%,transparent 60%,transparent 100%);
  -webkit-mask-size:250% 100%;mask-size:250% 100%;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;
  -webkit-mask-position:100% 0;mask-position:100% 0}
@media (prefers-reduced-motion:reduce){.mesa-lens,.mesa-lens-in,.mesa-lens-in::before{transition:none}}
`;

const INTERACTIVE = 'a,button,[role=button],input,label';
const TEXT_INPUT = 'input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),textarea,select,[contenteditable=""],[contenteditable="true"]';

export function initLensGrade(onGrade?: (g: GradeParams) => void): {
  setTint(id: TintId, silent?: boolean): void;
  setGrade(on: boolean): void;
} {
  const root = document.documentElement;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const reducedMq = matchMedia('(prefers-reduced-motion: reduce)');
  let tint: TintId = 'clear';
  // the permanent grade is a filter on the 3D canvas (cheap); only the short wipe uses backdrop-filter
  let gradeOn = true;

  // ---------- Part B: site grade ----------
  const grade = document.createElement('div');
  grade.className = 'mesa-grade';
  grade.setAttribute('aria-hidden', 'true');
  const wipe = document.createElement('div');
  wipe.className = 'mesa-wipe';
  wipe.setAttribute('aria-hidden', 'true');
  document.body.append(grade, wipe);

  const GRADE_K = 0.25;
  let wipeAnim: Animation | null = null;
  let settleTimer = 0;

  function applyGradeFilter(): void {
    const off = !gradeOn || tint === 'clear';
    // with a WebGL handler the grade is the stage's last shader pass (a CSS filter on a full-screen canvas costs an
    // extra compositor pass every frame); the CSS filter stays as the fallback
    if (onGrade) onGrade(off ? IDENTITY : paramsFor(tint, GRADE_K));
    else root.style.setProperty('--grade-f', off ? 'none' : filterFor(tint, GRADE_K));
    grade.style.opacity = gradeOn && tint !== 'clear' ? '1' : '0';
    grade.style.display = gradeOn ? '' : 'none';
  }

  function playWipe(): void {
    if (!gradeOn || tint === 'clear') {
      applyGradeFilter();
      return;
    }
    clearTimeout(settleTimer);
    wipeAnim?.cancel();
    root.style.setProperty('--wipe-f', filterFor(tint, 0.6));
    if (reducedMq.matches) {
      applyGradeFilter();
      return;
    }
    wipe.style.opacity = '1';
    const from = { webkitMaskPosition: '100% 0', maskPosition: '100% 0' };
    const to = { webkitMaskPosition: '0% 0', maskPosition: '0% 0' };
    wipeAnim = wipe.animate([from, to], {
      duration: 900,
      easing: 'cubic-bezier(.7,0,.2,1)',
      fill: 'forwards',
    });
    // after the sweep, hold ~300ms, then hand over to the permanent grade
    settleTimer = window.setTimeout(() => {
      applyGradeFilter();
      const fade = wipe.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 600,
        easing: 'ease-out',
        fill: 'forwards',
      });
      fade.onfinish = () => {
        wipeAnim?.cancel();
        fade.cancel();
        wipe.style.opacity = '0';
      };
    }, 1200);
  }

  // ---------- Part A: lens cursor ----------
  const fine = matchMedia('(hover:hover) and (pointer:fine)').matches;
  let lens: HTMLDivElement | null = null;
  const applyLensTint = (): void => {
    root.style.setProperty('--lens-f', filterFor(tint, 1));
    root.style.setProperty('--lens-rgb', GRADES[tint].rgb);
  };

  if (fine) {
    lens = document.createElement('div');
    lens.className = 'mesa-lens';
    lens.setAttribute('aria-hidden', 'true');
    const inner = document.createElement('div');
    inner.className = 'mesa-lens-in';
    lens.appendChild(inner);
    document.body.appendChild(lens);

    let tx = -200, ty = -200, x = tx, y = ty;
    let seen = false;
    let inWindow = false;
    let overText = false;
    let overLink = false;
    let down = false;
    let last = performance.now();
    const el = lens;
    let ticking = true;
    const wake = (): void => {
      if (ticking) return;
      ticking = true;
      last = performance.now();
      requestAnimationFrame(tick);
    };

    const onMove = (e: PointerEvent): void => {
      if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      tx = e.clientX;
      ty = e.clientY;
      if (!seen) {
        x = tx;
        y = ty;
        seen = true;
      }
      inWindow = true;
      const t = e.target instanceof Element ? e.target : null;
      overText = !!t?.closest(TEXT_INPUT);
      overLink = !!t?.closest(INTERACTIVE);
      el.classList.toggle('link', overLink && !reducedMq.matches);
      wake();
    };
    addEventListener('pointermove', onMove, { passive: true });
    addEventListener('pointerdown', () => {
      down = true;
      if (!reducedMq.matches) el.classList.add('down');
    }, { passive: true });
    const up = (): void => {
      down = false;
      el.classList.remove('down');
    };
    addEventListener('pointerup', up, { passive: true });
    addEventListener('pointercancel', up, { passive: true });
    root.addEventListener('pointerleave', () => { inWindow = false; wake(); });
    document.addEventListener('mouseleave', () => { inWindow = false; wake(); });
    addEventListener('blur', () => { inWindow = false; wake(); });

    const tick = (now: number): void => {
      const dt = Math.min(64, now - last);
      last = now;
      if (reducedMq.matches) {
        x = tx;
        y = ty;
      } else {
        const a = 1 - Math.pow(1 - 0.25, dt * 60 / 1000);
        x += (tx - x) * a;
        y += (ty - y) * a;
      }
      el.style.transform = `translate3d(${(x - 60).toFixed(2)}px,${(y - 60).toFixed(2)}px,0)`;
      const loading = !!document.body.classList.contains('loading');
      el.classList.toggle('on', seen && inWindow && !overText && !loading);
      void down;
      // sleep once the lens has caught up; pointer events wake it again
      if (Math.abs(tx - x) + Math.abs(ty - y) > 0.1) requestAnimationFrame(tick);
      else ticking = false;
    };
    requestAnimationFrame(tick);
    new MutationObserver(wake).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  applyLensTint();
  applyGradeFilter();

  return {
    setTint(id: TintId, silent = false): void {
      if (!(id in GRADES) || id === tint) return;
      tint = id;
      applyLensTint();
      if (gradeOn && id !== 'clear' && !silent) playWipe();
      else {
        clearTimeout(settleTimer);
        wipeAnim?.cancel();
        wipe.style.opacity = '0';
        applyGradeFilter();
      }
    },
    setGrade(on: boolean): void {
      gradeOn = on;
      if (!on) {
        clearTimeout(settleTimer);
        wipeAnim?.cancel();
        wipe.style.opacity = '0';
      }
      applyGradeFilter();
    },
  };
}
