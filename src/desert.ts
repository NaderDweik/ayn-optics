// High desert, right now: real sun + weather in the Mojave -> lens of the day.
import { getLang, onLang } from './i18n';

const LAT = 35.0;
const LON = -116.0;
const TZ = 'America/Los_Angeles';

export type Tint = 'ember' | 'ice' | 'smoke' | 'amber' | 'clear';

export interface Sun {
  altitude: number;
  azimuth: number;
  sunrise: string; // HH:MM local time
  sunset: string;
}

const rad = Math.PI / 180;

/** NOAA / Meeus low-precision solar coordinates for a Date. */
function solarCoords(date: Date) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const T = (jd - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C =
    Math.sin(M * rad) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * M * rad) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * M * rad) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * rad);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * rad);
  const decl = Math.asin(Math.sin(eps * rad) * Math.sin(lambda * rad)) / rad;
  const y = Math.tan((eps * rad) / 2) ** 2;
  const eot =
    4 *
    (y * Math.sin(2 * L0 * rad) -
      2 * e * Math.sin(M * rad) +
      4 * e * y * Math.sin(M * rad) * Math.cos(2 * L0 * rad) -
      0.5 * y * y * Math.sin(4 * L0 * rad) -
      1.25 * e * e * Math.sin(2 * M * rad)) /
    rad; // minutes
  return { decl, eot };
}

const hm = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });

export function sunNow(date: Date = new Date()): Sun {
  const { decl, eot } = solarCoords(date);
  const utcMin = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const tst = (((utcMin + eot + 4 * LON) % 1440) + 1440) % 1440; // true solar time, minutes
  const ha = (tst / 4 - 180) * rad;
  const lat = LAT * rad;
  const d = decl * rad;
  const cosZ = Math.sin(lat) * Math.sin(d) + Math.cos(lat) * Math.cos(d) * Math.cos(ha);
  const zen = Math.acos(Math.max(-1, Math.min(1, cosZ)));
  const altitude = 90 - zen / rad;
  const az = Math.atan2(
    Math.sin(ha),
    Math.cos(ha) * Math.sin(lat) - Math.tan(d) * Math.cos(lat),
  );
  const azimuth = (((az / rad + 180) % 360) + 360) % 360; // from north, clockwise

  // sunrise / sunset (-0.833 deg), using the declination at local noon of this local day
  const dayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const { decl: dn, eot: en } = solarCoords(new Date(dayStart + (720 - 4 * LON) * 60000));
  const c = (Math.cos(90.833 * rad) - Math.sin(lat) * Math.sin(dn * rad)) / (Math.cos(lat) * Math.cos(dn * rad));
  let sunrise = '--:--';
  let sunset = '--:--';
  if (Math.abs(c) <= 1) {
    const h = Math.acos(c) / rad;
    const noon = 720 - 4 * LON - en; // UTC minutes
    sunrise = hm.format(new Date(dayStart + (noon - 4 * h) * 60000));
    sunset = hm.format(new Date(dayStart + (noon + 4 * h) * 60000));
  }
  return { altitude, azimuth, sunrise, sunset };
}

// ---------- weather ----------

interface Weather {
  temp: number | null;
  uv: number | null;
  cloud: number | null;
  dust: number | null;
  visibility: number | null; // metres
  isDay: boolean | null;
}

export interface LensData {
  sunAlt: number;
  isNight: boolean;
  uv: number | null;
  dust: number | null;
  cloud: number | null;
  visibility: number | null;
}

export interface DesertState {
  sunAlt: number;
  sunAz: number;
  isNight: boolean;
  temp: number | null;
  uv: number | null;
  dust: number | null;
  cloud: number | null;
  tint: Tint;
}

const W_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=35.0&longitude=-116.0&current=temperature_2m,weather_code,cloud_cover,uv_index,is_day,visibility&timezone=America%2FLos_Angeles';
const A_URL =
  'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=35.0&longitude=-116.0&current=dust,uv_index&timezone=America%2FLos_Angeles';
const CACHE_KEY = 'mesa-desert-v1';
const CACHE_MS = 20 * 60 * 1000;

async function getJSON(url: string): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(String(r.status));
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && isFinite(v) ? v : null);

