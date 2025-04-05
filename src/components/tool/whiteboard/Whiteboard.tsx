'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { Tldraw } from '@tldraw/tldraw'
import '@tldraw/tldraw/tldraw.css'
import { WhiteboardToolbar } from './WhiteboardToolbar'
// import { Card, CardContent } from '@/components/ui/card'

interface WhiteboardProps {
  className?: string
}

export function Whiteboard({ className = '' }: WhiteboardProps) {
  const [isFullscreen, setIsFullscreen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  
  // 监听全屏状态变化
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement)
    }
    
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
    }
  }, [])
  
  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return
    
    if (!document.fullscreenElement) {
      // 进入全屏
      containerRef.current.requestFullscreen().catch(err => {
        console.error(`全屏错误: ${err.message}`)
      })
    } else {
      // 退出全屏
      document.exitFullscreen().catch(err => {
        console.error(`退出全屏错误: ${err.message}`)
      })
    }
  }, [])

  return (
      <div 
        ref={containerRef}
        className={`whiteboard-container overflow-hidden relative ${isFullscreen ? 'bg-white' : 'h-[calc(100vh-5rem)]'} p-0 ${className}`}
      >
        <Tldraw 
          components={{
            InFrontOfTheCanvas: () => (
              <WhiteboardToolbar isFullscreen={isFullscreen} onToggleFullscreen={toggleFullscreen} />
            ),
          }}
        />
      </div>
  )
} 