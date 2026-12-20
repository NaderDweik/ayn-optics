import './style.css';

declare const __BUILD__: string;
import Lenis from 'lenis';
import { Stage, HERO3D_FRAMES as WALTER_FRAMES } from './three/stage';
import { byId, finishes, models, tints, type Config, type Tint } from './data';
import { PRODUCTS, productById, usd } from './products';
import { applyLang, getLang, onLang, t, tx } from './i18n';
import { Bag } from './bag';
// import { TryOn } from './tryon';
import { Sound } from './audio';
import { initMirror } from './mirror';
import { initDesert } from './desert';
import { initLensView } from './lensview';
// import { initLensDive } from './lensdive';
import { initLensGrade, type TintId } from './lensgrade';
import { initCamp } from './three/camp';
// --- new sections (written by other modules; if one is missing, comment its import + call and the build still runs) ---
import { initSpecimens } from './specimens';
import { initLabTest } from './three/labtest';
// --- end new sections ---

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const $$ = <T extends HTMLElement = HTMLElement>(s: string) => [...document.querySelectorAll(s)] as T[];
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => {
  const x = clamp((v - a) / (b - a));
  return x * x * (3 - 2 * x);
};

document.body.classList.add('loading');
const bar = $('.loader-bar i');
const loaderEl = $('#loader');
const loaderN = $('#loaderN');
/** one value drives the flask: its liquid line, the bar and the number */
const setProgress = (pct: number) => {
  const v = Math.round(clamp(pct, 0, 100));
  loaderEl.style.setProperty('--p', String(v / 100));
  bar.style.width = `${v}%`;
  loaderN.textContent = String(v);
};
setProgress(15);

// ---------- state ----------
const def = models[0];
const readJSON = <T>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) || 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
};
const saved = readJSON<Partial<Config> | null>('mesa-cfg', null);
const cfg: Config = { model: def.id, finish: def.finish, tint: def.tint, engraving: '' };
if (saved && models.some((m) => m.id === saved.model)) {
  cfg.model = saved.model!;
  if (finishes.some((f) => f.id === saved.finish)) cfg.finish = saved.finish!;
  if (tints.some((x) => x.id === saved.tint)) cfg.tint = saved.tint!;
  cfg.engraving = typeof saved.engraving === 'string' ? saved.engraving.slice(0, 12) : '';
}
{
  // #c=model.finish.tint.ENGRAVING opens a shared design
  const h = new URLSearchParams(location.hash.slice(1)).get('c');
  const [m, f, ti, ...e] = (h ?? '').split('.');
  if (models.some((x) => x.id === m) && finishes.some((x) => x.id === f) && tints.some((x) => x.id === ti)) Object.assign(cfg, { model: m, finish: f, tint: ti, engraving: (() => {
    try {
      return decodeURIComponent(e.join('.')).slice(0, 12);
    } catch {
      return '';
    }
  })() });
}

const stage = new Stage($<HTMLCanvasElement>('#gl'), cfg);
const W = stage.want;
let toastT = 0;
const toast = (s: string) => {
  const el = $('#toast');
  el.textContent = s;
  el.classList.add('on');
  clearTimeout(toastT);
  toastT = window.setTimeout(() => el.classList.remove('on'), 3200);
};
const sound = new Sound();
const bag = new Bag((c) => stage.snapshot(c, 320, 220), toast);

const lensGrade = initLensGrade((g) => stage.setGrade(g));
lensGrade.setTint(cfg.tint as TintId, true);
function setConfig(p: Partial<Config>): void {
  if (p.tint) sound.tick(true);
  Object.assign(cfg, p);
  lensGrade.setTint(cfg.tint as TintId);
  stage.apply(cfg);
  localStorage.setItem('mesa-cfg', JSON.stringify(cfg));
  renderConfig();
}

// ---------- swatch helpers ----------
// const finishCss = (f: Finish) =>
//   f.tortoise
//     ? 'radial-gradient(circle at 30% 30%, #c77a2c, #4a210a 60%, #1f0c03)'
//     : f.crystal
//       ? 'linear-gradient(135deg, rgba(255,255,255,.75), rgba(190,220,240,.25))'
//       : f.metal > 0.5
//         ? `linear-gradient(135deg, #fff -20%, ${f.color} 45%, #000 140%)`
//         : f.color;
const tintCss = (x: Tint) => `radial-gradient(circle at 35% 30%, #fff -30%, ${x.css} 40%, ${x.color} 100%)`;

