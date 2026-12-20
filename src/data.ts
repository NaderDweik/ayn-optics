// Catalogue: models, frame finishes and lens tints. Everything 3D is built from these numbers.

export type Txt = { en: string; ar: string };

export interface LensShape {
  /** half width / half height of the lens */
  w: number;
  h: number;
  /** superellipse exponent: 2 = oval, 4+ = rectangle */
  n: number;
  /** aviator drop: bottom-outer corner hangs lower */
  drop: number;
  /** cat-eye lift: top-outer corner rises */
  lift: number;
  /** inner top pinch (pilot shapes) */
  pinch: number;
  /** rotation of the lens in radians (outer side up = positive) */
  tilt: number;
}

export interface Model {
  id: string;
  name: Txt;
  kind: Txt;
  price: number;
  lens: LensShape;
  /** rim tube radius; acetate frames are thicker and flatter */
  rim: number;
  acetate: boolean;
  doubleBridge: boolean;
  /** one continuous lens across both eyes, rimless under a brow bar */
  shield?: boolean;
  browBar: boolean;
  /** how much the front wraps around the face */
  wrap: number;
  bridge: number;
  finish: string;
  tint: string;
  weight: number;
}

export interface Finish {
  id: string;
  name: Txt;
  color: string;
  metal: number;
  rough: number;
  /** special looks */
  tortoise?: boolean;
  crystal?: boolean;
}

export interface Tint {
  id: string;
  name: Txt;
  /** lens body colour */
  color: string;
  /** mirror coating colour (reflection strength comes from metalness) */
  mirror: number;
  opacity: number;
  /** css colour used for the HUD / swatch */
  css: string;
  /** what this tint does, in one line */
  note: Txt;
}

export const finishes: Finish[] = [
  { id: 'titanium', name: { en: 'Raw titanium', ar: 'تيتانيوم خام' }, color: '#c9ccd1', metal: 1, rough: 0.22 },
  { id: 'gold', name: { en: 'Champagne gold', ar: 'ذهبي شمبانيا' }, color: '#d8b77a', metal: 1, rough: 0.2 },
  { id: 'onyx', name: { en: 'Onyx black', ar: 'أسود أونيكس' }, color: '#111214', metal: 0.4, rough: 0.35 },
  { id: 'gunmetal', name: { en: 'Gunmetal', ar: 'رصاصي' }, color: '#5b5f66', metal: 1, rough: 0.3 },
  { id: 'tortoise', name: { en: 'Petra tortoise', ar: 'صدفي بترا' }, color: '#7a4219', metal: 0, rough: 0.18, tortoise: true },
  { id: 'crystal', name: { en: 'Clear crystal', ar: 'كريستال شفاف' }, color: '#e8eef2', metal: 0, rough: 0.05, crystal: true },
];

export const tints: Tint[] = [
  { id: 'ember', name: { en: 'Ember mirror', ar: 'مرآة جمرية' }, color: '#3a0b08', mirror: 0.85, opacity: 0.86, css: '#ff4a1c', note: { en: 'Fire mirror, cuts harsh desert sun.', ar: 'مرآة نارية تخفف شمس الصحراء القوية.' } },
  { id: 'ice', name: { en: 'Ice mirror', ar: 'مرآة جليدية' }, color: '#06162e', mirror: 0.9, opacity: 0.86, css: '#3aa8ff', note: { en: 'Cool blue mirror for sea and snow glare.', ar: 'مرآة زرقاء باردة لوهج البحر والثلج.' } },
  { id: 'smoke', name: { en: 'G-15 smoke', ar: 'دخاني G-15' }, color: '#141a14', mirror: 0.15, opacity: 0.9, css: '#3d4a3b', note: { en: 'True colour, lowest eye strain.', ar: 'ألوان حقيقية وأقل إجهاد للعين.' } },
  { id: 'amber', name: { en: 'Night amber', ar: 'كهرماني ليلي' }, color: '#6b3a00', mirror: 0.25, opacity: 0.55, css: '#ffb02e', note: { en: 'Raises contrast at dusk and in haze.', ar: 'يرفع التباين عند الغروب وفي الغبار.' } },
  { id: 'clear', name: { en: 'Blue-light clear', ar: 'شفاف ضد الضوء الأزرق' }, color: '#cfe6ff', mirror: 0.3, opacity: 0.12, css: '#bcd7f5', note: { en: 'For screens: filters blue light, no tint.', ar: 'للشاشات: يحجب الضوء الأزرق دون تلوين.' } },
];

