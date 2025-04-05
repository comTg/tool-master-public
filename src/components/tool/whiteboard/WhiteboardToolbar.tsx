'use client'

import { useCallback } from 'react'
import { useEditor } from '@tldraw/tldraw'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Separator } from '@/components/ui/separator'

interface WhiteboardToolbarProps {
  isFullscreen: boolean
  onToggleFullscreen: () => void
}

export function WhiteboardToolbar({ isFullscreen, onToggleFullscreen }: WhiteboardToolbarProps) {
  const editor = useEditor()

  const clearCanvas = useCallback(() => {
    if (!editor) return
    
    try {
      // 选中所有图形并删除
      editor.selectAll()
      const ids = editor.getSelectedShapeIds()
      if (ids.length > 0) {
        editor.deleteShapes(ids)
      }
    } catch (error) {
      console.error('清除画布失败:', error)
    }
  }, [editor])

  const undoAction = useCallback(() => {
    if (!editor) return
    try {
      editor.undo()
    } catch (error) {
      console.error('撤销失败:', error)
    }
  }, [editor])

  const redoAction = useCallback(() => {
    if (!editor) return
    try {
      editor.redo()
    } catch (error) {
      console.error('重做失败:', error)
    }
  }, [editor])

  const exportAsSVG = useCallback(async () => {
    if (!editor) return
    try {
      // 获取SVG并导出
      const svg = await editor.getSvg(editor.getSelectedShapeIds())
      if (svg) {
        // 创建一个下载链接
        const blob = new Blob([svg.outerHTML], { type: 'image/svg+xml' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `白板_${new Date().toISOString().slice(0, 10)}.svg`
        a.click()
        URL.revokeObjectURL(url)
      }
    } catch (error) {
      console.error('导出失败:', error)
    }
  }, [editor])

  return (
    <TooltipProvider delayDuration={300}>
      <div className="absolute top-2 right-45 z-[9999] flex items-center gap-1 rounded-lg bg-white/90 p-1 shadow-md">
        <ToolbarButton 
          tooltip="撤销" 
          onClick={undoAction}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 14 4 9l5-5"/>
            <path d="M4 9h10c4 0 7 3 7 7v0c0 4-3 7-7 7H7"/>
          </svg>
        </ToolbarButton>
        
        <ToolbarButton 
          tooltip="重做" 
          onClick={redoAction}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m15 14 5-5-5-5"/>
            <path d="M20 9H10C6 9 3 12 3 16v0c0 4 3 7 7 7h7"/>
          </svg>
        </ToolbarButton>
        
        <Separator orientation="vertical" className="mx-1 h-6" />
        
        <ToolbarButton tooltip="清空画布" onClick={clearCanvas}>
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 6h18"/>
            <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/>
            <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>
          </svg>
        </ToolbarButton>
        
        <Separator orientation="vertical" className="mx-1 h-6" />
        
        <ToolbarButton tooltip="导出SVG" onClick={exportAsSVG}>
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/>
            <line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
        </ToolbarButton>
        
        <Separator orientation="vertical" className="mx-1 h-6" />
        
        <ToolbarButton 
          tooltip={isFullscreen ? "退出全屏" : "全屏显示"} 
          onClick={onToggleFullscreen}
        >
          {isFullscreen ? (
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 3v3a2 2 0 0 1-2 2H3"/>
              <path d="M21 8h-3a2 2 0 0 1-2-2V3"/>
              <path d="M3 16h3a2 2 0 0 1 2 2v3"/>
              <path d="M16 21v-3a2 2 0 0 1 2-2h3"/>
            </svg>
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 3 21 3 21 9"/>
              <polyline points="9 21 3 21 3 15"/>
              <line x1="21" y1="3" x2="14" y2="10"/>
              <line x1="3" y1="21" x2="10" y2="14"/>
            </svg>
          )}
        </ToolbarButton>
      </div>
    </TooltipProvider>
  )
}

interface ToolbarButtonProps {
  tooltip: string
  onClick: () => void
  children: React.ReactNode
  disabled?: boolean
}

function ToolbarButton({ tooltip, onClick, children, disabled = false }: ToolbarButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button 
          variant="ghost" 
          size="icon" 
          onClick={onClick} 
          disabled={disabled}
          className="h-8 w-8 cursor-pointer rounded p-1 text-gray-700 hover:bg-gray-100 disabled:opacity-30"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <p>{tooltip}</p>
      </TooltipContent>
    </Tooltip>
  )
} 