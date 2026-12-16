// Drawing an edit: the preview in the editor and the edited copy that is uploaded. Browsers apply a photo's EXIF
// Orientation when they decode it, so pixels drawn here are already upright and the copy needs no Orientation tag.
// A canvas writes no metadata, so the copy carries neither the place nor the camera (docs/media-uploads.md#location).
import { type Edit, outputSize, shownSize } from './image-edit-geometry.ts';

/** Draws the whole shown picture (turned and mirrored, uncropped) to fill `canvas`. */
export function drawShown(img: HTMLImageElement, edit: Edit, canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const [sw, sh] = shownSize(img.naturalWidth, img.naturalHeight, edit.turns);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / sw, canvas.height / sh);
  place(ctx, img, edit, sw, sh);
}

function place(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  edit: Edit,
  sw: number,
  sh: number,
): void {
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(sw / 2, sh / 2);
  if (edit.flip) ctx.scale(-1, 1);
  ctx.rotate((-edit.turns * Math.PI) / 2);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
}

/** The format of the copy: the chosen one where a canvas can write it, so a PNG keeps its transparency. */
export function copyType(type: string): string {
  return type === 'image/png' || type === 'image/webp' ? type : 'image/jpeg';
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** The copy's name: the chosen name, with the extension of the format actually written. */
export function copyName(name: string, type: string): string {
  const ext = EXTENSIONS[type] ?? 'jpg';
  const base = name.replace(/\.[^./\\]{1,5}$/, '') || 'picture';
  return `${base}.${ext}`;
}

/** The edited copy, or undefined when the browser cannot write it (no memory for a canvas this large). */
export async function editedCopy(
  img: HTMLImageElement,
  source: File,
  edit: Edit,
): Promise<File | undefined> {
  const { w, h, scale } = outputSize(img.naturalWidth, img.naturalHeight, edit);
  const [sw, sh] = shownSize(img.naturalWidth, img.naturalHeight, edit.turns);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  const wanted = copyType(source.type);
  if (wanted === 'image/jpeg') {
    ctx.fillStyle = '#ffffff'; // a JPEG has no transparency: what was clear becomes white, not black
    ctx.fillRect(0, 0, w, h);
  }
  ctx.scale(scale, scale);
  ctx.translate(-edit.crop.x * sw, -edit.crop.y * sh);
  place(ctx, img, edit, sw, sh);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, wanted, 0.92));
  canvas.width = canvas.height = 0; // let the pixels go now rather than at collection
  if (!blob) return undefined;
  return new File([blob], copyName(source.name, blob.type), {
    type: blob.type,
    lastModified: Date.now(),
  });
}

/**
 * Whether the editor can take this file without losing something it cannot show: a still JPEG, PNG or WebP.
 * GIFs and animated PNG or WebP would come back as their first frame, so they upload as chosen and offer no Edit.
 */
export async function editable(file: File): Promise<boolean> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return false;
  if (file.type === 'image/jpeg') return true;
  try {
    const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
    const text = new TextDecoder('latin1').decode(head);
    if (file.type === 'image/png') {
      const data = text.indexOf('IDAT');
      const anim = text.indexOf('acTL');
      return anim === -1 || (data !== -1 && data < anim);
    }
    // WebP: an extended file's flags byte says whether it is animated.
    return !(text.slice(12, 16) === 'VP8X' && ((head[20] ?? 0) & 0x02) !== 0);
  } catch {
    return false;
  }
}
