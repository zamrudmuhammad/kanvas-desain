/** The longest side an uploaded photo keeps: a design never shows one larger, and a page draws it as inline data, so smaller is faster. */
const MAX_SIDE = 2400;
const KEEP_BYTES = 2.5 * 1048576;

/** A file as it will be stored: big photos are scaled down (JPEG, or PNG when it came as PNG); vectors, GIFs and small files stay as they are. */
export async function prepareAsset(file: File): Promise<{ blob: Blob; name: string }> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml" || file.type === "image/gif") return { blob: file, name: file.name };
  try {
    const bitmap = await createImageBitmap(file);
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= MAX_SIDE && file.size <= KEEP_BYTES) {
      bitmap.close();
      return { blob: file, name: file.name };
    }
    const scale = Math.min(1, MAX_SIDE / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return { blob: file, name: file.name };
    }
    const png = file.type === "image/png";
    if (!png) {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, png ? "image/png" : "image/jpeg", 0.88));
    if (!blob || blob.size >= file.size) return { blob: file, name: file.name };
    const stem = file.name.replace(/\.[^.]+$/, "");
    return { blob, name: `${stem}.${png ? "png" : "jpg"}` };
  } catch {
    return { blob: file, name: file.name };
  }
}
