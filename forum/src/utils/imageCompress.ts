export function compressImageFile(
  file: File,
  maxWidth = 1200,
  quality = 0.8,
  maxDataUrlLength = 420_000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }

        let targetWidth = maxWidth;
        let currentQuality = quality;
        let output = '';

        for (let attempt = 0; attempt < 6; attempt++) {
          const scale = img.width > targetWidth ? targetWidth / img.width : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          canvas.width = w;
          canvas.height = h;
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          output = canvas.toDataURL('image/jpeg', currentQuality);
          if (output.length <= maxDataUrlLength) {
            break;
          }
          currentQuality = Math.max(0.45, Number((currentQuality - 0.1).toFixed(2)));
          targetWidth = Math.max(480, Math.round(targetWidth * 0.78));
        }

        resolve(output);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
