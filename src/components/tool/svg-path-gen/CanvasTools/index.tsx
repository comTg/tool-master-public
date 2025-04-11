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
} from 'lucide-react'

interface CanvasToolsProps {
  setPathItem: (pathItem: PathItem) => void
}

export default function CanvasTools(props: CanvasToolsProps) {
  const { setPathItem } = props;
  const { paths, setPaths, setActivePointIndex, activePathItem } = useSvgPathContext();
  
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
  
  // 使用本地状态替代Recoil状态
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 800 });
  const [gridSize, setGridSize] = useState(20);
  const [gridEnabled, setGridEnabled] = useState(true);
  const [scale, setScale] = useState(1);
  const [strokeColor, setStrokeColor] = useState('#555');
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [fill, setFill] = useState('none');
  const [canvasPosition, setCanvasPosition] = useState([0, 0]);
  
  const [configs, setConfigs] = useSetState({
    width: canvasSize.width,
    height: canvasSize.height,
    gridSize,
    gridEnabled,
  })

  useEffect(() => {
    setConfigs({
      width: canvasSize.width,
      height: canvasSize.height,
      gridSize,
      gridEnabled,
    })
  }, [canvasSize, gridSize, gridEnabled, setConfigs])

  const [canvasSizeSettingVisible, setCanvasSizeSettingVisible] = useState(false)
  const [helpVisible, setHelpVisible] = useState(false)

  function increaseScale() {
    const newScale = scale + 0.1 > 2 ? 2 : scale + 0.1
    setScale(newScale)
  }
  function reduceScale() {
    const newScale = scale - 0.1 < 0.5 ? 0.5 : scale - 0.1
    setScale(newScale)
  }

  function resetPosition() {
    setCanvasPosition([0, 0])
  }
  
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
  
  return (
    <div className={style.canvasTools}>
      <div className="p-4">
        <div className="flex justify-between mb-4">
          <Button onClick={resetPosition}>重置位置</Button>
          <Button onClick={clearPath}>清除路径</Button>
        </div>
        
        <div className="mb-4">
          {/* <div className="font-medium mb-2">Path String:</div> */}
          {/* <div className="p-2 bg-gray-100 rounded overflow-auto max-h-24"> */}
            {/* <code className="text-xs">{pathString}</code> */}
          {/* </div> */}
          <div className="flex justify-end mt-2">
            <CopyToClipboard text={pathString} onCopy={() => toast.success('已复制到剪贴板')}>
              <Button size="sm" variant="outline">
                <Copy className="h-4 w-4 mr-1" />
                复制
              </Button>
            </CopyToClipboard>
          </div>
        </div>
        
        <div className="flex items-center justify-between mb-4">
          <div>
            <Button size="sm" onClick={reduceScale}><MinusIcon className="h-4 w-4" /></Button>
            <span className="mx-2">{Math.round(scale * 100)}%</span>
            <Button size="sm" onClick={increaseScale}><PlusIcon className="h-4 w-4" /></Button>
          </div>
          <div className="flex items-center">
            <Checkbox 
              checked={gridEnabled}
              onCheckedChange={(checked) => setGridEnabled(!!checked)}
              id="grid-checkbox"
            />
            <label htmlFor="grid-checkbox" className="ml-2 text-sm">网格</label>
          </div>
        </div>
      </div>
    </div>
  )
}