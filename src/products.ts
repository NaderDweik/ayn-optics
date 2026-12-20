// The MESA line: the six modelled frames (public/models/frames). Single source for the hero rail, the specimens,
// the bag and the lab test. Add a frame: drop its .glb in public/models/frames and add one entry here.
import type { Txt } from './data';

export interface Product {
  id: string;
  /** specimen number shown on tags */
  no: string;
  file: string;
  name: string;
  kind: Txt;
  price: number;
  /** grams */
  weight: number;
  lens: Txt;
  /** one dry line for the specimen tag */
  note: Txt;
  /** UI accent for this specimen (tag stripe, glow) */
  hue: string;
  /** fit on Walter: nudges in frame widths, scale, and a turn for models authored facing another axis */
  fit: { y: number; z: number; s: number; rotY?: number };
}

export const PRODUCTS: Product[] = [
  {
    id: 'w-madaba', no: 'MS-01', file: 'frame-a.glb', name: 'Mirage', price: 190, weight: 31, hue: '#f2c230',
    kind: { en: 'Flat-top acetate', ar: 'أسيتات بحافة مستوية' },
    lens: { en: 'Smoke, polarised', ar: 'دخاني مستقطب' },
    note: { en: 'Thick acetate, square shoulders. Holds its shape at 46 °C.', ar: 'أسيتات سميك بأكتاف مربعة. يحافظ على شكله عند 46 درجة.' },
    fit: { y: 0, z: 0, s: 1 },
  },
  {
    id: 'w-aqaba', no: 'MS-02', file: 'frame-b.glb', name: 'Sidewinder', price: 240, weight: 28, hue: '#ff5a2a',
    kind: { en: 'Shield, sport', ar: 'درع رياضي' },
    lens: { en: 'Fire mirror', ar: 'مرآة نارية' },
    note: { en: 'One sheet of lens, edge to edge. Built for crosswinds.', ar: 'عدسة واحدة من الطرف إلى الطرف. مصممة للرياح الجانبية.' },
    fit: { y: 0, z: 0, s: 1 },
  },
  {
    id: 'w-ajloun', no: 'MS-03', file: 'frame-c.glb', name: 'Nightshift', price: 210, weight: 26, hue: '#36b39a',
    kind: { en: 'Browline', ar: 'إطار بحاجب' },
    lens: { en: 'G-15 green', ar: 'أخضر G-15' },
    note: { en: 'A hard brow, a quiet rim. For people who keep late hours.', ar: 'حاجب صلب وحافة هادئة. لمن يسهرون طويلاً.' },
    fit: { y: 0, z: 0, s: 1 },
  },
  {
    id: 'w-static', no: 'MS-04', file: 'frame-d.glb', name: 'Static', price: 120, weight: 22, hue: '#efe6d2',
    kind: { en: 'Pixel acetate', ar: 'أسيتات بكسلي' },
    lens: { en: 'Blackout', ar: 'أسود كامل' },
    note: { en: 'Cut on a grid, one block at a time. Low resolution, high confidence.', ar: 'مقطوعة على شبكة، مربعاً مربعاً. دقة منخفضة وثقة عالية.' },
    // this model's front faces -x: turned a quarter so it looks forward like the others
    fit: { y: 0, z: 0, s: 1, rotY: Math.PI / 2 },
  },
  {
    id: 'w-highway', no: 'MS-05', file: 'frame-e.glb', name: 'Highway', price: 230, weight: 24, hue: '#d8b77a',
    kind: { en: 'Metal pilot', ar: 'طيار معدني' },
    lens: { en: 'Graphite', ar: 'جرافيت' },
    note: { en: 'Thin metal, long road. Weighs less than the receipt.', ar: 'معدن رفيع وطريق طويل. أخف من الفاتورة.' },
    fit: { y: 0, z: 0, s: 1 },
  },
  {
    id: 'w-dustdevil', no: 'MS-06', file: 'frame-f.glb', name: 'Dust Devil', price: 220, weight: 27, hue: '#3aa8ff',
    kind: { en: 'Wrap, sport', ar: 'التفافي رياضي' },
    lens: { en: 'Cold-flame mirror', ar: 'مرآة باردة' },
    note: { en: 'Wraps the glare, sheds the grit. Rubber where it touches you.', ar: 'تلتف حول الوهج وتطرد الغبار. مطاط حيث تلمسك.' },
    fit: { y: 0, z: 0, s: 1 },
  },
];

export const productById = (id: string): Product => PRODUCTS.find((p) => p.id === id) ?? PRODUCTS[0];
export const usd = (n: number): string => `$${n}`;