async function loadWeather(): Promise<Weather | null> {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (raw) {
      const c = JSON.parse(raw);
      if (Date.now() - c.t < CACHE_MS) return c.w as Weather;
    }
  } catch { /* ignore */ }
  const [w, a] = await Promise.allSettled([getJSON(W_URL), getJSON(A_URL)]);
  const wc = w.status === 'fulfilled' ? w.value?.current : null;
  const ac = a.status === 'fulfilled' ? a.value?.current : null;
  if (!wc && !ac) return null;
  const data: Weather = {
    temp: num(wc?.temperature_2m),
    uv: num(wc?.uv_index) ?? num(ac?.uv_index),
    cloud: num(wc?.cloud_cover),
    dust: num(ac?.dust),
    visibility: num(wc?.visibility),
    isDay: wc && num(wc.is_day) !== null ? wc.is_day === 1 : null,
  };
  try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), w: data })); } catch { /* ignore */ }
  return data;
}

// ---------- lens of the day ----------

export type ReasonKey = 'night' | 'dust' | 'haze' | 'uvHigh' | 'sunLow' | 'overcast' | 'calm';

export function pickLens(d: LensData): { tint: Tint; reasonKey: ReasonKey } {
  if (d.isNight) return { tint: 'clear', reasonKey: 'night' };
  if (d.dust !== null && d.dust > 80) return { tint: 'amber', reasonKey: 'dust' };
  if (d.visibility !== null && d.visibility < 5000) return { tint: 'amber', reasonKey: 'haze' };
  // no UV from the API: estimate a clear-sky value from the sun's height
  const uv = d.uv ?? Math.max(0, 12 * Math.sin(Math.max(0, d.sunAlt) * rad) ** 1.2);
  if (uv >= 5) {
    return d.sunAlt > 35 ? { tint: 'ember', reasonKey: 'uvHigh' } : { tint: 'amber', reasonKey: 'sunLow' };
  }
  if (d.cloud !== null && d.cloud > 70) return { tint: 'smoke', reasonKey: 'overcast' };
  return { tint: 'smoke', reasonKey: 'calm' };
}

const NAMES: Record<Tint, { en: string; ar: string }> = {
  ember: { en: 'Flare', ar: 'الوهجية' },
  ice: { en: 'Cold-flame', ar: 'اللهب البارد' },
  smoke: { en: 'Graphite', ar: 'الغرافيت' },
  amber: { en: 'Dusk', ar: 'الغسقية' },
  clear: { en: 'Lab clear', ar: 'المخبرية الشفافة' },
};

const DOT: Record<Tint, string> = {
  ember: '#e8602a', ice: '#3aa8ff', smoke: '#3d4a3b', amber: '#ffb02e', clear: '#bcd7f5',
};

const REASONS: Record<ReasonKey, { en: (uv: string) => string; ar: (uv: string) => string }> = {
  night: { en: () => 'Dark out. Lab clear for screens and night roads.', ar: () => 'الدنيا ليل. العدسة المخبرية الشفافة للشاشات وطرق الليل.' },
  dust: { en: () => 'Dust in the air. Dusk lifts the contrast.', ar: () => 'غبار في الجو. الغسقية ترفع التباين.' },
  haze: { en: () => 'Heat haze on the horizon. Dusk cuts through it.', ar: () => 'ضباب حرارة على الأفق. الغسقية تشقّه.' },
  uvHigh: { en: (uv) => `UV ${uv}, white sun straight overhead. Flare.`, ar: (uv) => `مؤشر الأشعة ${uv} وشمس بيضاء فوق الرأس. الوهجية.` },
  sunLow: { en: () => 'Low sun, long glare. Dusk holds the light.', ar: () => 'شمس منخفضة ووهج طويل. الغسقية تمسك الضوء.' },
  overcast: { en: () => 'Cloud cover, flat light. Graphite keeps true colour.', ar: () => 'غيوم وضوء مسطّح. الغرافيت يحفظ الألوان.' },
  calm: { en: () => 'Clear and steady. Graphite, true colour.', ar: () => 'صفاء وثبات. الغرافيت، ألوان كما هي.' },
};

// ---------- state ----------

let weather: Weather | null = null;
let ready = false;
let state: DesertState | null = null;