const L = (w: number, h: number, n: number, o: Partial<LensShape> = {}): LensShape => ({ w, h, n, drop: 0, lift: 0, pinch: 0, tilt: 0, ...o });

export const models: Model[] = [
  { id: 'sahra', name: { en: 'Sahra', ar: 'صحراء' }, kind: { en: 'Titanium aviator', ar: 'أفياتور تيتانيوم' }, price: 240, lens: L(0.27, 0.22, 2.4, { drop: 0.42, pinch: 0.12 }), rim: 0.011, acetate: false, doubleBridge: true, browBar: false, wrap: 0.16, bridge: 0.09, finish: 'gold', tint: 'ember', weight: 19 },
  { id: 'wadi', name: { en: 'Wadi', ar: 'وادي' }, kind: { en: 'Acetate square', ar: 'مربع أسيتات' }, price: 185, lens: L(0.25, 0.18, 4.2, { tilt: 0.04 }), rim: 0.03, acetate: true, doubleBridge: false, browBar: false, wrap: 0.12, bridge: 0.08, finish: 'onyx', tint: 'smoke', weight: 27 },
  { id: 'qamar', name: { en: 'Qamar', ar: 'قمر' }, kind: { en: 'Round wire', ar: 'دائري سلكي' }, price: 165, lens: L(0.21, 0.21, 2), rim: 0.009, acetate: false, doubleBridge: false, browBar: false, wrap: 0.08, bridge: 0.1, finish: 'titanium', tint: 'amber', weight: 14 },
  { id: 'petra', name: { en: 'Petra', ar: 'بترا' }, kind: { en: 'Cat-eye acetate', ar: 'عين القطة أسيتات' }, price: 210, lens: L(0.26, 0.16, 2.8, { lift: 1.05, tilt: 0.14, drop: -0.15 }), rim: 0.028, acetate: true, doubleBridge: false, browBar: false, wrap: 0.12, bridge: 0.08, finish: 'tortoise', tint: 'smoke', weight: 24 },
  { id: 'rum', name: { en: 'Rum', ar: 'رم' }, kind: { en: 'Wrap shield', ar: 'درع رياضي' }, price: 260, lens: L(0.3, 0.2, 3.2, { drop: 0.3 }), rim: 0.014, acetate: false, doubleBridge: false, shield: true, browBar: true, wrap: 0.42, bridge: 0.05, finish: 'gunmetal', tint: 'ice', weight: 22 },
  { id: 'aqaba', name: { en: 'Aqaba', ar: 'العقبة' }, kind: { en: 'Pilot double bridge', ar: 'طيار جسر مزدوج' }, price: 230, lens: L(0.27, 0.2, 3.4, { drop: 0.18, pinch: 0.08 }), rim: 0.012, acetate: false, doubleBridge: true, browBar: false, wrap: 0.14, bridge: 0.08, finish: 'titanium', tint: 'ice', weight: 18 },
  { id: 'jerash', name: { en: 'Jerash', ar: 'جرش' }, kind: { en: 'Bold acetate', ar: 'أسيتات عريض' }, price: 195, lens: L(0.26, 0.2, 3.6), rim: 0.036, acetate: true, doubleBridge: false, browBar: false, wrap: 0.1, bridge: 0.09, finish: 'crystal', tint: 'ember', weight: 29 },
  { id: 'dana', name: { en: 'Dana', ar: 'ضانا' }, kind: { en: 'Slim oval', ar: 'بيضاوي نحيف' }, price: 145, lens: L(0.24, 0.16, 2.2), rim: 0.008, acetate: false, doubleBridge: false, browBar: false, wrap: 0.1, bridge: 0.09, finish: 'gunmetal', tint: 'clear', weight: 12 },
  { id: 'balad', name: { en: 'Balad', ar: 'البلد' }, kind: { en: 'Vintage round · hand-soldered', ar: 'دائري كلاسيكي · لحام يدوي' }, price: 175, lens: L(0.19, 0.19, 2), rim: 0.009, acetate: false, doubleBridge: false, browBar: false, wrap: 0.08, bridge: 0.13, finish: 'gold', tint: 'smoke', weight: 16 },
];

export const byId = <T extends { id: string }>(list: T[], id: string): T => list.find((x) => x.id === id) ?? list[0];

export interface Config {
  model: string;
  finish: string;
  tint: string;
  engraving: string;
}

export const engravingPrice = 15;

export const priceOf = (c: Config): number => byId(models, c.model).price + (c.engraving.trim() ? engravingPrice : 0);