// // ---------- hero ----------
// const shots = new Map<string, { a: string; b: string; spin?: string[] }>();
// const SPIN = 14;
// const rail = $('#rail');
// // the hero offers four frames, one of each kind (metal aviator, shield, bold acetate, slim round); the rest are a click away
// const HERO_PICKS = ['sahra', 'rum', 'jerash', 'dana'];
// rail.innerHTML = WALTER_MODE
//   ? WALTER_FRAMES.map((f, i) => `<button data-w="${f.id}" role="option" aria-label="${f.name}"${i ? '' : ' class="on"'}><span>${f.name}</span></button>`).join('') +
//     `<a class="rail-all" href="#shop"><span data-i18n="hero.all">All sunglasses</span> <i aria-hidden="true">→</i></a>`
//   : HERO_PICKS.map((id) => byId(models, id))
//     .map((m) => `<button data-m="${m.id}" role="option" aria-label="${m.name.en}"><span>${m.name.en}</span></button>`)
//     .join('') + `<a class="rail-all" href="#shop"><span data-i18n="hero.all">All sunglasses</span> <i aria-hidden="true">→</i></a>`;
// rail.addEventListener('click', (e) => {
//   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
//   if (!b) return;
//   if (b.dataset.w) {
//     stage.walterWear(b.dataset.w);
//     rail.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
//     lookAtTile(b, b.matches(':hover') ? 6e4 : 2600);
//     return;
//   }
//   const m = byId(models, b.dataset.m!);
//   setConfig({ model: m.id, finish: m.finish, tint: m.tint }, true);
//   // he looks down at the frame you picked, turning his head towards it, then back at you
//   lookAtTile(b, b.matches(':hover') ? 6e4 : 2600);
// });
// // hovering a frame: his whole head turns to it and looks down; leaving the rail, he looks back at you
// function lookAtTile(b: HTMLElement, ms: number): void {
//   const r = b.getBoundingClientRect();
//   stage.tryLook(((r.left + r.width / 2) / innerWidth) * 2 - 1, ((r.top + r.height / 2) / innerHeight) * 2 - 1, ms);
// }
// rail.addEventListener('pointerover', (e) => {
//   const b = (e.target as HTMLElement).closest<HTMLElement>('button, .rail-all');
//   if (b && (e as PointerEvent).pointerType === 'mouse') lookAtTile(b, 6e4);
// });
// rail.addEventListener('pointerleave', () => stage.releaseTry());
// $('#heroFinish').innerHTML = finishes.map((f) => `<button class="sw" data-f="${f.id}" style="background:${finishCss(f)}" aria-label="${f.name.en}"></button>`).join('');
// $('#heroFinish').addEventListener('click', (e) => {
//   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
//   if (b) setConfig({ finish: b.dataset.f! });
// });

// ---------- hero (the frames Walter wears) ----------
const rail = $('#rail');
let wornId: string = WALTER_FRAMES[0].id;
rail.innerHTML =
  WALTER_FRAMES.map((f, i) => `<button data-w="${f.id}" role="option" aria-label="${f.name}"${i ? '' : ' class="on"'}><span>${f.name}</span></button>`).join('') +
  `<a class="rail-all" href="#specimens"><span data-i18n="hero.all">All sunglasses</span> <i aria-hidden="true">→</i></a>`;
function renderHero(): void {
  const p = productById(wornId);
  $('#heroName').textContent = p.name;
  $('#heroKind').textContent = tx(p.kind);
  $('#heroPrice').textContent = usd(p.price);
  $$('#rail button').forEach((b) => b.classList.toggle('on', b.dataset.w === wornId));
}
/** Walter puts a frame on (rail click, or "Try" on a specimen) */
function wearFrame(id: string): void {
  wornId = id;
  stage.walterWear(id);
  renderHero();
}
rail.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!b?.dataset.w) return;
  wearFrame(b.dataset.w);
  sound.tick(false);
  lookAtTile(b, b.matches(':hover') ? 6e4 : 2600);
});
// hovering a frame: his whole head turns to it and looks down; leaving the rail, he looks back at you
function lookAtTile(b: HTMLElement, ms: number): void {
  const r = b.getBoundingClientRect();
  stage.tryLook(((r.left + r.width / 2) / innerWidth) * 2 - 1, ((r.top + r.height / 2) / innerHeight) * 2 - 1, ms);
}
rail.addEventListener('pointerover', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button, .rail-all');
  if (b && (e as PointerEvent).pointerType === 'mouse') lookAtTile(b, 6e4);
});
rail.addEventListener('pointerleave', () => stage.releaseTry());

// ride tint chips (the lens tints in #ride beat 4)
$('#rideTints').innerHTML = tints.map((x) => `<button data-t="${x.id}"><i style="background:${tintCss(x)}"></i><span></span></button>`).join('');
$('#rideTints').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (b) setConfig({ tint: b.dataset.t! });
});

