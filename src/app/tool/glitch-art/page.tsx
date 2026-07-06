"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { Card } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { 
  Upload, 
  Download, 
  RefreshCw, 
  Zap,
  Image as ImageIcon,
  Check
} from "lucide-react";
import { glitchEffects, GlitchEffect } from "./glitchAttributes";
import { toast } from "sonner";
import Head from "next/head";

interface ActiveEffect {
  id: string;
  intensity: number;
  enabled: boolean;
}

export default function GlitchArtTool() {
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [originalImage, setOriginalImage] = useState<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [globalIntensity, setGlobalIntensity] = useState(100);
  
  // Initialize effects state
  const [effects, setEffects] = useState<ActiveEffect[]>(
    glitchEffects.map(e => ({ id: e.id, intensity: 0, enabled: false }))
  );

  // Load image
  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.onload = () => {
          setOriginalImage(img);
          setImageSrc(event.target?.result as string);
        };
        img.onerror = () => {
          toast.error("图片加载失败，请换一张有效的图片");
        };
        img.src = event.target?.result as string;
      };
      reader.onerror = () => {
        toast.error("读取文件失败，请重试");
      };
      reader.readAsDataURL(file);
    }
  };

  // Apply effects
  const applyEffects = useCallback(() => {
    if (!originalImage || !canvasRef.current) return;
    
    setIsProcessing(true);
    
    // Use requestAnimationFrame to avoid blocking UI
    requestAnimationFrame(() => {
        const canvas = canvasRef.current!;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        // Reset canvas to original image
        canvas.width = originalImage.width;
        canvas.height = originalImage.height;
        ctx.drawImage(originalImage, 0, 0);

        // Apply enabled effects
        const globalMultiplier = globalIntensity / 100;

        effects.forEach(effectState => {
            if (effectState.enabled && effectState.intensity > 0) {
                const effectDef = glitchEffects.find(e => e.id === effectState.id);
                if (effectDef) {
                    // Apply global intensity
                    const finalIntensity = effectState.intensity * globalMultiplier;
                    effectDef.apply(ctx, canvas.width, canvas.height, finalIntensity);
                }
            }
        });
        
        setIsProcessing(false);
    });

  }, [originalImage, effects, globalIntensity]);

  // Initial load
  useEffect(() => {
    if (originalImage) {
        applyEffects();
    }
  }, [originalImage]); // Only run on image load initially

  // Perform render only when explicitly asked (e.g. from onValueCommit)
  // We remove the automatic useEffect for 'effects' to avoid lag during drag

  // Update effect intensity STATE (fast UI update)
  const updateIntensityState = (id: string, val: number[]) => {
      setEffects(prev => prev.map(e => 
          e.id === id ? { ...e, intensity: val[0], enabled: val[0] > 0 } : e
      ));
  };
  
  // Update Global Intensity STATE
  const updateGlobalIntensityState = (val: number[]) => {
      setGlobalIntensity(val[0]);
  };

  // Trigger Render (on drag end)
  const handleCommit = () => {
      applyEffects();
  };

  // Toggle effect (triggers render immediately as it's a single click)
  const toggleEffect = (id: string, checked: boolean) => {
      setEffects(prev => {
          const newState = prev.map(e => 
            e.id === id ? { ...e, enabled: checked } : e
          );
          // We need to trigger render after state update. 
          // Since setState is async, we can't call applyEffects immediately with old state.
          // Using a timeout hack or better, a separate useEffect listening to a trigger count?
          // Actually, for toggle, immediate useEffect is fine, but we removed it.
          // So let's re-add a specific useEffect for enabled state changes or just call applyEffects in a timeout.
          return newState;
      });
      // Defer execution to let state settle (or just force render in next tick)
      setTimeout(() => {
        // We can't rely on 'effects' in closure here if we use the state updater pattern above without refs.
        // But since we are inside the component, let's use a ref or just rely on a separate useEffect
        // that ONLY listens to 'enabled' changes or use a 'triggerRender' state.
        // Simplest: Add a useEffect that listens to [effects] but DEBOUNCED? 
        // No, user wants drag-end.
        // Let's use a trigger state.
      }, 0);
  }
  
  // Re-implementing toggleEffect safely:
  // We will bring back the useEffect but make it check if it should render.
  // Actually, Shadcn slider `onValueCommit` handles the slider part.
  // For Toggles, we want immediate render.
  
  // Solution: 
  // 1. Keep useEffect([effects, globalIntensity]) but add a DEBOUNCE check? 
  //    No, that still lags if we update state rapidly.
  // 2. Separate "UI State" and "Render State"? 
  //    Too complex.
  // 3. Just use the fact that `updateIntensityState` updates state rapidly (for UI slider handle),
  //    and `onValueCommit` calls `applyEffects`.
  //    BUT `applyEffects` needs the LATEST state. The closure might vary.
  //    `applyEffects` has `effects` as dependency, so it is recreated when effects change.
  //    So calling `applyEffects()` from `onValueCommit` works IF `effects` matches what we see.
  
  // Wait, if we utilize `useEffect` with a standard debounce, it solves BOTH problems nicely.
  // User drags -> state updates -> useEffect triggers -> debounce timer resets -> no render.
  // User stops -> timer fires -> render.
  // This is simpler than onValueCommit and covers Toggles too.
  
  useEffect(() => {
      if (!originalImage) return;
      
      const timer = setTimeout(() => {
          applyEffects();
      }, 100); // 100ms debounce
      
      return () => clearTimeout(timer);
  }, [effects, globalIntensity, originalImage, applyEffects]);


  // Download
  const handleDownload = () => {
      if (!canvasRef.current) return;
      const link = document.createElement('a');
      link.download = `glitch-art-${Date.now()}.png`;
      link.href = canvasRef.current.toDataURL('image/png');
      link.click();
  };
  
  // Randomize
  const randomize = () => {
      const newEffects = effects.map(e => ({
          ...e,
          enabled: Math.random() > 0.5,
          intensity: Math.random() > 0.5 ? Math.floor(Math.random() * 80) : 0
      }));
      setEffects(newEffects);
      // Debounce will catch this
  };

  // Reset
  const reset = () => {
      setEffects(prev => prev.map(e => ({
          ...e,
          enabled: false,
          intensity: 0
      })));
  };

  return (
    <div className="mx-auto p-4 lg:p-8 max-w-[1600px]">
      <div className="flex flex-col gap-6">
        
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
                <h1 className="text-3xl font-bold flex items-center gap-3">
                    <Zap className="w-8 h-8 text-purple-600" />
                    Glitch Art 生成器
                </h1>
                <p className="text-muted-foreground mt-1">
                    上传图片，应用多种故障艺术效果，创造独特的视觉风格。
                </p>
            </div>
            
             <div className="flex gap-2">
                <Button variant="outline" onClick={randomize} disabled={!originalImage}>
                    <RefreshCw className="mr-2 h-4 w-4" /> 随机效果
                </Button>
                <Button variant="outline" onClick={reset} disabled={!originalImage}>
                     重置所有
                </Button>
                <Button onClick={handleDownload} disabled={!originalImage}>
                    <Download className="mr-2 h-4 w-4" /> 下载图片
                </Button>
            </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          
          {/* Controls - Left Side */}
          <Card className="lg:col-span-4 p-6 order-2 lg:order-1 h-full lg:h-[calc(100vh-200px)] lg:overflow-y-auto">
             <div className="space-y-6">
                 {!originalImage && (
                     <div className="p-8 border-2 border-dashed border-border rounded-xl text-center">
                         <p className="text-muted-foreground mb-4">请先上传图片以启用控制选项</p>
                     </div>
                 )}
                 
                 {/* Global Intensity */}
                  <div className={`space-y-3 p-4 rounded-lg bg-muted border border-border ${!originalImage ? 'opacity-50 pointer-events-none' : ''}`}>
                     <div className="flex items-center justify-between">
                         <div className="flex items-center gap-2">
                             <Zap className="w-4 h-4 text-orange-500" />
                             <Label className="font-bold">全局强度</Label>
                         </div>
                         <span className="text-xs font-mono w-10 text-right text-muted-foreground">{globalIntensity}%</span>
                     </div>
                     <Slider 
                         value={[globalIntensity]} 
                         max={200} 
                         step={1}
                         onValueChange={updateGlobalIntensityState}
                         disabled={!originalImage}
                         className="py-2"
                     />
                 </div>

                 <div className="border-t my-4"></div>
                 
                 {glitchEffects.map((effect) => {
                     const state = effects.find(e => e.id === effect.id) || { intensity: 0, enabled: false };
                     return (
                         <div key={effect.id} className={`space-y-3 p-4 rounded-lg border transition-colors ${state.enabled ? 'bg-purple-50 dark:bg-purple-950/30 border-purple-200 dark:border-purple-900' : 'bg-card border-border'}`}>
                             <div className="flex items-center justify-between">
                                 <div className="flex items-center gap-2">
                                     <Switch 
                                        checked={state.enabled}
                                        onCheckedChange={(c) => toggleEffect(effect.id, c)}
                                        disabled={!originalImage}
                                     />
                                     <Label className={`font-medium ${!originalImage ? 'text-muted-foreground' : ''}`}>{effect.name}</Label>
                                 </div>
                                 <span className="text-xs font-mono w-8 text-right text-muted-foreground">{state.intensity}</span>
                             </div>
                             
                             <Slider 
                                 value={[state.intensity]} 
                                 max={100} 
                                 step={1}
                                 className={!state.enabled ? "opacity-50" : ""}
                                 onValueChange={(val) => updateIntensityState(effect.id, val)}
                                 disabled={!originalImage}
                             />
                         </div>
                     );
                 })}
             </div>
          </Card>

          {/* Preview - Right Side */}
          <div className="lg:col-span-8 order-1 lg:order-2 sticky top-6">
            <Card className="p-1 min-h-[400px] flex items-center justify-center bg-muted/50 overflow-hidden relative group">
                {!originalImage ? (
                    <div className="text-center p-12">
                         <div className="w-20 h-20 bg-muted rounded-full flex items-center justify-center mx-auto mb-4">
                            <ImageIcon className="w-10 h-10 text-muted-foreground" />
                         </div>
                         <h3 className="text-lg font-medium text-foreground mb-2">选择一张图片开始</h3>
                         <p className="text-muted-foreground mb-6 max-w-sm mx-auto">
                            支持 JPG, PNG 等常见格式。图片处理完全在本地浏览器进行，不会上传到服务器。
                         </p>
                         <div className="relative">
                            <input 
                                type="file" 
                                accept="image/*" 
                                onChange={handleImageUpload}
                                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                            />
                            <Button size="lg" className="pointer-events-none">
                                <Upload className="mr-2 h-5 w-5" /> 上传图片
                            </Button>
                         </div>
                    </div>
                ) : (
                   <div className="relative w-full flex items-center justify-center">
                       {/* Hidden original image for reference */}
                       {/* Canvas for rendering */}
                       <canvas 
                           ref={canvasRef}
                           className="max-w-full max-h-[80vh] shadow-sm object-contain"
                       />
                       
                       {/* 处理中 loading 遮罩(UI-10) */}
                       {isProcessing && (
                           <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/60 backdrop-blur-sm">
                               <div className="flex items-center gap-2 text-sm text-foreground">
                                   <RefreshCw className="h-4 w-4 animate-spin" />
                                   处理中…
                               </div>
                           </div>
                       )}

                       {/* Re-upload overlay */}
                       <div className="absolute top-4 right-4 opacity-0 group-hover:opacity-100 transition-opacity">
                            <div className="relative">
                                <input 
                                    type="file" 
                                    accept="image/*" 
                                    onChange={handleImageUpload}
                                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                />
                                <Button variant="secondary" size="sm" className="pointer-events-none shadow-lg">
                                    <Upload className="mr-2 h-4 w-4" /> 更换图片
                                </Button>
                            </div>
                       </div>
                   </div>
                )}
            </Card>
             <div className="mt-4 text-xs text-muted-foreground text-center flex justify-between px-2">
                <span>提示: 处理高清大图时可能会有轻微延迟</span>
                {originalImage && <span>{originalImage.width} x {originalImage.height} px</span>}
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}