function compute(date = new Date()): DesertState & { reasonKey: ReasonKey } {
  const s = sunNow(date);
  // our own solar position is exact to the minute; the forecast's is_day flag lags by up to a 15-min slot at dawn and dusk
  const isNight = s.altitude < -0.833;
  const { tint, reasonKey } = pickLens({
    sunAlt: s.altitude,
    isNight,
    uv: weather?.uv ?? null,
    dust: weather?.dust ?? null,
    cloud: weather?.cloud ?? null,
    visibility: weather?.visibility ?? null,
  });
  return {
    sunAlt: s.altitude, sunAz: s.azimuth, isNight,
    temp: weather?.temp ?? null, uv: weather?.uv ?? null,
    dust: weather?.dust ?? null, cloud: weather?.cloud ?? null,
    tint, reasonKey,
  };
}

export function desertState(): DesertState | null {
  return ready ? state : null;
}

function publish(): DesertState & { reasonKey: ReasonKey } {
  const full = compute();
  const { reasonKey: _r, ...plain } = full;
  state = plain;
  return full;
}

// ---------- UI ----------

const CSS = `
.desert-line{display:flex;flex-wrap:wrap;align-items:center;gap:.5em .9em;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--mute,#9a948d);opacity:0;transition:opacity .4s ease}
.desert-line[data-ready="1"]{opacity:1}
.desert-line[hidden]{display:none}
.desert-line .desert-dot{display:inline-block;width:6px;height:6px;border-radius:50%;margin-inline-end:.7em;vertical-align:middle;background:var(--d,#9a948d)}
.desert-line b{font-weight:400;color:var(--ink,#efe6d2)}
.desert-line button{all:unset;cursor:pointer;font:inherit;letter-spacing:inherit;text-transform:inherit;color:var(--ink,#efe6d2);text-decoration:underline;text-underline-offset:.3em;text-decoration-thickness:1px}
.desert-line button:hover,.desert-line button:focus-visible{color:var(--red,#f2c230)}
.desert-line[dir="rtl"]{letter-spacing:0;text-transform:none}
`;

const fmtTime = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });

export function initDesert(host: HTMLElement, onWear: (tint: string) => void): void {
  if (!document.getElementById('desert-style')) {
    const st = document.createElement('style');
    st.id = 'desert-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  host.classList.add('desert-line');
  host.hidden = true;

  const render = () => {
    if (!ready) return;
    const ar = getLang() === 'ar';
    const full = publish();
    const n = (v: number) => (ar ? v.toLocaleString('ar-u-nu-arab', { useGrouping: false }) : String(v));
    const [hh, mm] = fmtTime.format(new Date()).split(':').map(Number);
    const clock = ar ? `${n(hh).padStart(2, '٠')}:${n(mm).padStart(2, '٠')}` : `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    const parts: string[] = [`${ar ? 'الصحراء العليا' : 'HIGH DESERT'} ${clock}`];
    if (full.temp !== null) parts.push(`${n(Math.round(full.temp))}°`);
    if (full.uv !== null && !full.isNight) parts.push(`${ar ? 'UV' : 'UV'} ${n(Math.round(full.uv))}`);
    const lensName = NAMES[full.tint][ar ? 'ar' : 'en'];
    const uvTxt = n(Math.round(full.uv ?? 0));
    const reason = REASONS[full.reasonKey][ar ? 'ar' : 'en'](uvTxt);
    host.dir = ar ? 'rtl' : 'ltr';
    host.title = reason;
    host.innerHTML = '';
    const dot = document.createElement('span');
    dot.className = 'desert-dot';
    dot.style.setProperty('--d', DOT[full.tint]);
    const info = document.createElement('span');
    info.appendChild(dot);
    info.appendChild(document.createTextNode(parts.join(' · ') + ' — '));
    const b = document.createElement('b');
    b.textContent = full.isNight ? (ar ? `${lensName} الليلة` : `${lensName} tonight`) : ar ? `${lensName} اليوم` : `${lensName} today`;
    info.appendChild(b);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = ar ? 'جرّبها' : 'Wear it';
    btn.addEventListener('click', () => onWear(full.tint));
    host.append(info, btn);
    if (host.hidden) {
      host.hidden = false;
      requestAnimationFrame(() => requestAnimationFrame(() => host.setAttribute('data-ready', '1')));
    }
  };

  onLang(render);
  setInterval(render, 60000);

  loadWeather()
    .catch(() => null)
    .then((w) => {
      weather = w;
      ready = true;
      render();
      document.dispatchEvent(new CustomEvent('desert', { detail: state }));
    });
}