function renderConfig(): void {
  const ti = byId(tints, cfg.tint);
  $('#hudLens').textContent = tx(ti.name);
  $('#hudSw').style.background = tintCss(ti);
  $('#rideNote').textContent = tx(ti.note);
  $$('[data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === ti.id));
  $$('#rideTints button').forEach((b) => (b.querySelector('span')!.textContent = tx(byId(tints, b.dataset.t!).name)));
  $('#dive').style.setProperty('--tint', ti.css);
  renderHero();
}

// OLD (switched off, kept below): configurator, shop grid, lookbook, live try-on
// // ---------- configurator ----------
// $('#cfgModels').innerHTML = models.map((m) => `<button data-m="${m.id}"></button>`).join('');
// $('#cfgFinish').innerHTML = finishes.map((f) => `<button class="sw" data-f="${f.id}" style="background:${finishCss(f)}"></button>`).join('');
// $('#cfgTint').innerHTML = tints.map((x) => `<button class="sw" data-t="${x.id}" style="background:${tintCss(x)}"></button>`).join('');
// $('#rideTints').innerHTML = tints.map((x) => `<button data-t="${x.id}"><i style="background:${tintCss(x)}"></i><span></span></button>`).join('');
// $('#cfgModels').addEventListener('click', (e) => {
//   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
//   if (!b) return;
//   const m = byId(models, b.dataset.m!);
//   setConfig({ model: m.id }, true);
// });
// $('#cfgFinish').addEventListener('click', (e) => {
//   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
//   if (b) setConfig({ finish: b.dataset.f! });
// });
// const tintClick = (e: Event) => {
//   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
//   if (b) setConfig({ tint: b.dataset.t! });
// };
// $('#cfgTint').addEventListener('click', tintClick);
// $('#rideTints').addEventListener('click', tintClick);
// const engrave = $<HTMLInputElement>('#engrave');
// engrave.value = cfg.engraving;
// let engraveFocus = false;
// engrave.addEventListener('input', () => setConfig({ engraving: engrave.value.replace(/[^\p{L}\p{N} .·&+♥-]/gu, '') }));
// engrave.addEventListener('focus', () => (engraveFocus = true));
// engrave.addEventListener('blur', () => (engraveFocus = false));
// let folded = false;
// let xray = false;
// $('#foldBtn').addEventListener('click', () => {
//   folded = !folded;
//   $('#foldBtn').textContent = t(folded ? 'cfg.unfold' : 'cfg.fold');
// });
// $('#xBtn').addEventListener('click', () => (xray = !xray));
// const addBtn = $<HTMLButtonElement>('#addBag');
// const madeFor = document.createElement('p');
// madeFor.className = 'made-for';
// madeFor.setAttribute('aria-live', 'polite');
// addBtn.parentElement!.appendChild(madeFor);
// let milling = false;
// addBtn.addEventListener('click', async () => {
//   if (milling) return;
//   if (matchMedia('(prefers-reduced-motion: reduce)').matches || W.mode !== 'studio') return void bag.add({ ...cfg });
//   milling = true;
//   const snap = { ...cfg };
//   const g = byId(models, snap.model).weight;
//   await stage.mill(() => {
//     madeFor.textContent = getLang() === 'ar' ? `صُنعت لك · ${g.toLocaleString('ar-EG')} غ` : `Milled for you · ${g} g`;
//     madeFor.classList.add('on');
//     setTimeout(() => madeFor.classList.remove('on'), 1300);
//   });
//   bag.add(snap);
//   milling = false;
// });
// $('#shareBtn').addEventListener('click', async () => {
//   const url = `${location.origin}${location.pathname}#c=${[cfg.model, cfg.finish, cfg.tint, encodeURIComponent(cfg.engraving)].join('.')}`;
//   try {
//     if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'MESA', url });
//     else {
//       await navigator.clipboard.writeText(url);
//       toast(t('r.copied'));
//     }
//   } catch {
//     /* user closed the share sheet */
//   }
// });

// function renderConfig(): void {
//   const m = byId(models, cfg.model);
//   const f = byId(finishes, cfg.finish);
//   const ti = byId(tints, cfg.tint);
//   const price = money(priceOf(cfg));
//   $('#heroName').textContent = tx(m.name);
//   $('#heroKind').textContent = tx(m.kind);
//   $('#heroPrice').textContent = money(m.price);
//   $('#cfgName').textContent = tx(m.name);
//   $('#cfgKind').textContent = `${tx(m.kind)} · ${m.weight} g · ${Math.round(m.lens.w * 200)}□${Math.round(m.bridge * 100 + 9)}-${m.acetate ? 145 : 140}`;
//   $('#cfgPrice').textContent = price;
//   $('#addPrice').textContent = price;
//   $('#finishName').textContent = tx(f.name);
//   $('#tintName').textContent = tx(ti.name);
//   $('#hudLens').textContent = tx(ti.name);
//   $('#hudSw').style.background = tintCss(ti);
//   $('#rideNote').textContent = tx(ti.note);
//   $$('#cfgModels button').forEach((b) => {
//     b.textContent = tx(byId(models, b.dataset.m!).name);
//     b.classList.toggle('on', b.dataset.m === m.id);
//   });
//   $$('#rail button').forEach((b) => {
//     if (b.dataset.w) return; // the test hero's frames keep their own state
//     b.classList.toggle('on', b.dataset.m === m.id);
//     if (b.dataset.m === m.id) {
//       const r = b.getBoundingClientRect();
//       if (r.width) stage.setRail(((r.left + r.width / 2) / innerWidth) * 2 - 1, ((r.top + r.height / 2) / innerHeight) * 2 - 1);
//     }
//   });
//   $$('[data-f].sw').forEach((b) => b.classList.toggle('on', b.dataset.f === f.id));
//   $$('[data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === ti.id));
//   $$('#rideTints button').forEach((b) => (b.querySelector('span')!.textContent = tx(byId(tints, b.dataset.t!).name)));
//   $('#dive').style.setProperty('--tint', ti.css);
// }

// // drag to rotate
// {
//   const d = $('#drag');
//   let on = false;
//   let lx = 0;
//   let ly = 0;
//   d.addEventListener('pointerdown', (e) => {
//     on = true;
//     lx = e.clientX;
//     ly = e.clientY;
//     d.setPointerCapture(e.pointerId);
//   });
//   d.addEventListener('pointermove', (e) => {
//     if (!on) return;
//     W.dragY += (e.clientX - lx) * 0.009;
//     W.dragX = clamp(W.dragX + (e.clientY - ly) * 0.005, -0.7, 0.7);
//     lx = e.clientX;
//     ly = e.clientY;
//   });
//   const up = () => (on = false);
//   d.addEventListener('pointerup', up);
//   d.addEventListener('pointercancel', up);
// }

// // ---------- shop ----------
// const grid = $('#grid');
// const kindOf = (id: string) => {
//   const m = byId(models, id);
//   return m.browBar || m.wrap > 0.3 ? 'sport' : m.acetate ? 'acetate' : 'metal';
// };
// function renderGrid(): void {
//   grid.innerHTML = models
//     .map((m) => {
//       const s = shots.get(m.id);
//       const glow = byId(tints, m.tint).css;
//       return `<article class="card" data-m="${m.id}" data-k="${kindOf(m.id)}">
//         <button class="heart${wish.has(m.id) ? ' on' : ''}" data-act="w" aria-pressed="${wish.has(m.id)}" aria-label="Save ${m.name.en}"><svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 5.3 3.1 1.7-1.9 3.2-3.1 5.3-3.1 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/></svg></button>
//         <div class="card-img"><div class="glow" style="background:${glow}"></div>${s ? `<img class="a" src="${s.a}" alt="${m.name.en}" loading="lazy"><img class="b" src="${s.b || s.a}" alt="" loading="lazy">` : '<div class="skel"></div>'}</div>
//         <div class="card-info"><div><h3>${tx(m.name)}</h3><p>${tx(m.kind)}</p>
//         <div class="card-act"><button data-act="c">${t('r.custom')}</button><button class="q" data-act="q">${t('r.quick')}</button></div></div>
//         <b class="price">${money(m.price)}</b></div></article>`;
//     })
//     .join('');
//   filterGrid();
// }
// let filter = 'all';
// const wish = new Set<string>(readJSON<string[]>('mesa-wish', []).filter((id) => models.some((m) => m.id === id)));
// const saveWish = () => {
//   localStorage.setItem('mesa-wish', JSON.stringify([...wish]));
//   $('#wishN').textContent = String(wish.size);
// };
// function filterGrid(): void {
//   let n = 0;
//   $$('.card').forEach((c) => {
//     const hide = filter === 'saved' ? !wish.has(c.dataset.m!) : filter !== 'all' && c.dataset.k !== filter;
//     c.classList.toggle('hidden', hide);
//     if (!hide) n++;
//   });
//   $('#shopN').textContent = String(n);
// }
// $('#filters').addEventListener('click', (e) => {
//   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
//   if (!b) return;
//   filter = b.dataset.f!;
//   $$('#filters button').forEach((x) => x.classList.toggle('on', x === b));
//   filterGrid();
// });
// grid.addEventListener('click', (e) => {
//   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
//   const card = (e.target as HTMLElement).closest<HTMLElement>('.card');
//   if (!card) return;
//   const m = byId(models, card.dataset.m!);
//   if (b?.dataset.act === 'w') {
//     if (wish.has(m.id)) wish.delete(m.id);
//     else wish.add(m.id);
//     b.classList.toggle('on', wish.has(m.id));
//     b.setAttribute('aria-pressed', String(wish.has(m.id)));
//     b.classList.remove('pop');
//     void b.offsetWidth;
//     b.classList.add('pop');
//     saveWish();
//     if (filter === 'saved') filterGrid();
//     return;
//   }
//   if (b?.dataset.act === 'q') {
//     bag.add({ model: m.id, finish: m.finish, tint: m.tint, engraving: '' });
//     return;
//   }
//   setConfig({ model: m.id, finish: m.finish, tint: m.tint }, true);
//   lenis.scrollTo('#configure', { duration: 1.6 });
// });
// grid.addEventListener('pointermove', (e) => {
//   const c = (e.target as HTMLElement).closest<HTMLElement>('.card');
//   if (!c) return;
//   const r = c.getBoundingClientRect();
//   const x = (e.clientX - r.left) / r.width - 0.5;
//   const y = (e.clientY - r.top) / r.height - 0.5;
//   c.style.transform = `perspective(900px) rotateX(${-y * 6}deg) rotateY(${x * 8}deg) translateY(-4px)`;
//   const spin = shots.get(c.dataset.m!)?.spin;
//   if (spin && spin.length === SPIN) {
//     c.classList.add('spinning');
//     const img = c.querySelector<HTMLImageElement>('img.a');
//     const k = Math.min(SPIN - 1, Math.max(0, Math.round((x + 0.5) * (SPIN - 1))));
//     const src = spin[getLang() === 'ar' ? SPIN - 1 - k : k];
//     if (img && img.src !== src) img.src = src;
//   }
// });
// grid.addEventListener('pointerout', (e) => {
//   const c = (e.target as HTMLElement).closest<HTMLElement>('.card');
//   if (c && !c.contains(e.relatedTarget as Node)) {
//     c.style.transform = '';
//     c.classList.remove('spinning');
//     const img = c.querySelector<HTMLImageElement>('img.a');
//     const s = shots.get(c.dataset.m!);
//     if (img && s) img.src = s.a;
//   }
// });

// // ---------- lookbook ----------
// const LOOK: { id: string; line: { en: string; ar: string } }[] = [
//   { id: 'sahra', line: { en: 'Brass at golden hour.', ar: 'نحاس في ساعة الذهب.' } },
//   { id: 'petra', line: { en: 'White as a gypsum dune.', ar: 'بيضاء كأنها كثيب جبس.' } },
//   { id: 'rum', line: { en: 'A visor for the salt flat.', ar: 'درع لسبخة الملح.' } },
//   { id: 'qamar', line: { en: 'Round as a half-moon over the flats.', ar: 'مستديرة كنصف قمر فوق السهل.' } },
//   { id: 'jerash', line: { en: 'Clear as lab glass.', ar: 'صافية كزجاج المخبر.' } },
// ];
// const lookShots = new Map<string, string>();
// const lookTrack = $('#lookTrack');
// function renderLook(): void {
//   lookTrack.innerHTML = LOOK.map(({ id, line }, i) => {
//     const m = byId(models, id);
//     const ti = byId(tints, m.tint);
//     const img = lookShots.get(id);
//     return `<article class="lp" style="--c:${ti.css}">
//       <b class="lp-name" aria-hidden="true">${m.name.en}</b>
//       ${img ? `<img src="${img}" alt="${m.name.en}" loading="lazy">` : ''}
//       <div class="lp-copy"><span class="lp-n">0${i + 1} / 0${LOOK.length}</span><h3>${tx(m.name)}</h3><p>${tx(line)}</p>
//       <p class="muted">${tx(m.kind)} · ${tx(byId(finishes, m.finish).name)} · ${tx(ti.name)}</p>
//       <button type="button" class="btn red" data-m="${id}">${t('look.cta')} · ${money(m.price)}</button></div></article>`;
//   }).join('');
// }
// lookTrack.addEventListener('click', (e) => {
//   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-m]');
//   if (!b) return;
//   const m = byId(models, b.dataset.m!);
//   setConfig({ model: m.id, finish: m.finish, tint: m.tint }, true);
//   lenis.scrollTo('#configure', { duration: 1.4 });
// });
// renderLook();

// saveWish();

// ---------- eye test booking ----------
{
  const days = $('#days');
  const slots = $('#slots');
  let day = '';
  let time = '';
  const list: Date[] = [];
  for (let i = 0; list.length < 6; i++) {
    const d = new Date();
    d.setDate(d.getDate() + i);
    if (d.getDay() !== 0) list.push(d); // closed on Sunday
  }
  const seed = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7);
  const renderDays = () => {
    const loc = getLang() === 'ar' ? 'ar' : 'en-GB';
    days.innerHTML = list
      .map((d, i) => {
        const id = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return `<button type="button" data-d="${id}" class="${id === day ? 'on' : ''}"><small>${i === 0 ? t('r.today') : d.toLocaleDateString(loc, { weekday: 'short' })}</small>${d.toLocaleDateString(loc, { day: 'numeric', month: 'short' })}</button>`;
      })
      .join('');
  };
  const renderSlots = () => {
    if (!day) {
      slots.innerHTML = '';
      return;
    }
    const out: string[] = [];
    for (let h = 9; h < 18; h++)
      for (const mm of ['00', '30']) {
        const s = `${h}:${mm}`;
        const full = (seed(day + s) % 10) < 3;
        out.push(`<button type="button" data-t="${s}" ${full ? 'disabled' : ''} class="${s === time ? 'on' : ''}">${s}</button>`);
      }
    slots.innerHTML = out.join('');
  };
  days.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    day = b.dataset.d!;
    time = '';
    renderDays();
    renderSlots();
  });
  slots.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b || b.disabled) return;
    time = b.dataset.t!;
    renderSlots();
  });
  $('#book').addEventListener('submit', (e) => {
    e.preventDefault();
    const ok = $('#bookOk');
    ok.hidden = false;
    if (!day || !time) {
      ok.textContent = t('r.pick');
      return;
    }
    const code = 'EYE-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    const loc = getLang() === 'ar' ? 'ar' : 'en-GB';
    const [yy, mo, dd] = day.split('-').map(Number);
    ok.textContent = t('r.booked', { day: new Date(yy, mo - 1, dd).toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' }), time, code });
    ($('#book') as HTMLFormElement).reset();
    day = '';
    time = '';
    renderDays();
    renderSlots();
  });
  onLang(() => {
    renderDays();
    renderSlots();
  });
  renderDays();
}

// // ---------- live try-on ----------
// $('.to-models').innerHTML = models.map((m) => `<button data-m="${m.id}"></button>`).join('');
// $('.to-tints').innerHTML = tints.map((x) => `<button class="sw" data-t="${x.id}" style="background:${tintCss(x)}" aria-label="${x.name.en}"></button>`).join('');
// const tryOn = new TryOn(
//   () => cfg,
//   (p) => setConfig(p),
//   (open) => {
//     stage.paused = open;
//     if (open) lenis.stop();
//     else lenis.start();
//   },
// );
// $$('.js-try').forEach((b) => b.addEventListener('click', () => tryOn.open()));

// ---------- he copies you + the desert right now ----------
initMirror(stage, { button: $('#mirrorBtn') });
if (import.meta.env.DEV) (window as unknown as { __stage: Stage }).__stage = stage;
initDesert($('#desert'), (tint) => setConfig({ tint }));
// initLensDive($('.inside-sticky')); // OLD (switched off): #inside is commented out of index.html
const lensView = initLensView({ getTint: () => cfg.tint, setTint: (tint) => setConfig({ tint }) });
$$('.js-world').forEach((b) => b.addEventListener('click', () => lensView.open()));

// ---------- sound ----------
$('#sound').addEventListener('click', () => {
  const on = sound.toggle();
  $('#sound').classList.toggle('on', on);
  $('#sound').setAttribute('aria-pressed', String(on));
});

// ---------- language ----------
onLang(() => {
  renderConfig();
  bag.render();
});
// OLD language hooks (configurator, grid, lookbook), switched off:
$('#lang').addEventListener('click', () => applyLang(getLang() === 'ar' ? 'en' : 'ar'));
// onLang(() => {
//   renderConfig();
//   renderGrid();
//   renderLook();
//   bag.render();
//   $('#foldBtn').textContent = t(folded ? 'cfg.unfold' : 'cfg.fold');
// });

// ---------- scroll + director ----------
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lenis = new Lenis({ lerp: reduced ? 1 : 0.085, wheelMultiplier: 0.9 });
let vel = 0;
lenis.on('scroll', (l: Lenis) => {
  vel = l.velocity;
});
// /** background product shots wait for a calm moment (not scrolling, tab visible) so they never take GPU time from
//  *  a moving scene; `cap` ms is the longest a shot that the page needs soon will wait */
// const quiet = async (cap = Infinity) => {
//   const t0 = performance.now();
//   while (performance.now() - t0 < cap) {
//     if (!document.hidden && performance.now() - lastScrollT > 450) return;
//     await new Promise((r) => setTimeout(r, 200));
//   }
// };
$$<HTMLAnchorElement>('a[href^="#"]').forEach((a) =>
  a.addEventListener('click', (e) => {
    e.preventDefault();
    lenis.scrollTo(a.getAttribute('href')!, { duration: 1.8 });
  }),
);
document.addEventListener('bag', (e) => ((e as CustomEvent).detail ? lenis.stop() : lenis.start()));

const sec = { hero: $('#hero'), ride: $('#ride') };
// OLD sections object (switched off):
// const sec = {
//   hero: $('#hero'),
//   ride: $('#ride'),
//   inside: $('#inside'),
//   craft: $('#craft'),
//   conf: $('#configure'),
//   shop: $('#shop'),
//   look: $('#look'),
// };
const beats = $$('.beat');
let lastDiveO = '';
const dive = $('#dive');
const rideBar = $('#rideBar');
const kmhEl = $('#kmh');
const hud = $('.hud');
const nav = $('.nav');
let lastY = 0;
// hold to boost during the ride (pointer, touch or Space)
let boost = 0;
let boosting = false;
{
  const ride = $('#ride');
  const inRide = () => stage.want.mode === 'ride';
  ride.addEventListener('pointerdown', (e) => {
    if (inRide() && !(e.target as HTMLElement).closest('button')) boosting = true;
  });
  addEventListener('pointerup', () => (boosting = false));
  addEventListener('pointercancel', () => (boosting = false));
  // Shift, not Space: Space keeps scrolling the page for keyboard users
  addEventListener('keydown', (e) => {
    if (e.key === 'Shift' && inRide() && !(e.target as HTMLElement).closest('input,textarea,select')) boosting = true;
  });
  addEventListener('keyup', (e) => e.key === 'Shift' && (boosting = false));
  addEventListener('blur', () => (boosting = false));
  document.addEventListener('visibilitychange', () => (boosting = false));
}
const cmp = $('.cmp');
const chapters = $$<HTMLAnchorElement>('.chapters a');
let lastCh = '';

// Section boxes in page coordinates, measured on resize / content change; per frame they are offset by the scroll
// position, so the scroll handler never asks the browser for layout.
const boxes = new Map<HTMLElement, { top: number; height: number }>();
let boxesDirty = true;
const measureBoxes = () => {
  const y = scrollY;
  for (const el of boxes.keys()) {
    const r = el.getBoundingClientRect();
    boxes.set(el, { top: r.top + y, height: r.height });
  }
  boxesDirty = false;
};
addEventListener('resize', () => (boxesDirty = true));
new ResizeObserver(() => (boxesDirty = true)).observe(document.body);
const rectOf = (el: HTMLElement) => {
  if (!boxes.has(el)) {
    boxes.set(el, { top: 0, height: 0 });
    boxesDirty = true;
  }
  if (boxesDirty) measureBoxes();
  const b = boxes.get(el)!;
  const top = b.top - lenis.scroll;
  return { top, bottom: top + b.height, height: b.height };
};
const prog = (el: HTMLElement) => {
  const r = rectOf(el);
  return { r, p: clamp(-r.top / Math.max(1, r.height - innerHeight)) };
};

function heroState(mobile: boolean, sx: number): void {
  W.mode = 'studio';
  W.face = 1;
  W.zoom = 0;
  W.lift = 0;
  W.shiftX = 0;
  W.shiftY = 0;
  W.dist = mobile ? 7.2 : 4.4;
  W.rotY = -0.55 * sx;
  W.rotX = 0.1;
  W.explode = 0;
  W.fold = 0;
  W.parallax = 1;
  W.sun = 0;
  W.spin = 0;
  W.engraveView = 0;
  W.offX = 0;
  W.offY = 0;
}

const CH = ['hero', 'specimens', 'ride', 'lab', 'camp', 'visit'];
const chEls = new Map<string, HTMLElement | null>();
const chEl = (id: string) => {
  let el = chEls.get(id) ?? null;
  if (!el || !el.isConnected) {
    el = document.getElementById(id);
    chEls.set(id, el);
  }
  return el;
};

stage.onFrame = () => {
  lenis.raf(performance.now());
  const vh = innerHeight;
  const mobile = innerWidth <= 820;
  const sx = getLang() === 'ar' ? -1 : 1;
  const ride = prog(sec.ride);
  const heroR = rectOf(sec.hero);
  stage.snap = false;
  W.face = 0;
  W.zoom = 0;
  W.lift = 0;
  let diveO = 0;
  let hudOn = false;
  let cmpOn = false;
  W.compare = -1;

  // nav
  const y = lenis.scroll;
  nav.classList.toggle('solid', y > 40);
  nav.classList.toggle('hide', y > lastY + 2 && y > 400 && Math.abs(vel) > 2);
  if (y < lastY - 2) nav.classList.remove('hide');
  lastY = y;

  if (heroR.bottom > vh * 0.4) {
    // the hero: Walter and the rail
    heroState(mobile, sx);
  } else if (ride.r.top > 0 || ride.r.bottom <= vh * 0.5) {
    // specimens, lab, camp, visit: each has its own canvas or none; rest the main stage
    W.mode = 'off';
  } else {
    // the night run: the main stage drives the road (the dive in and out of the lens is gone, the ride starts at p = 0)
    const p = ride.p;
    W.mode = 'ride';
    W.ride = p;
    hudOn = true;
    boost += ((boosting ? 1 : 0) - boost) * 0.06;
    W.speed = 14 + Math.min(Math.abs(vel) * 1.4, 46) + p * 10 + boost * 70;
    hud.classList.toggle('boost', boost > 0.5);
    rideBar.style.transform = `scaleX(${p.toFixed(4)})`;
    // glare comparison sweeps across during the "glare, gone" beat
    const cq = (p - 0.37) / 0.2;
    if (cq > 0 && cq < 1) {
      const split = 0.08 + 0.84 * (1 - smooth(0.1, 0.9, cq));
      W.compare = sx > 0 ? split : 1 - split;
      cmpOn = true;
      cmp.style.setProperty('--x', `${W.compare * 100}%`);
    }
    const mph = String(Math.round(stage.speedNow * 2.237));
    if (kmhEl.textContent !== mph) kmhEl.textContent = mph;
    for (const b of beats) {
      const at = Number(b.dataset.at);
      const to = Number(b.dataset.to);
      const o = smooth(at, at + 0.04, p) * (1 - smooth(to - 0.04, to, p));
      b.style.opacity = String(o);
      b.style.translate = `0 ${(1 - o) * 30}px`;
      b.classList.toggle('live', o > 0.5);
    }
  }
  sound.update(W.mode, stage.speedNow);
  // write only on change: every inline-style write invalidates style for the frame
  const dOp = diveO.toFixed(3);
  if (dOp !== lastDiveO) dive.style.opacity = lastDiveO = dOp;
  hud.classList.toggle('on', hudOn);
  if (!hudOn) boosting = false;
  cmp.classList.toggle('on', cmpOn);
  // chapter index: the last section whose top has passed the middle of the screen
  let ch = 'hero';
  for (const id of CH) {
    const el = chEl(id);
    if (el && rectOf(el).top <= vh * 0.5) ch = id;
  }
  if (ch !== lastCh) {
    lastCh = ch;
    chapters.forEach((a) => a.classList.toggle('on', a.dataset.c === ch));
    $('.chapters').classList.toggle('away', ch === 'hero');
  }
};

// ---------- printed-label reveal ----------
// eyebrows and headings of the sections after the hero are "printed" on first view (CSS clip-path wipe); #ride's beats are scroll-driven
if (!reduced && 'IntersectionObserver' in window) {
  const printEls = $$('main > section:not(#hero):not(#ride):not(#lab):not(#camp) :is(.eyebrow, h2, .lead)');
  document.documentElement.classList.add('js-print');
  const io = new IntersectionObserver(
    (es) =>
      es.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.classList.add('in');
        io.unobserve(e.target);
      }),
    { threshold: 0.2 },
  );
  const watch = (el: HTMLElement) => {
    if (el.classList.contains('print')) return;
    el.classList.add('print');
    if (el.matches('h2, .lead')) el.classList.add('late');
    io.observe(el);
  };
  printEls.forEach(watch);
  // sections inserted later by their modules (specimens, lab, camp)
  new MutationObserver(() => $$('main > section:not(#hero):not(#ride):not(#lab):not(#camp) :is(.eyebrow, h2, .lead)').forEach(watch)).observe($('main'), { childList: true, subtree: true });
}

