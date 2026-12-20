// Bag: holds MESA specimens (products by id + qty), saved on the device; thumbnails come from productThumb (cached).
import type { Config } from './data';
import { PRODUCTS, productById, usd } from './products';
import { t, tx } from './i18n';
import { productThumb } from './specimens';

interface Item {
  key: string;
  qty: number;
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const FREE = 150;
const FEE = 5;

export class Bag {
  items: Item[] = (() => {
    try {
      const v = JSON.parse(localStorage.getItem('mesa-bag2') || '[]');
      return Array.isArray(v) ? v.filter((i) => i && PRODUCTS.some((p) => p.id === i.key) && i.qty > 0).map((i) => ({ key: i.key as string, qty: Number(i.qty) })) : [];
    } catch {
      return [];
    }
  })();
  private imgs = new Map<string, string>();
  private el = {
    root: document.getElementById('bag')!,
    scrim: document.getElementById('scrim')!,
    list: document.getElementById('bagItems')!,
    total: document.getElementById('bagTotal')!,
    count: document.getElementById('bagCount')!,
    ship: document.getElementById('ship')!,
    form: document.getElementById('checkout') as HTMLFormElement,
  };

  /** `_shot` is the old config-snapshot callback: kept so existing callers compile, no longer used */
  constructor(_shot: (c: Config) => unknown, private toast: (s: string) => void) {
    document.getElementById('bagBtn')!.addEventListener('click', () => this.open(true));
    document.getElementById('bagClose')!.addEventListener('click', () => this.open(false));
    this.el.scrim.addEventListener('click', () => this.open(false));
    addEventListener('keydown', (e) => e.key === 'Escape' && this.el.root.classList.contains('on') && this.open(false));
    this.el.list.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-k]');
      if (!b) return;
      const it = this.items.find((i) => i.key === b.dataset.k);
      if (!it) return;
      const d = Number(b.dataset.d);
      it.qty += d;
      if (d === 0 || it.qty <= 0) this.items = this.items.filter((i) => i !== it);
      this.save();
    });
    this.el.form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.items.length) return;
      const code = 'MESA-' + Math.random().toString(36).slice(2, 6).toUpperCase();
      const fd = new FormData(this.el.form);
      const sel = this.el.form.querySelector('select')!;
      this.confirm(code, String(fd.get('name') || ''), sel.selectedOptions[0]?.textContent || String(fd.get('city') || ''));
      this.items = [];
      this.save();
      this.el.form.reset();
      this.open(false);
    });
    this.el.root.inert = true;
    this.render();
  }

  private confirm(code: string, name: string, city: string): void {
    const n = this.items.reduce((a, i) => a + i.qty, 0);
    const sum = this.sum();
    const imgs = this.items.slice(0, 3).map((i) => `<img src="${this.imgs.get(i.key) ?? ''}" alt="">`).join('');
    const el = document.createElement('div');
    el.className = 'order';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = `<div class="order-card"><div class="order-burst">${'<i></i>'.repeat(14)}</div>
      <p class="eyebrow">${t('o.e')}</p><h3>${t('o.t', { name: esc(name.trim().split(/\s+/)[0]) })}</h3>
      <div class="order-imgs">${imgs}</div>
      <dl><dt>${t('o.code')}</dt><dd>${code}</dd><dt>${t('o.items')}</dt><dd>${n}</dd><dt>${t('o.city')}</dt><dd>${esc(city)}</dd><dt>${t('bag.total')}</dt><dd>${usd(sum + (sum >= FREE ? 0 : FEE))}</dd></dl>
      <p class="muted">${t('r.order', { code })}</p>
      <button type="button" class="btn red wide">${t('o.ok')}</button></div>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('on'));
    const behind = [...document.querySelectorAll<HTMLElement>('main, .nav, .foot, .chapters')];
    behind.forEach((b) => (b.inert = true));
    document.dispatchEvent(new CustomEvent('bag', { detail: true }));
    const ok = el.querySelector('button') as HTMLButtonElement;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') {
        e.preventDefault();
        ok.focus();
      }
    };
    const close = () => {
      removeEventListener('keydown', key);
      behind.forEach((b) => (b.inert = false));
      document.dispatchEvent(new CustomEvent('bag', { detail: false }));
      el.classList.remove('on');
      setTimeout(() => el.remove(), 400);
      document.getElementById('bagBtn')?.focus();
    };
    addEventListener('keydown', key);
    ok.addEventListener('click', close);
    el.addEventListener('click', (e) => e.target === el && close());
    ok.focus();
  }

  open(on: boolean): void {
    this.el.root.classList.toggle('on', on);
    this.el.scrim.classList.toggle('on', on);
    this.el.root.setAttribute('aria-hidden', String(!on));
    this.el.root.inert = !on;
    document.dispatchEvent(new CustomEvent('bag', { detail: on }));
  }

  /** old entry point (the retired configurator): adds the first specimen */
  add(_cfg: Config): void {
    this.addProduct(PRODUCTS[0].id);
  }

  addProduct(id: string): void {
    const p = productById(id);
    const hit = this.items.find((i) => i.key === p.id);
    if (hit) hit.qty++;
    else this.items.push({ key: p.id, qty: 1 });
    this.save();
    this.el.count.classList.remove('bump');
    void this.el.count.offsetWidth;
    this.el.count.classList.add('bump');
    this.toast(`${t('r.added')} · ${p.name}`);
  }

  private sum(): number {
    return this.items.reduce((a, i) => a + productById(i.key).price * i.qty, 0);
  }

  private save(): void {
    localStorage.setItem('mesa-bag2', JSON.stringify(this.items));
    this.render();
  }

  render(): void {
    const n = this.items.reduce((a, i) => a + i.qty, 0);
    const sum = this.sum();
    this.el.count.textContent = String(n);
    const fee = sum >= FREE || !sum ? 0 : FEE;
    this.el.total.textContent = usd(sum + fee);
    const pct = Math.min(100, (sum / FREE) * 100);
    this.el.ship.innerHTML = `${sum >= FREE ? t('r.free') : t('r.away', { n: usd(FREE - sum) })}<i><b style="width:${pct}%"></b></i>`;
    if (!this.items.length) {
      this.el.list.innerHTML = `<p class="empty">${t('r.empty')}</p>`;
      return;
    }
    this.el.list.innerHTML = this.items
      .map((i) => {
        const p = productById(i.key);
        let img = this.imgs.get(i.key);
        if (img === undefined) {
          img = '';
          this.imgs.set(i.key, img);
          const key = i.key;
          productThumb(key).then((u) => {
            this.imgs.set(key, u);
            const el = this.el.list.querySelector<HTMLImageElement>(`img[data-k="${CSS.escape(key)}"]`);
            if (el) el.src = u;
          });
        }
        return `<div class="bi"><img src="${img}" data-k="${i.key}" alt=""><div><h4>${p.no} · ${p.name}</h4><p>${tx(p.kind)} · ${tx(p.lens)}<br>${p.weight} g</p>
          <div class="qty"><button data-k="${i.key}" data-d="-1" aria-label="-">−</button><b>${i.qty}</b><button data-k="${i.key}" data-d="1" aria-label="+">+</button></div></div>
          <div class="bi-r"><b class="price">${usd(p.price * i.qty)}</b><button class="rm" data-k="${i.key}" data-d="0">${t('r.remove')}</button></div></div>`;
      })
      .join('');
  }
}
