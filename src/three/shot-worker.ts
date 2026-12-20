// Encodes product shots off the main thread: raw RGBA -> (optional baked drop shadow) -> WebP blob.
type Job = { id: number; px: Uint8ClampedArray<ArrayBuffer>; w: number; h: number; shadow?: { y: number; blur: number; a: number } };

// typed by hand: the webworker lib would clash with the DOM lib in this project
const ctx = self as unknown as { onmessage: ((e: MessageEvent<Job>) => void) | null; postMessage(m: unknown): void };

ctx.onmessage = async (e: MessageEvent<Job>) => {
  const { id, px, w, h, shadow } = e.data;
  try {
    const img = new ImageData(px, w, h);
    const oc = new OffscreenCanvas(w, h);
    const g = oc.getContext('2d')!;
    if (shadow) {
      const src = new OffscreenCanvas(w, h);
      src.getContext('2d')!.putImageData(img, 0, 0);
      g.shadowColor = `rgba(0,0,0,${shadow.a})`;
      g.shadowBlur = shadow.blur;
      g.shadowOffsetY = shadow.y;
      g.drawImage(src, 0, 0);
    } else g.putImageData(img, 0, 0);
    const blob = await oc.convertToBlob({ type: 'image/webp', quality: 0.9 });
    ctx.postMessage({ id, blob });
  } catch (err) {
    ctx.postMessage({ id, error: String(err) });
  }
};