// ---------- tilt (phones) ----------
// he smiles when a call to action is under the pointer
document.querySelectorAll<HTMLElement>('.btn').forEach((b) => {
  b.addEventListener('pointerenter', () => (stage.cheer = 1));
  b.addEventListener('pointerleave', () => (stage.cheer = 0));
});

addEventListener('deviceorientation', (e) => {
  if (e.gamma == null || e.beta == null) return;
  stage.setPointer(clamp(e.gamma / 30, -1, 1), clamp((e.beta - 45) / 30, -1, 1));
});

// ---------- cursor ----------
if (matchMedia('(pointer: fine)').matches) {
  const cur = document.createElement('div');
  cur.className = 'cursor';
  cur.innerHTML = '<span></span>';
  document.body.appendChild(cur);
  let x = innerWidth / 2;
  let y = innerHeight / 2;
  let cx = x;
  let cy = y;
  const curSpan = cur.querySelector('span')!;
  addEventListener('pointermove', (e) => {
    x = e.clientX;
    y = e.clientY;
    wake();
    const el = e.target as HTMLElement;
    cur.classList.toggle('hot', !!el.closest('a,button,input,select,.card'));
    cur.classList.toggle('drag', !!el.closest('#drag'));
    const lab = el.closest('#drag') ? (getLang() === 'ar' ? 'اسحب' : 'Drag') : '';
    if (curSpan.textContent !== lab) curSpan.textContent = lab;
  });
  // the follower runs only while it is catching up, then sleeps until the pointer moves again
  let running = false;
  const loop = () => {
    cx += (x - cx) * 0.22;
    cy += (y - cy) * 0.22;
    if (Math.abs(x - cx) + Math.abs(y - cy) < 0.15) {
      cx = x;
      cy = y;
      running = false;
    } else requestAnimationFrame(loop);
    cur.style.transform = `translate(${cx}px, ${cy}px)`;
  };
  const wake = () => {
    if (!running) {
      running = true;
      requestAnimationFrame(loop);
    }
  };
  wake();
}

