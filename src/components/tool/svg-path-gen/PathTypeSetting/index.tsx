import { useMemo, useState } from 'react'
import { useSvgPathContext } from '@/components/shared/SvgPathContext'
import { PathItem, PointItem } from '@/components/shared/SvgPathGenTypes'
import style from './index.module.less'

import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { InputNumber } from '@/components/ui/input-number'
import { Separator } from '@/components/ui/separator'
import { Checkbox } from '@/components/ui/checkbox'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Label } from '@/components/ui/label'

interface PathTypeSettingProps {
  setPathItem: (pathItem: PathItem) => void
  inputPointPosition: (type: 'x' | 'y', value: number) => void
  inputQuadraticPosition: (type: 'x' | 'y', value: number) => void
  inputCubicPosition: (type: 'x' | 'y', value: number, anchor: 0 | 1) => void
  inputArcParam: (key: 'rx' | 'ry' | 'rot' | 'laf' | 'sf', value: number) => void
}

export default function PathTypeSetting(props: PathTypeSettingProps) {
  const { activePointIndex, activePathItem, activePointItem } = useSvgPathContext();

  const {
    setPathItem,
    inputPointPosition,
    inputQuadraticPosition,
    inputCubicPosition,
    inputArcParam,
  } = props

  const [open, setOpen] = useState(false)

  const activePathType = useMemo(() => {
    if (!activePointItem) return 'l';
    if (activePointItem.q) return 'q'
    if (activePointItem.c) return 'c'
    if (activePointItem.a) return 'a'
    return 'l'
  }, [activePointItem])

  function setPathType(type: string) {
    if (!activePathItem || activePointIndex[1] === 0) return;

    const index = activePointIndex[1]
    
    const newPoints: PointItem[] = JSON.parse(JSON.stringify(activePathItem.points))
    if (type === 'l') {
      newPoints[index] = {
        x: newPoints[index].x,
        y: newPoints[index].y,
      }
    }
    else if (type === 'q') {
      newPoints[index] = {
        x: newPoints[index].x,
        y: newPoints[index].y,
        q: {
          x: (newPoints[index].x + newPoints[index - 1].x) / 2,
          y: (newPoints[index].y + newPoints[index - 1].y) / 2,
        },
      }
    }
    else if (type === 'c') {
      newPoints[index] = {
        x: newPoints[index].x,
        y: newPoints[index].y,
        c: [{
          x: (newPoints[index].x + newPoints[index - 1].x - 50) / 2,
          y: (newPoints[index].y + newPoints[index - 1].y) / 2,
        },
        {
          x: (newPoints[index].x + newPoints[index - 1].x + 50) / 2,
          y: (newPoints[index].y + newPoints[index - 1].y) / 2,
        }],
      }
    }
    else if (type === 'a') {
      newPoints[index] = {
        x: newPoints[index].x,
        y: newPoints[index].y,
        a: {
          rx: 50,
          ry: 50,
          rot: 0,
          laf: 1,
          sf: 1,
        },
      }
    }
    setPathItem({ ...activePathItem, points: newPoints })
  }

  // 渲染空白或显示内容
  if (!activePointItem) {
    return <div className={style.pathTypeSetting}>未选中点</div>;
  }

  return (
    <div className={style.pathTypeSetting}>
      <div className={style.radio}>
        <RadioGroup 
          value={activePathType} 
          disabled={activePointIndex[1] === 0}
          onValueChange={setPathType}
          className="flex items-center"
        >
          <div className="flex items-center mr-2">
            <RadioGroupItem value="l" id="l" />
            <Label htmlFor="l" className="ml-1">直线</Label>
          </div>
          <div className="flex items-center mr-2">
            <RadioGroupItem value="q" id="q" />
            <Label htmlFor="q" className="ml-1">二次贝塞尔曲线</Label>
          </div>
          <div className="flex items-center mr-2">
            <RadioGroupItem value="c" id="c" />
            <Label htmlFor="c" className="ml-1">三次贝塞尔曲线</Label>
          </div>
          <div className="flex items-center">
            <RadioGroupItem value="a" id="a" />
            <Label htmlFor="a" className="ml-1">弧线</Label>
          </div>
        </RadioGroup>

        <Separator orientation="vertical" className="h-4 mx-2" />

        <div className={style.toggle} onClick={() => setOpen(!open)}>
          { open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" /> }
        </div>
      </div>

      {
        open ? (
          <div className={style.configs}>
            <div className={style.configsLine}>
              <div className={style.configItem}>
                <div className={style.configLabel}>X：</div>
                <InputNumber 
                  className={style.inputNumber} 
                  value={activePointItem.x} 
                  onChange={value => inputPointPosition('x', value as number)} 
                />
              </div>
              <div className={style.configItem}>
                <div className={style.configLabel}>Y：</div>
                <InputNumber 
                  className={style.inputNumber} 
                  value={activePointItem.y} 
                  onChange={value => inputPointPosition('y', value as number)} 
                />
              </div>
            </div>

            {
              activePointItem.q ? (
                <div className={style.configsLine}>
                  <div className={style.configItem}>
                    <div className={style.configLabel}>cX：</div>
                    <InputNumber 
                      className={style.inputNumber} 
                      value={activePointItem.q.x} 
                      onChange={value => inputQuadraticPosition('x', value as number)} 
                    />
                  </div>
                  <div className={style.configItem}>
                    <div className={style.configLabel}>cY：</div>
                    <InputNumber 
                      className={style.inputNumber} 
                      value={activePointItem.q.y} 
                      onChange={value => inputQuadraticPosition('y', value as number)} 
                    />
                  </div>
                </div>
              ): null
            }

            {
              activePointItem.c ? (
                <div className={style.configsLine}>
                  <div className={style.configItem}>
                    <div className={style.configLabel}>c1X：</div>
                    <InputNumber 
                      className={style.inputNumber} 
                      value={activePointItem.c[0].x} 
                      onChange={value => inputCubicPosition('x', value as number, 0)} 
                    />
                  </div>
                  <div className={style.configItem}>
                    <div className={style.configLabel}>c1Y：</div>
                    <InputNumber 
                      className={style.inputNumber} 
                      value={activePointItem.c[0].y} 
                      onChange={value => inputCubicPosition('y', value as number, 0)} 
                    />
                  </div>
                  <div className={style.configItem}>
                    <div className={style.configLabel}>c2X：</div>
                    <InputNumber 
                      className={style.inputNumber} 
                      value={activePointItem.c[1].x} 
                      onChange={value => inputCubicPosition('x', value as number, 1)} 
                    />
                  </div>
                  <div className={style.configItem}>
                    <div className={style.configLabel}>c2Y：</div>
                    <InputNumber 
                      className={style.inputNumber} 
                      value={activePointItem.c[1].y} 
                      onChange={value => inputCubicPosition('y', value as number, 1)} 
                    />
                  </div>
                </div>
              ) : null
            }

            {
              activePointItem.a ? (
                <div className={style.configsLine}>
                  <div className={style.configItem}>
                    <div className={style.configLabel}>rX：</div>
                    <InputNumber 
                      className={style.inputNumber} 
                      value={activePointItem.a.rx} 
                      onChange={value => inputArcParam('rx', value as number)} 
                    />
                  </div>
                  <div className={style.configItem}>
                    <div className={style.configLabel}>rY：</div>
                    <InputNumber 
                      className={style.inputNumber} 
                      value={activePointItem.a.ry} 
                      onChange={value => inputArcParam('ry', value as number)} 
                    />
                  </div>
                  <div className={style.configItem}>
                    <div className={style.configLabel}>rot：</div>
                    <InputNumber 
                      className={style.inputNumber} 
                      value={activePointItem.a.rot} 
                      onChange={value => inputArcParam('rot', value as number)} 
                    />
                  </div>
                  <div className={style.configItem}>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="laf-checkbox"
                        checked={activePointItem.a.laf === 1}
                        onCheckedChange={(checked) => inputArcParam('laf', checked ? 1 : 0)}
                      />
                      <Label htmlFor="laf-checkbox">laf</Label>
                    </div>
                  </div>
                  <div className={style.configItem}>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="sf-checkbox"
                        checked={activePointItem.a.sf === 1}
                        onCheckedChange={(checked) => inputArcParam('sf', checked ? 1 : 0)}
                      />
                      <Label htmlFor="sf-checkbox">sf</Label>
                    </div>
                  </div>
                </div>
              ) : null
            }
          </div>
        ) : null
      }
    </div>
  )
}
