const SIZE = 512;

/** Crops a picture to its centre square and shrinks it, so a phone photo uploads in a few KB. */
export const toSquareImage = async (file: File): Promise<string> => {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const context = canvas.getContext('2d');
    if (!context || !side) throw new Error('Image cannot be drawn');

    context.fillStyle = '#fff'; // JPEG has no transparency
    context.fillRect(0, 0, SIZE, SIZE);
    context.drawImage(
      image,
      (image.naturalWidth - side) / 2,
      (image.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      SIZE,
      SIZE
    );
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
};