// ---------- #/routes (used by the portfolio's "inside the demo" links) ----------
const ROUTES: Record<string, string> = { '': '#hero', specimens: '#specimens', shop: '#specimens', make: '#specimens', craft: '#specimens', ride: '#ride', lab: '#lab', camp: '#camp', visit: '#visit', 'eye-test': '#visit' };
const route = () => {
  const m = location.hash.match(/^#\/([\w-]*)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (m[1] === 'bag') return bag.open(true);
  bag.open(false);
  const sel = ROUTES[m[1]];
  if (sel) lenis.scrollTo(sel, { duration: 1.6 });
};
addEventListener('hashchange', route);

// ---------- offline + structured data ----------
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  addEventListener('load', () => {
    navigator.serviceWorker.register(`./sw.js?v=${__BUILD__}`).catch(() => undefined);
    navigator.serviceWorker.ready.then((r) => {
      const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.startsWith(location.origin));
      r.active?.postMessage({ cache: [location.href.split('#')[0], ...urls] });
    });
  });
{
  const ld = document.createElement('script');
  ld.type = 'application/ld+json';
  ld.textContent = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Store', name: 'MESA', address: { '@type': 'PostalAddress', streetAddress: 'Bay 7, 4120 Caliche Road', addressRegion: 'NV', addressCountry: 'US' }, telephone: '+1 555 010 4120', openingHours: 'Mo-Sa 09:00-18:00' },
      ...PRODUCTS.map((m) => ({ '@type': 'Product', name: `MESA ${m.name}`, description: `${m.kind.en}, ${m.weight} g`, brand: { '@type': 'Brand', name: 'MESA' }, offers: { '@type': 'Offer', price: m.price, priceCurrency: 'USD', availability: 'https://schema.org/InStock' } })),
    ],
  });
  document.head.appendChild(ld);
}

