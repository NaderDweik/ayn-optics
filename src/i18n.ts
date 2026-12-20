// English lives in the HTML; Arabic lives here. Switching swaps text and flips direction.
import type { Txt } from './data';

export type Lang = 'en' | 'ar';

const ar: Record<string, string> = {
  loading: 'نصقل العدسات',
  'nav.ride': 'الرحلة',
  'nav.craft': 'الصنعة',
  'nav.make': 'صمّم نظارتك',
  'nav.shop': 'المتجر',
  'nav.visit': 'فحص النظر',
  bag: 'السلة',
  'hero.eyebrow': 'عمّان · تيتانيوم · منذ 2019',
  'hero.title': 'دورك<br />الآن.',
  'hero.lead': 'نظارات شمسية من تيتانيوم بيتا وأسيتات إيطالي، تُشطَّب يدوياً في شارع الرينبو.',
  'hero.cta': 'صمّم نظارتك',
  'hero.scroll': 'مرّر لتنطلق',
  'hero.all': 'كل النظارات',
  'ride.b1e': 'أنت ترتديها الآن',
  'ride.b1': 'انطلق نحو<br />الغروب.',
  'ride.b2e': 'عدسة CR-39 مستقطبة',
  'ride.b2': '99.9% من الوهج<br />اختفى.',
  'ride.b2s': 'انظر خارج العدسة، ثم انظر من خلالها.',
  'ride.b3e': 'UV400 · الفئة 3',
  'ride.b3': 'مصنوعة لشمس<br />وادي رم.',
  'ride.b4e': 'جرّب كل عدسة مباشرة',
  'ride.b4': 'غيّر الضوء.',
  'craft.e': 'مفكّكة قطعة قطعة',
  'craft.t': 'كل قطعة<br />لها سبب.',
  'lab.lens': 'عدسة مستقطبة',
  'lab.lensS': 'CR-39، انحناء 6، تسع طبقات طلاء',
  'lab.bridge': 'جسر ثقب المفتاح',
  'lab.bridgeS': 'مقطوع من قضيب تيتانيوم واحد',
  'lab.hinge': 'مفصل بخمس حلقات',
  'lab.hingeS': 'مُختبر لعشرين ألف فتحة',
  'lab.pads': 'وسادات سيليكون',
  'lab.padsS': 'طبية، لا تنزلق حتى في آب',
  'lab.temple': 'أذرع بنابض',
  'lab.templeS': 'تنثني 12° وتعود',
  'stat.g': 'غراماً، صحراء بالتيتانيوم',
  'stat.steps': 'خطوة يدوية لكل إطار',
  'stat.uv': 'حماية UV400',
  'cfg.drag': 'اسحب للتدوير',
  'cfg.fold': 'اطوِ',
  'cfg.unfold': 'افتح',
  'cfg.x': 'تفكيك',
  'cfg.e': 'صمّم نظارتك',
  'cfg.model': 'الموديل',
  'cfg.frame': 'الإطار',
  'cfg.lens': 'العدسة',
  'cfg.engrave': 'النقش',
  'cfg.engraveS': 'نقش بالليزر على الذراع اليسرى. حتى 12 حرفاً.',
  'cfg.add': 'أضف إلى السلة',
  'cfg.fine': 'توصيل مجاني في الأردن فوق 150 دينار · إرجاع خلال 30 يوماً · كفالة سنتين',
  'shop.t': 'نظارات شمسية',
  'f.all': 'الكل',
  'f.metal': 'تيتانيوم',
  'f.acetate': 'أسيتات',
  'f.sport': 'رياضي',
  'visit.e': 'الاستوديو',
  'visit.t': 'فحص نظر مجاني.<br />شارع الرينبو.',
  'visit.l': '20 دقيقة مع أخصائي البصريات، ثم جرّب كل إطار بالتيتانيوم والأسيتات. عدسات طبية جاهزة خلال 48 ساعة.',
  'visit.addrT': 'العنوان',
  'visit.addr': 'شارع الرينبو 41، جبل عمّان',
  'visit.hoursT': 'الساعات',
  'visit.hours': 'السبت–الخميس 11:00–21:00',
  'visit.phoneT': 'الهاتف',
  'book.t': 'احجز موعداً',
  'book.name': 'اسمك',
  'book.phone': 'رقم الموبايل (07…)',
  'book.go': 'احجز فحص النظر',
  'foot.l': 'نظارات مصمّمة ومشطّبة في عمّان، الأردن.',
  'foot.made': 'من تنفيذ',
  'foot.credit': 'إطار البلد: Poly Haven، CC0 · مسح رأس والتر: Roberto Domínguez، CC BY',
  'foot.demo': 'علامة تجريبية، الطلبات ليست حقيقية',
  'bag.t': 'سلتك',
  'bag.total': 'المجموع',
  'bag.go': 'إتمام الطلب · الدفع عند الاستلام',
  'to.btn': 'جرّبها مباشرة',
  'lv.btn': 'انظر إلى شارعك من خلالها',
  'mirror.btn': 'انظر إليه. سيقلّدك.',
  'to.snap': 'احفظ الصورة',
  'to.note': 'الكاميرا تبقى على جهازك. لا يُرفع أي شيء.',
  'to.cam': 'اسمح بالكاميرا لتجرّب النظارة على وجهك…',
  'to.load': 'نحمّل متتبّع الوجه…',
  'to.find': 'انظر إلى الكاميرا',
  'to.denied': 'لم نتمكن من فتح الكاميرا. اسمح بها من إعدادات المتصفح وحاول مجدداً.',
  'to.fail': 'تعذّر تحميل متتبّع الوجه. تحقق من الاتصال وحاول مجدداً.',
  'cfg.share': 'شارك التصميم',
  'r.copied': 'نُسخ رابط تصميمك',
  'fit.face': 'شكل الوجه',
  'fit.pick': 'نقترح',
  'fit.wear': 'جرّبها',
  'fit.long': 'طويل',
  'fit.square': 'مربّع',
  'fit.heart': 'قلب',
  'fit.round': 'دائري',
  'fit.oval': 'بيضاوي',
  'cmp.without': 'بدون عدسة',
  'cmp.with': 'عبر عدسة عين المستقطبة',
  'ch.1': 'دورك',
  'o.e': 'تم الطلب',
  'o.t': 'شكراً {name}، نظارتك قيد التحضير.',
  'o.code': 'رقم الطلب',
  'o.items': 'القطع',
  'o.city': 'المدينة',
  'o.ok': 'تمام',
  'city.amman': 'عمّان',
  'city.irbid': 'إربد',
  'city.zarqa': 'الزرقاء',
  'city.aqaba': 'العقبة',
  'city.salt': 'السلط',
  'city.madaba': 'مادبا',
  'look.e': 'المجموعة',
  'look.cta': 'صمّمها',
  'ride.hold': 'اضغط مطوّلاً أو Shift للتسارع',
  'f.saved': 'المحفوظة',
  // runtime strings
  'r.added': 'أُضيفت إلى السلة',
  'r.empty': 'سلتك فارغة. النظارة المناسبة بانتظارك.',
  'r.free': 'التوصيل مجاني 🎉',
  'r.away': 'باقٍ {n} للتوصيل المجاني',
  'r.order': 'تم الطلب {code}. سنتصل بك خلال ساعة لتأكيد التوصيل.',
  'r.booked': 'تم الحجز: {day} الساعة {time}. رمزك {code}.',
  'r.pick': 'اختر يوماً ووقتاً أولاً.',
  'r.custom': 'خصّص',
  'r.quick': 'أضف',
  'r.remove': 'إزالة',
  'r.engr': 'نقش',
  'r.today': 'اليوم',
  'r.full': 'محجوز',
};

