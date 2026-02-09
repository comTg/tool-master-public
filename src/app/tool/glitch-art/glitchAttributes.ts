
export interface GlitchEffect {
  id: string;
  name: string;
  apply: (ctx: CanvasRenderingContext2D, width: number, height: number, intensity: number) => void;
  maxIntensity: number;
}

export const glitchEffects: GlitchEffect[] = [
  {
    id: "rgb-shift",
    name: "RGB通道偏移",
    maxIntensity: 50,
    apply: (ctx, width, height, intensity) => {
      if (intensity === 0) return;
      const imageData = ctx.getImageData(0, 0, width, height);
      const data = imageData.data;
      const offset = Math.floor(intensity);
      
      const tempData = new Uint8ClampedArray(data);

      for (let i = 0; i < data.length; i += 4) {
        // Red channel shift (left)
        const rIndex = i - offset * 4;
        if (rIndex >= 0 && rIndex < data.length) {
            data[i] = tempData[rIndex]; 
        }

        // Blue channel shift (right)
        const bIndex = i + offset * 4;
        if (bIndex >= 0 && bIndex < data.length) {
            data[i + 2] = tempData[bIndex + 2];
        }
      }
      ctx.putImageData(imageData, 0, 0);
    }
  },
  {
    id: "scanlines",
    name: "扫描线",
    maxIntensity: 10,
    apply: (ctx, width, height, intensity) => {
       if (intensity === 0) return;
       const spacing = Math.max(2, 12 - intensity); // Higher intensity = tighter spacing
       
       ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
       for (let y = 0; y < height; y += spacing) {
         ctx.fillRect(0, y, width, 1);
       }
    }
  },
  {
      id: "block-shift",
      name: "块移位",
      maxIntensity: 100,
      apply: (ctx, width, height, intensity) => {
          if (intensity === 0) return;
          const numBlocks = Math.floor(intensity / 2);
          
          for (let i = 0; i < numBlocks; i++) {
              const x = Math.random() * width;
              const y = Math.random() * height;
              const w = Math.random() * (width / 4) + 20;
              const h = Math.random() * (height / 10) + 5;
              const offsetX = (Math.random() - 0.5) * intensity * 2;
              
              try {
                  const block = ctx.getImageData(x, y, w, h);
                  ctx.putImageData(block, x + offsetX, y);
              } catch (e) {
                  // Ignore out of bounds
              }
          }
      }
  },
  {
      id: "noise",
      name: "噪声",
      maxIntensity: 100,
      apply: (ctx, width, height, intensity) => {
          if (intensity === 0) return;
          const imageData = ctx.getImageData(0, 0, width, height);
          const data = imageData.data;
          const amount = intensity * 2.55;

          for (let i = 0; i < data.length; i += 4) {
              const rand = (Math.random() - 0.5) * amount;
              data[i] = Math.min(255, Math.max(0, data[i] + rand));
              data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + rand));
              data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + rand));
          }
           ctx.putImageData(imageData, 0, 0);
      }
  },
  {
      id: "compression",
      name: "压缩伪影",
      maxIntensity: 0.9,
      apply: (ctx, width, height, intensity) => {
           // Simulate JPEG compression by scaling down and up with poor quality
           // Note: Actual JPEG compression simulation in canvas is tricky. 
           // We can simulate pixelation/blockiness.
           
           if (intensity === 0) return;
           const quality = 1 - (intensity / 100) * 0.95; // 1 to 0.05
           const scale = Math.max(0.01, quality);
           
           const offCanvas = document.createElement('canvas');
           offCanvas.width = Math.floor(width * scale);
           offCanvas.height = Math.floor(height * scale);
           const offCtx = offCanvas.getContext('2d');
           if (!offCtx) return;

           offCtx.drawImage(ctx.canvas, 0, 0, offCanvas.width, offCanvas.height);
           
           // Disable smoothing for blocky look
           ctx.imageSmoothingEnabled = false;
           ctx.drawImage(offCanvas, 0, 0, width, height);
           ctx.imageSmoothingEnabled = true;

      }
  },
  {
      id: "wave",
      name: "波形位移",
      maxIntensity: 50,
      apply: (ctx, width, height, intensity) => {
          if (intensity === 0) return;
          const imageData = ctx.getImageData(0, 0, width, height);
          const data = imageData.data;
          const temp = new Uint8ClampedArray(data);
          
          const amplitude = intensity;
          const frequency = 0.05;

          for (let y = 0; y < height; y++) {
             const xOffset = Math.floor(Math.sin(y * frequency) * amplitude);
             
             for (let x = 0; x < width; x++) {
                 const newX = x + xOffset;
                 
                 if (newX >= 0 && newX < width) {
                    const targetIndex = (y * width + x) * 4;
                    const sourceIndex = (y * width + newX) * 4;
                    
                    data[targetIndex] = temp[sourceIndex];
                    data[targetIndex + 1] = temp[sourceIndex + 1];
                    data[targetIndex + 2] = temp[sourceIndex + 2];
                    data[targetIndex + 3] = temp[sourceIndex + 3];
                 }
             }
          }
          ctx.putImageData(imageData, 0, 0);
      }
  },
  {
      id: "pixel-sort",
      name: "像素排序",
      maxIntensity: 100,
      apply: (ctx, width, height, intensity) => {
          if (intensity === 0) return;
          const imageData = ctx.getImageData(0, 0, width, height);
          const data = imageData.data;
          
          // Only sort random rows based on intensity
          const threshold = 100 - intensity; 
          
          for (let y = 0; y < height; y++) {
              if (Math.random() * 100 > threshold) {
                  const rowStart = y * width * 4;
                  const rowEnd = rowStart + width * 4;
                  const row = [];
                  
                  for (let i = rowStart; i < rowEnd; i+=4) {
                      row.push({
                          r: data[i],
                          g: data[i+1],
                          b: data[i+2],
                          a: data[i+3],
                          brightness: data[i] + data[i+1] + data[i+2]
                      });
                  }
                  
                  row.sort((a, b) => a.brightness - b.brightness);
                  
                  let k = 0;
                  for (let i = rowStart; i < rowEnd; i+=4) {
                      data[i] = row[k].r;
                      data[i+1] = row[k].g;
                      data[i+2] = row[k].b;
                      data[i+3] = row[k].a;
                      k++;
                  }
              }
          }
          ctx.putImageData(imageData, 0, 0);
      }
  },
   {
      id: "channel-shake",
      name: "通道颤动",
      maxIntensity: 20,
      apply: (ctx, width, height, intensity) => {
          if (intensity === 0) return;
          const imageData = ctx.getImageData(0, 0, width, height);
          const data = imageData.data;
          const copy = new Uint8ClampedArray(data);
          
          const shakeR = Math.floor((Math.random() - 0.5) * intensity);
          const shakeG = Math.floor((Math.random() - 0.5) * intensity);
          const shakeB = Math.floor((Math.random() - 0.5) * intensity);

          for (let i = 0; i < data.length; i += 4) {
              // R
              const idxR = i + shakeR * 4; 
              if (idxR >= 0 && idxR < data.length) data[i] = copy[idxR];
              
              // G
              const idxG = i + 1 + shakeG * 4; 
              if (idxG >= 0 && idxG < data.length) data[i+1] = copy[idxG];
              
              // B
              const idxB = i + 2 + shakeB * 4; 
              if (idxB >= 0 && idxB < data.length) data[i+2] = copy[idxB];
          }
          ctx.putImageData(imageData, 0, 0);
      }
   },
   {
       id: "row-tearing",
       name: "行撕裂",
       maxIntensity: 100,
       apply: (ctx, width, height, intensity) => {
           if (intensity === 0) return;
           
           const numTears = Math.floor(intensity / 5);
           
           for (let i=0; i<numTears; i++) {
               const y = Math.floor(Math.random() * height);
               const h = Math.floor(Math.random() * 10) + 1;
               const offset = (Math.random() - 0.5) * width * 0.5;
               
               if (y + h < height) {
                   try {
                     const strip = ctx.getImageData(0, y, width, h);
                     ctx.putImageData(strip, offset, y);
                   } catch (e) {}
               }
           }
       }
   },
   {
       id: "color-quantization",
       name: "色彩量化",
       maxIntensity: 255,
       apply: (ctx, width, height, intensity) => {
           if (intensity === 0) return;
           const levels = Math.max(1, 255 - intensity * 2); // Less levels = more effect
           const factor = 255 / levels;
           
           const imageData = ctx.getImageData(0, 0, width, height);
           const data = imageData.data;
           
           for (let i=0; i<data.length; i+=4) {
               data[i] = Math.floor(data[i] / factor) * factor;
               data[i+1] = Math.floor(data[i+1] / factor) * factor;
               data[i+2] = Math.floor(data[i+2] / factor) * factor;
           }
           ctx.putImageData(imageData, 0, 0);
       }
   },
   {
       id: "bit-downsample",
       name: "比特降采样",
       maxIntensity: 8,
       apply: (ctx, width, height, intensity) => {
           if (intensity === 0) return;
           const bits = Math.max(1, 8 - Math.floor(intensity / 12.5)); // Map 0-100 to 8-1 bits. 
           // Actually simpler: intensity usually 0-100. 
           // Let's interpret intensity as "bits to remove".
           const bitsToRemove = Math.floor((intensity / 100) * 7); // Remove 0-7 bits
           
           const mask = 0xFF << bitsToRemove;
           
           const imageData = ctx.getImageData(0, 0, width, height);
           const data = imageData.data;
           
           for (let i=0; i<data.length; i+=4) {
               data[i] = data[i] & mask;
               data[i+1] = data[i+1] & mask;
               data[i+2] = data[i+2] & mask; 
           }
           ctx.putImageData(imageData, 0, 0);
       }
   }
];