// // ---------- boot ----------
applyLang();
renderConfig();
stage.start();
// the new sections, in page order after the hero: specimens, ride (in the HTML), lab, camp, visit (in the HTML)
initSpecimens(document.querySelector('#hero')!, {
  bag,
  onTry: (id: string) => {
    wearFrame(id);
    lenis.scrollTo('#hero', { duration: 1.6 });
  },
});
initLabTest(document.querySelector('#ride')!, { getFrameId: () => wornId });
// "After hours": the night camp (the RV, the drum, the bucket and a pair on the drum), after the lab
initCamp(document.querySelector('#lab')!);
setProgress(35);

const boot = async () => {
  await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2500))]);
  // the hero rail only needs a thumbnail per frame Walter can wear
  for (let i = 0; i < WALTER_FRAMES.length; i++) {
    const f = WALTER_FRAMES[i];
    rail.querySelector(`[data-w="${f.id}"]`)?.insertAdjacentHTML('afterbegin', `<img src="${await stage.walterShot(f.id, 640, 440)}" alt="">`);
    setProgress(35 + ((i + 1) / WALTER_FRAMES.length) * 60);
    await new Promise((r) => setTimeout(r, 0));
  }
  bag.render();
  setProgress(100);
  await new Promise((r) => setTimeout(r, 350));
  if (!reduced) stage.intro();
  $('#loader').classList.add('done');
  document.body.classList.remove('loading');
  document.body.classList.add('ready');
  Promise.all([document.fonts.load('700 120px Alexandria', 'ميسا'), document.fonts.load('600 86px "Space Grotesk"', 'MESA')])
    .catch(() => undefined)
    .then(() => {
      stage.ride.addSigns();
      stage.ride.addGantries();
      return stage.warm();
    });
  setTimeout(route, 700);
};
boot();