const enRuntime: Record<string, string> = {
  'cfg.fold': 'Fold',
  'look.cta': 'Make yours',
  'bag.total': 'Total',
  'o.e': 'Order placed',
  'o.t': 'Thank you {name}, your frames are being prepared.',
  'o.code': 'Order',
  'o.items': 'Items',
  'o.city': 'City',
  'o.ok': 'Great',
  'fit.face': 'Face shape',
  'fit.pick': 'Our pick',
  'fit.wear': 'Wear it',
  'fit.long': 'Long',
  'fit.square': 'Square',
  'fit.heart': 'Heart',
  'fit.round': 'Round',
  'fit.oval': 'Oval',
  'r.copied': 'Link to your design copied',
  'to.cam': 'Allow the camera to try the frame on your face…',
  'to.load': 'Loading the face tracker…',
  'to.find': 'Look at the camera',
  'to.denied': 'We could not open the camera. Allow it in your browser settings and try again.',
  'to.fail': 'The face tracker did not load. Check your connection and try again.',
  'cfg.unfold': 'Unfold',
  'r.added': 'Added to bag',
  'r.empty': 'Your bag is empty. The right pair is waiting.',
  'r.free': 'Delivery is free 🎉',
  'r.away': '{n} away from free delivery',
  'r.order': 'Order {code} placed. We will call within the hour to confirm delivery.',
  'r.booked': 'Booked: {day} at {time}. Your code is {code}.',
  'r.pick': 'Pick a day and a time first.',
  'r.custom': 'Customise',
  'r.quick': 'Quick add',
  'r.remove': 'Remove',
  'r.engr': 'Engraved',
  'r.today': 'Today',
  'r.full': 'Full',
};

const urlLang = new URLSearchParams(location.search).get('lang');
let lang: Lang = urlLang === 'ar' || urlLang === 'en' ? urlLang : (localStorage.getItem('ayn-lang') as Lang) || 'en';
const originals = new Map<Element, string>();
const listeners: (() => void)[] = [];

export const getLang = () => lang;
export const tx = (t: Txt) => t[lang];
export const t = (key: string, vars: Record<string, string | number> = {}): string => {
  let s = (lang === 'ar' ? ar[key] : undefined) ?? enRuntime[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
  return s;
};
export const money = (n: number) => (lang === 'ar' ? `${n.toLocaleString('ar-JO')} د.أ` : `JOD ${n}`);
export const onLang = (fn: () => void) => listeners.push(fn);

export function applyLang(next: Lang = lang): void {
  lang = next;
  localStorage.setItem('ayn-lang', lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.querySelectorAll<HTMLElement>('[data-i18n],[data-i18n-html]').forEach((el) => {
    const html = el.hasAttribute('data-i18n-html');
    const key = el.dataset.i18n ?? el.dataset.i18nHtml!;
    if (!originals.has(el)) originals.set(el, el.innerHTML);
    const v = lang === 'ar' ? ar[key] : undefined;
    if (v === undefined) el.innerHTML = originals.get(el)!;
    else if (html) el.innerHTML = v;
    else el.textContent = v;
  });
  document.querySelectorAll<HTMLInputElement>('[data-i18n-ph]').forEach((el) => {
    if (!originals.has(el)) originals.set(el, el.placeholder);
    el.placeholder = lang === 'ar' ? ar[el.dataset.i18nPh!] ?? originals.get(el)! : originals.get(el)!;
  });
  const btn = document.getElementById('lang');
  if (btn) btn.textContent = lang === 'ar' ? 'English' : 'عربي';
  listeners.forEach((f) => f());
}
