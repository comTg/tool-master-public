'use client'

import { 
  useState, 
  useRef, 
  useEffect, 
} from 'react'
import { cn } from '@/lib/utils'

interface PageCursorProps {
  hideCursorSelector?: string | string[]
}

export function PageCursor({ 
  hideCursorSelector = '.hide-page-cursor' 
}: PageCursorProps) {
  const cursor = useRef<HTMLDivElement>(null)
  const [cursorType, setCursorType] = useState('auto')
  const [cursorState, setCursorState] = useState('')
  
  let animationFrameId = useRef<number>(0)

  useEffect(() => {
    const onMousemove = (event: MouseEvent) => {
      if (!cursor.current) return
      
      cancelAnimationFrame(animationFrameId.current)
      
      const { clientX, clientY } = event
      const target = event.target as HTMLElement
      
      animationFrameId.current = requestAnimationFrame(() => {
        cursor.current!.style.transform = `translate3d(${clientX}px, ${clientY}px, 0)`
        setCursorType(getComputedStyle(target)?.cursor || 'auto')
        
        const hideCursorSelectorList = Array.isArray(hideCursorSelector)
          ? hideCursorSelector
          : [hideCursorSelector]
        const hideCursor = hideCursorSelectorList.some(item => target.closest(item) !== null)
        
        cursor.current!.style.opacity = hideCursor ? '0' : '1'
        cursor.current!.style.transition = hideCursor ? '0.2s ease-out' : '0.125s ease-out'
      })
    }
    
    const onMousedown = () => {
      setCursorState('pressed')
    }
    
    const onMouseup = () => {
      setCursorState('')
    }
    
    const onMouseenter = () => {
      cancelAnimationFrame(animationFrameId.current)
      
      requestAnimationFrame(() => {
        if (cursor.current) {
          cursor.current.style.transition = 'none'
          cursor.current.style.opacity = '1'
        }
      })
    }
    
    const onMouseleave = () => {
      cancelAnimationFrame(animationFrameId.current)
      
      requestAnimationFrame(() => {
        if (cursor.current) {
          cursor.current.style.opacity = '0'
        }
      })
    }
    
    document.addEventListener('mousemove', onMousemove)
    document.addEventListener('mousedown', onMousedown)
    document.addEventListener('mouseup', onMouseup)
    document.addEventListener('mouseleave', onMouseleave)
    document.addEventListener('mouseenter', onMouseenter)
    
    return () => {
      document.removeEventListener('mousemove', onMousemove)
      document.removeEventListener('mousedown', onMousedown)
      document.removeEventListener('mouseup', onMouseup)
      document.removeEventListener('mouseleave', onMouseleave)
      document.removeEventListener('mouseenter', onMouseenter)
      cancelAnimationFrame(animationFrameId.current)
    }
  }, [hideCursorSelector])
  
  return (
    <div
      ref={cursor}
      className={cn(
        'page-cursor',
        cursorType,
        cursorState
      )}
    />
  )
}
