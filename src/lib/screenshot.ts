/** The server's limit, see supabase/015_feedback.sql. */
const MAX_BYTES = 500_000
/** Longer side, px: small text on a phone or laptop screenshot stays readable. */
const MAX_SIDE = 2000

export interface Screenshot {
  /** JPEG data URL, for the preview. */
  url: string
  /** The same picture as the server takes it. */
  base64: string
}

/**
 * Redraws the picture as a JPEG that fits the limit. Only pixels survive: no file name, place or
 * camera. Throws when the browser can't read the file as a picture.
 */
export async function screenshotFromFile(file: Blob): Promise<Screenshot> {
  const bitmap = await createImageBitmap(file)
  try {
    let scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    for (const quality of [0.85, 0.7, 0.6, 0.5, 0.4, 0.3]) {
      const url = draw(bitmap, scale, quality)
      const base64 = url.slice(url.indexOf(',') + 1)
      if (base64.length * 0.75 <= MAX_BYTES) return { url, base64 }
      scale *= 0.85
    }
  } finally {
    bitmap.close()
  }
  throw new Error('The picture does not fit')
}

function draw(bitmap: ImageBitmap, scale: number, quality: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No canvas')
  // JPEG has no transparency: without this it turns black.
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const url = canvas.toDataURL('image/jpeg', quality)
  if (!url.startsWith('data:image/jpeg')) throw new Error('No JPEG')
  return url
}
