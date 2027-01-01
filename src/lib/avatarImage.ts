/** Side of the stored photo, px: sharp at 48 px on a 2× screen. */
const SIDE = 96

/** A square crop from the middle of the picture, shrunk to a small JPEG data URL (a few KB). */
export async function avatarFromFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const crop = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = SIDE
  canvas.height = SIDE
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No canvas')
  context.drawImage(bitmap, (bitmap.width - crop) / 2, (bitmap.height - crop) / 2, crop, crop, 0, 0, SIDE, SIDE)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.85)
}
