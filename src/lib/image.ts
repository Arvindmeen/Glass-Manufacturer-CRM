/**
 * Downscale and re-encode a photo on the device before it is stored, so a phone picture
 * (several MB) becomes ~100 KB. Re-encoding through a canvas also drops EXIF data
 * such as the GPS position.
 */
export async function compressImage(file: File, maxSide = 1280, quality = 0.75): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('not-an-image')
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas-unavailable')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', quality)
  } finally {
    bitmap.close() // frees the decoded image even when drawing fails
  }
}

/** Only images we produced ourselves are ever rendered. */
export const isSafeImage = (src?: string) => !!src && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src)