// OLD boot (switched off): product shots for the old procedural shop, lookbook shots, hover spins.
// ---------- boot ----------
// applyLang();
// renderConfig();
// renderGrid();
// stage.start();
// // "After hours": the night camp (the RV, the drum, the bucket and a pair on the drum), between the shop and the eye test
// initCamp(document.querySelector('#shop')!);
// bar.style.width = '35%';

// const boot = async () => {
//   await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2500))]);
//   // render the product shots for the rail + shop
//   for (let i = 0; i < models.length; i++) {
//     const m = models[i];
//     const c = { model: m.id, finish: m.finish, tint: m.tint, engraving: '' };
//     shots.set(m.id, { a: await stage.snapshot(c, 640, 440, -0.55), b: '' });
//     rail.querySelector(`[data-m="${m.id}"]`)?.insertAdjacentHTML('afterbegin', `<img src="${shots.get(m.id)!.a}" alt="">`);
//     if (WALTER_MODE && i < WALTER_FRAMES.length) {
//       const f = WALTER_FRAMES[i];
//       rail.querySelector(`[data-w="${f.id}"]`)?.insertAdjacentHTML('afterbegin', `<img src="${await stage.walterShot(f.id, 640, 440)}" alt="">`);
//     }
//     bar.style.width = `${35 + ((i + 1) / models.length) * 60}%`;
//     await new Promise((r) => setTimeout(r, 0));
//   }
//   renderGrid();
//   bag.render();
//   bar.style.width = '100%';
//   await new Promise((r) => setTimeout(r, 350));
//   if (!reduced) stage.intro();
//   $('#loader').classList.add('done');
//   document.body.classList.remove('loading');
//   document.body.classList.add('ready');
//   Promise.all([document.fonts.load('700 120px Alexandria', 'ميسا'), document.fonts.load('600 86px "Space Grotesk"', 'MESA')])
//     .catch(() => undefined)
//     .then(() => {
//       stage.ride.addSigns();
//       stage.ride.addGantries();
//       return stage.warm();
//     });
//   if (shared) setTimeout(() => lenis.scrollTo('#configure', { duration: 2 }), 900);
//   else setTimeout(route, 700);
//   for (const { id } of LOOK) {
//     await new Promise((r) => setTimeout(r, 60));
//     const m = byId(models, id);
//     // the drop shadow is baked into the shot (a CSS drop-shadow on a moving image re-blurs every frame); CSS was
//     // drop-shadow(0 40px 60px) at ~0.86 display scale: 60px is a std deviation, canvas shadowBlur is 2 sigma
//     await quiet(2500);
//     lookShots.set(id, await stage.snapshot({ model: id, finish: m.finish, tint: m.tint, engraving: '' }, 1280, 760, -0.5, { y: 46, blur: 140, a: 0.7 }));
//   }
//   renderLook();
//   // second angle for hover, when the browser is idle
//   for (const m of models) {
//     await new Promise((r) => setTimeout(r, 120));
//     const s = shots.get(m.id)!;
//     await quiet();
//     s.b = await stage.snapshot({ model: m.id, finish: m.finish, tint: m.tint, engraving: '' }, 640, 440, 0.6);
//     const img = grid.querySelector<HTMLImageElement>(`.card[data-m="${m.id}"] img.b`);
//     if (img) img.src = s.b;
//   }
//   if (matchMedia('(pointer: fine)').matches) {
//     for (const m of models) {
//       const frames: string[] = [];
//       for (let i = 0; i < SPIN; i++) {
//         while (W.mode === 'ride' || document.hidden) await new Promise((r) => setTimeout(r, 600));
//         await new Promise((r) => ('requestIdleCallback' in window ? requestIdleCallback(r, { timeout: 500 }) : setTimeout(r, 40)));
//         await quiet();
//         frames.push(await stage.snapshot({ model: m.id, finish: m.finish, tint: m.tint, engraving: '' }, 560, 385, -1.2 + (1.3 * i) / (SPIN - 1)));
//       }
//       shots.get(m.id)!.spin = frames;
//     }
//   }
// };
// boot();
