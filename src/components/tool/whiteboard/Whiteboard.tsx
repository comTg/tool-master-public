'use client'

import { useState, useCallback } from 'react'
import { Tldraw } from '@tldraw/tldraw'
import '@tldraw/tldraw/tldraw.css'
import { WhiteboardToolbar } from './WhiteboardToolbar'
// import { Card, CardContent } from '@/components/ui/card'

interface WhiteboardProps {
  className?: string
}

export function Whiteboard({ className = '' }: WhiteboardProps) {
  const [isFullscreen, setIsFullscreen] = useState(false)
  
  const toggleFullscreen = useCallback(() => {
    setIsFullscreen(!isFullscreen)
  }, [isFullscreen])

  return (
    // <Card className={`whiteboard-container overflow-hidden border ${isFullscreen ? 'fixed inset-0 z-50 rounded-none' : 'h-[calc(100vh-6rem)]'} ${className}`}>
      <div className={`whiteboard-container overflow-hidden relative ${isFullscreen ? 'fixed inset-0 z-50 rounded-none' : 'h-[calc(100vh-4rem)]'} p-0 ${className}`}>
        <Tldraw 
          components={{
            InFrontOfTheCanvas: () => (
              <WhiteboardToolbar isFullscreen={isFullscreen} onToggleFullscreen={toggleFullscreen} />
            ),
          }}
        />
      </div>
    // </Card>
  )
} 