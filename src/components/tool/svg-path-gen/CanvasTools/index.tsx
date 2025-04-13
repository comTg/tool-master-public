import { useState, useEffect, useMemo } from 'react'
import { useSetState } from 'ahooks'
import classNames from 'classnames'
import { saveAs } from 'file-saver'
import { CopyToClipboard } from 'react-copy-to-clipboard'
import { useSvgPathContext } from '@/components/shared/SvgPathContext'
import { PathItem } from '@/components/shared/SvgPathGenTypes'
import style from './index.module.less'

import { ChromePicker } from 'react-color'
import { InputNumber } from '@/components/ui/input-number'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Checkbox } from '@/components/ui/checkbox'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Separator } from '@/components/ui/separator'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Slider } from '@/components/ui/slider'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import {
  MinusIcon,
  PlusIcon,
  Expand,
  DownloadIcon,
  HelpCircleIcon,
  Copy,
  Ban,
  Trash,
  Code,
} from 'lucide-react'

interface CanvasToolsProps {
  setPathItem: (pathItem: PathItem) => void
}

export default function CanvasTools(props: CanvasToolsProps) {
  const { setPathItem } = props;
  const { 
    paths, 
    setPaths, 
    setActivePointIndex, 
    activePathItem,
    canvasSize,
    setCanvasSize,
    gridSize,
    setGridSize,
    gridEnabled,
    setGridEnabled,
    scale,
    setScale,
    canvasPosition,
    setCanvasPosition,
    strokeColor,
    setStrokeColor,
    strokeWidth,
    setStrokeWidth,
    fill,
    setFill
  } = useSvgPathContext();
  
  // 计算pathString (从Recoil selector移植)
  const pathString = useMemo(() => {
    let pathStr = '';
    
    for (const path of paths) {
      for (let i = 0; i < path.points.length; i++) {
        const point = path.points[i]
        if (i === 0) pathStr += 'M '
        else if (point.q) pathStr += `Q ${point.q.x} ${point.q.y} `
        else if (point.c) pathStr += `C ${point.c[0].x} ${point.c[0].y} ${point.c[1].x} ${point.c[1].y} `
        else if (point.a) pathStr += `A ${point.a.rx} ${point.a.ry} ${point.a.rot} ${point.a.laf} ${point.a.sf} `
        else pathStr += 'L '
        pathStr += `${point.x} ${point.y} `
      }

      if (path.closePath) pathStr += 'Z '
    }
    
    return pathStr;
  }, [paths]);
  
  // 设置对话框状态
  const [canvasSizeSettingVisible, setCanvasSizeSettingVisible] = useState(false)
  const [helpVisible, setHelpVisible] = useState(false)
  const [pathDialogVisible, setPathDialogVisible] = useState(false)
  
  // 设置表单临时状态
  const [configs, setConfigs] = useSetState({
    width: canvasSize.width,
    height: canvasSize.height,
    gridSize,
    gridEnabled,
  })

  // 更新配置同步
  useEffect(() => {
    setConfigs({
      width: canvasSize.width,
      height: canvasSize.height,
      gridSize,
      gridEnabled,
    })
  }, [canvasSize, gridSize, gridEnabled, setConfigs])

  // 缩放功能
  function increaseScale() {
    const newScale = scale + 0.1 > 2 ? 2 : scale + 0.1
    setScale(newScale)
  }
  
  function reduceScale() {
    const newScale = scale - 0.1 < 0.5 ? 0.5 : scale - 0.1
    setScale(newScale)
  }

  // 重置位置
  function resetPosition() {
    setCanvasPosition([0, 0])
  }
  
  // 清除路径
  function clearPath() {
    setActivePointIndex([0, 0])
    setPaths([{
      points: [{
        x: 0,
        y: 0,
      }],
      closePath: false,
    }])
  }
  
  // 导出SVG
  function exportSVG() {
    const svg = `<svg 
      viewBox="0 0 ${canvasSize.width} ${canvasSize.height}" 
      width="${canvasSize.width}" 
      height="${canvasSize.height}" 
      xmlns="http://www.w3.org/2000/svg">
      <path d="${pathString}" stroke="${strokeColor}" stroke-width="${strokeWidth}" fill="${fill}" />
    </svg>`;
    
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    saveAs(blob, 'path.svg');
  }
  
  // 复制SVG路径
  function copyPathToClipboard() {
    try {
      // 使用原生clipboard API
      navigator.clipboard.writeText(pathString)
        .then(() => toast.success('已复制到剪贴板'))
        .catch(err => {
          console.error('无法复制: ', err);
          // 如果复制失败，显示对话框
          setPathDialogVisible(true);
        });
    } catch (err) {
      console.error('复制API不可用: ', err);
      // 显示包含路径的对话框，让用户手动复制
      setPathDialogVisible(true);
    }
  }
  
  // 渲染路径设置控制
  const StrokePopover = () => (
    <div>
      <div className="flex items-center space-x-2 mb-4">
        <Checkbox
          id="close-path-checkbox"
          checked={activePathItem?.closePath || false}
          onCheckedChange={(checked) => {
            if (activePathItem) {
              setPathItem({ ...activePathItem, closePath: !!checked })
            }
          }}
        />
        <label htmlFor="close-path-checkbox" className="text-sm font-medium">
          自动闭合路径
        </label>
      </div>
      <Separator className="my-2" />
      <Slider
        min={1}
        max={12}
        value={[strokeWidth]}
        onValueChange={(value) => setStrokeWidth(value[0])}
        className="my-4"
      />
      <Separator className="my-2" />
      <ChromePicker 
        className={style.colorPicker} 
        color={strokeColor}
        onChangeComplete={(color: { hex: string }) => setStrokeColor(color.hex)}
      />
    </div>
  )
  
  // 填充设置控制
  const FillPopover = () => (
    <div>
      <div className="flex items-center space-x-2 mb-4">
        <Checkbox
          id="fill-checkbox"
          checked={fill !== 'none'}
          onCheckedChange={(checked) => {
            setFill(checked ? strokeColor : 'none')
          }}
        />
        <label htmlFor="fill-checkbox" className="text-sm font-medium">
          开启填充
        </label>
      </div>
      <Separator className="my-2" />
      <ChromePicker 
        className={style.colorPicker} 
        color={fill === 'none' ? '#fff' : fill}
        onChangeComplete={(color: { hex: string }) => {
          if (fill !== 'none') setFill(color.hex)
        }}
        disableAlpha={true}
      />
    </div>
  )
  
  return (
    <div className={style.canvasTools}>
      <TooltipProvider>
        <div className="flex items-center justify-between p-4">
          <div className="flex items-center space-x-2">
            <Button size="sm" onClick={reduceScale}><MinusIcon className="h-4 w-4" /></Button>
            <span>{Math.round(scale * 100)}%</span>
            <Button size="sm" onClick={increaseScale}><PlusIcon className="h-4 w-4" /></Button>
            
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="sm" variant="outline" onClick={resetPosition}>
                  <Expand className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>重置位置</TooltipContent>
            </Tooltip>
            
            <Separator orientation="vertical" className="h-6 mx-2" />
            
            <Tooltip>
              <TooltipTrigger asChild>
                <Button 
                  size="sm" 
                  variant="outline"
                  onClick={() => setCanvasSizeSettingVisible(true)}
                >
                  {canvasSize.width} × {canvasSize.height}
                </Button>
              </TooltipTrigger>
              <TooltipContent>画布尺寸</TooltipContent>
            </Tooltip>
            
            <div className="flex items-center space-x-1">
              <Checkbox 
                id="grid-enabled"
                checked={gridEnabled}
                onCheckedChange={(checked) => setGridEnabled(!!checked)}
              />
              <label htmlFor="grid-enabled" className="text-sm">网格</label>
            </div>
          </div>
          
          <div className="flex items-center space-x-2">
            <Popover>
              <PopoverTrigger asChild>
                <Button size="sm" variant="outline">
                  路径样式
                </Button>
              </PopoverTrigger>
              <PopoverContent>
                <StrokePopover />
              </PopoverContent>
            </Popover>
            
            <Popover>
              <PopoverTrigger asChild>
                <Button size="sm" variant="outline">
                  填充样式
                </Button>
              </PopoverTrigger>
              <PopoverContent>
                <FillPopover />
              </PopoverContent>
            </Popover>
            
            <Separator orientation="vertical" className="h-6 mx-2" />
            
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="sm" variant="outline" onClick={clearPath}>
                  <Trash className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>清除路径</TooltipContent>
            </Tooltip>
            
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="sm" variant="outline" onClick={copyPathToClipboard}>
                  <Copy className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>复制SVG路径</TooltipContent>
            </Tooltip>
            
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="sm" variant="outline" onClick={() => setPathDialogVisible(true)}>
                  <Code className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>查看SVG路径代码</TooltipContent>
            </Tooltip>
            
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="sm" variant="outline" onClick={exportSVG}>
                  <DownloadIcon className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>导出SVG</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </TooltipProvider>
      
      <Dialog open={canvasSizeSettingVisible} onOpenChange={setCanvasSizeSettingVisible}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>画布设置</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-2">
                <label htmlFor="canvas-width" className="text-sm">宽度:</label>
                <InputNumber
                  id="canvas-width"
                  min={100}
                  max={2000}
                  value={configs.width}
                  onChange={value => setConfigs({ width: value as number })}
                />
              </div>
              <div className="flex items-center space-x-2">
                <label htmlFor="canvas-height" className="text-sm">高度:</label>
                <InputNumber
                  id="canvas-height"
                  min={100}
                  max={2000}
                  value={configs.height}
                  onChange={value => setConfigs({ height: value as number })}
                />
              </div>
            </div>
            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-2">
                <label htmlFor="grid-size" className="text-sm">网格大小:</label>
                <InputNumber
                  id="grid-size"
                  min={5}
                  max={100}
                  value={configs.gridSize}
                  onChange={value => setConfigs({ gridSize: value as number })}
                />
              </div>
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="grid-enabled-setting"
                  checked={configs.gridEnabled}
                  onCheckedChange={(checked) => setConfigs({ gridEnabled: !!checked })}
                />
                <label htmlFor="grid-enabled-setting" className="text-sm">启用网格</label>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCanvasSizeSettingVisible(false)}>
              取消
            </Button>
            <Button onClick={() => {
              setCanvasSize({ width: configs.width, height: configs.height });
              setGridSize(configs.gridSize);
              setGridEnabled(configs.gridEnabled);
              setCanvasSizeSettingVisible(false);
            }}>
              应用
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      
      <Dialog open={pathDialogVisible} onOpenChange={setPathDialogVisible}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>SVG路径</DialogTitle>
          </DialogHeader>
          <div className="p-4 bg-gray-100 rounded-md overflow-auto max-h-[200px]">
            <pre className="text-xs whitespace-pre-wrap break-all">{pathString}</pre>
          </div>
          <DialogFooter>
            <CopyToClipboard text={pathString} onCopy={() => {
              toast.success('已复制到剪贴板'); 
              setPathDialogVisible(false);
            }}>
              <Button>复制</Button>
            </CopyToClipboard>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      
      <Dialog open={helpVisible} onOpenChange={setHelpVisible}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>帮助</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <p>双击画布：添加点</p>
            <p>Ctrl + 双击：添加新路径</p>
            <p>空格 + 拖拽：移动视图</p>
            <p>删除键：删除当前选中的点</p>
            <p>右键菜单：添加各种类型的点</p>
          </div>
        </DialogContent>
      </Dialog>
      
    </div>
  )
}