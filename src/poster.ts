// Editorial share poster: try-on snapshot + brand sun disc + grain + black type band. 1080×1350 JPEG.
const W = 1080;
const H = 1350;
const RED = '#f2c230';

export interface PosterInfo {
  model: string;
  kind: string;
  tint: string;
  lang: 'en' | 'ar';
}

export async function makePoster(photo: HTMLCanvasElement | ImageBitmap, info: PosterInfo): Promise<Blob> {
  const ar = info.lang === 'ar';
  const disp = ar ? '"Alexandria", "Space Grotesk", sans-serif' : '"Space Grotesk", "Alexandria", sans-serif';
  try {
    if (document.fonts?.load) {
      await Promise.all([
        document.fonts.load('600 100px "Space Grotesk"'),
        document.fonts.load('500 30px "Space Grotesk"'),
        document.fonts.load('600 100px "Alexandria"'),
      ]);
    }
  } catch {
    /* fall back to system fonts */
  }

  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const ls = (v: string) => {
    if (!ar && 'letterSpacing' in g) (g as unknown as { letterSpacing: string }).letterSpacing = v;
  };

  g.fillStyle = '#0c0b09';
  g.fillRect(0, 0, W, H);

  // hero frame
  // full-bleed photo: a campaign image, edge to edge, fading into the black band
  const M = 64;
  const hx = 0;
  const hy = 0;
  const hw = W;
  const hh = 960;

  // red sun disc peeking from behind the photo
  const sx = W - 230;
  const sy = hy + 250;
  const sun = g.createRadialGradient(sx, sy, 0, sx, sy, 470);
  sun.addColorStop(0, 'rgba(242,194,48,.95)');
  sun.addColorStop(0.62, 'rgba(242,194,48,.78)');
  sun.addColorStop(1, 'rgba(242,194,48,0)');
  g.fillStyle = sun;
  g.fillRect(0, 0, 0, 0); // the photo carries its own sun; nothing peeks outside it

  // photo, cover-fit into the hero rect
  const pw = photo.width;
  const ph = photo.height;
  const sc = Math.max(hw / pw, hh / ph);
  g.save();
  g.beginPath();
  g.rect(hx, hy, hw, hh);
  g.clip();
  g.drawImage(photo, hx + (hw - pw * sc) / 2, hy + (hh - ph * sc) / 2, pw * sc, ph * sc);
  const fade = g.createLinearGradient(0, hy + hh - 220, 0, hy + hh);
  fade.addColorStop(0, 'rgba(12,11,9,0)');
  fade.addColorStop(1, 'rgba(12,11,9,1)');
  g.fillStyle = fade;
  g.fillRect(hx, hy, hw, hh);
  g.restore();

  // black lower band
  const by = hy + hh - 40;
  g.fillStyle = '#0c0b09';
  g.fillRect(0, hy + hh, W, H - hy - hh);

  // wordmark
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#efe6d2';
  g.direction = 'ltr';
  g.textAlign = ar ? 'right' : 'left';
  g.font = `600 34px "Space Grotesk", sans-serif`;
  if ('letterSpacing' in g) (g as unknown as { letterSpacing: string }).letterSpacing = '14px';
  // letter-spacing adds a trailing gap: nudge the right-aligned wordmark back by it
  g.fillText('MESA', ar ? W - M + 14 : M, by + 62);
  if ('letterSpacing' in g) (g as unknown as { letterSpacing: string }).letterSpacing = '0px';

  // red tick
  g.fillStyle = RED;
  g.fillRect(ar ? W - M - 44 : M, by + 86, 44, 4);

  // model name, big (shrink to fit)
  g.direction = ar ? 'rtl' : 'ltr';
  g.textAlign = ar ? 'right' : 'left';
  const tx0 = ar ? W - M : M;
  let size = 104;
  g.fillStyle = '#efe6d2';
  do {
    g.font = `600 ${size}px ${disp}`;
    size -= 4;
  } while (g.measureText(info.model).width > W - M * 2 && size > 40);
  ls('-2px');
  g.fillText(info.model, tx0, by + 196);
  ls('0px');

  // kind + lens, small caps
  g.fillStyle = '#9a948d';
  g.font = `500 26px ${disp}`;
  ls('5px');
  const line = [info.kind, info.tint].filter(Boolean).join('  ·  ');
  g.fillText(ar ? line : line.toUpperCase(), tx0, by + 246);
  ls('0px');

  // footer
  g.fillStyle = '#9a948d';
  g.font = `500 22px ${disp}`;
  ls('3px');
  g.direction = 'ltr';
  g.textAlign = 'center';
  g.fillText(ar ? 'ميسا · بصريات الصحراء' : 'MESA · Desert optics', W / 2, H - 34);
  ls('0px');

  // film grain over everything (small tile, scaled up, soft-light)
  const gr = document.createElement('canvas');
  gr.width = gr.height = 256;
  const gg = gr.getContext('2d')!;
  const id = gg.createImageData(256, 256);
  for (let i = 0; i < id.data.length; i += 4) {
    const v = Math.random() * 255;
    id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
    id.data[i + 3] = 255;
  }
  gg.putImageData(id, 0, 0);
  g.save();
  g.globalAlpha = 0.09;
  g.globalCompositeOperation = 'overlay';
  g.fillStyle = g.createPattern(gr, 'repeat')!;
  g.fillRect(0, 0, W, H);
  g.restore();

  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('poster'))), 'image/jpeg', 0.92));
}
