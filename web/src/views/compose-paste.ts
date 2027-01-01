const maxBytes = 20 * 1024 * 1024; // Same bound as a composer upload.
const maxEncoded = 4 * Math.ceil(maxBytes / 3);

// An inert document keeps pasted markup off the page and never loads its resources.
function imageSource(html: string): string | undefined {
  if (html.length > maxEncoded + 65536 || !/data:image\//i.test(html)) return;
  const doc = document.implementation.createHTMLDocument();
  const fragment = doc.createRange().createContextualFragment(html);
  // Keep native text paste for selections containing words as well as a picture.
  if (fragment.textContent?.trim()) return;
  const images = fragment.querySelectorAll('img');
  if (images.length === 1) return images[0]?.getAttribute('src')?.trim();
}

function embeddedImage(source: string | undefined): File | undefined {
  if (!source) return;
  const header = /^data:image\/(png|jpeg|gif|webp|avif|bmp|heic|heif);base64,/i.exec(source);
  if (!header || source.length - header[0].length > maxEncoded) return;
  const format = header[1]!.toLowerCase();
  try {
    const binary = atob(source.slice(header[0].length));
    if (!binary.length || binary.length > maxBytes) return;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes], `image.${format}`, { type: `image/${format}` });
  } catch {
    return;
  }
}

export function pastedFiles(data: DataTransfer): FileList | File[] {
  // Representations overlap. Use the first usable one, synchronously while paste owns the data.
  if (data.files.length) return data.files;
  const files: File[] = [];
  for (const item of data.items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (!file) continue;
    if (file.type.startsWith('image/')) files.push(file);
    else if (item.type.startsWith('image/'))
      files.push(new File([file], file.name, { type: item.type }));
  }
  if (files.length) return files;
  const image = embeddedImage(imageSource(data.getData('text/html')));
  if (image) return [image];
  const list = data.getData('text/uri-list');
  if (!list || list.length > maxEncoded + 65536) return [];
  const uris = list.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
  const linked = uris.length === 1 && embeddedImage(uris[0]!.trim());
  return linked ? [linked] : [];
}
