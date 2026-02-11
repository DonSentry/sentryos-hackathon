'use client'

import { useState, useCallback, createContext, useContext, ReactNode } from 'react'
import { WindowState } from './types'
import * as Sentry from '@sentry/nextjs'

interface WindowManagerContextType {
  windows: WindowState[]
  openWindow: (window: Omit<WindowState, 'zIndex' | 'isFocused'>) => void
  closeWindow: (id: string) => void
  minimizeWindow: (id: string) => void
  maximizeWindow: (id: string) => void
  restoreWindow: (id: string) => void
  focusWindow: (id: string) => void
  updateWindowPosition: (id: string, x: number, y: number) => void
  updateWindowSize: (id: string, width: number, height: number) => void
  topZIndex: number
}

const WindowManagerContext = createContext<WindowManagerContextType | null>(null)

export function useWindowManager() {
  const context = useContext(WindowManagerContext)
  if (!context) {
    throw new Error('useWindowManager must be used within WindowManagerProvider')
  }
  return context
}

export function WindowManagerProvider({ children }: { children: ReactNode }) {
  const [windows, setWindows] = useState<WindowState[]>([])
  const [topZIndex, setTopZIndex] = useState(100)

  const openWindow = useCallback((window: Omit<WindowState, 'zIndex' | 'isFocused'>) => {
    Sentry.logger.info('window.open', {
      windowId: window.id,
      windowTitle: window.title,
      appType: window.appType,
    })

    Sentry.metrics.increment('window.open', 1, {
      tags: { appType: window.appType },
    })

    setTopZIndex(currentZ => {
      const newZ = currentZ + 1
      setWindows(prev => {
        const existing = prev.find(w => w.id === window.id)
        if (existing) {
          if (existing.isMinimized) {
            Sentry.logger.debug('window.restored_from_taskbar', {
              windowId: window.id,
            })

            return prev.map(w =>
              w.id === window.id
                ? { ...w, isMinimized: false, isFocused: true, zIndex: newZ }
                : { ...w, isFocused: false }
            )
          }
          Sentry.logger.debug('window.focused', {
            windowId: window.id,
          })

          return prev.map(w =>
            w.id === window.id
              ? { ...w, isFocused: true, zIndex: newZ }
              : { ...w, isFocused: false }
          )
        }

        Sentry.metrics.gauge('window.count', prev.length + 1)

        return [
          ...prev.map(w => ({ ...w, isFocused: false })),
          { ...window, zIndex: newZ, isFocused: true }
        ]
      })
      return newZ
    })
  }, [])

  const closeWindow = useCallback((id: string) => {
    const window = windows.find(w => w.id === id)

    Sentry.logger.info('window.close', {
      windowId: id,
      windowTitle: window?.title,
      appType: window?.appType,
    })

    Sentry.metrics.increment('window.close', 1, {
      tags: { appType: window?.appType || 'unknown' },
    })

    setWindows(prev => {
      const newWindows = prev.filter(w => w.id !== id)
      Sentry.metrics.gauge('window.count', newWindows.length)
      return newWindows
    })
  }, [windows])

  const minimizeWindow = useCallback((id: string) => {
    const window = windows.find(w => w.id === id)

    Sentry.logger.debug('window.minimize', {
      windowId: id,
      windowTitle: window?.title,
    })

    Sentry.metrics.increment('window.minimize', 1, {
      tags: { appType: window?.appType || 'unknown' },
    })

    setWindows(prev => prev.map(w =>
      w.id === id ? { ...w, isMinimized: true, isFocused: false } : w
    ))
  }, [windows])

  const maximizeWindow = useCallback((id: string) => {
    const window = windows.find(w => w.id === id)
    const willBeMaximized = !window?.isMaximized

    Sentry.logger.debug('window.maximize', {
      windowId: id,
      windowTitle: window?.title,
      isMaximized: willBeMaximized,
    })

    Sentry.metrics.increment('window.maximize', 1, {
      tags: {
        appType: window?.appType || 'unknown',
        action: willBeMaximized ? 'maximize' : 'restore',
      },
    })

    setWindows(prev => prev.map(w =>
      w.id === id ? { ...w, isMaximized: !w.isMaximized } : w
    ))
  }, [windows])

  const restoreWindow = useCallback((id: string) => {
    const window = windows.find(w => w.id === id)

    Sentry.logger.debug('window.restore', {
      windowId: id,
      windowTitle: window?.title,
    })

    Sentry.metrics.increment('window.restore', 1, {
      tags: { appType: window?.appType || 'unknown' },
    })

    setTopZIndex(currentZ => {
      const newZ = currentZ + 1
      setWindows(prev => prev.map(w =>
        w.id === id
          ? { ...w, isMinimized: false, isFocused: true, zIndex: newZ }
          : { ...w, isFocused: false }
      ))
      return newZ
    })
  }, [windows])

  const focusWindow = useCallback((id: string) => {
    const window = windows.find(w => w.id === id)

    Sentry.logger.debug('window.focus', {
      windowId: id,
      windowTitle: window?.title,
    })

    setTopZIndex(currentZ => {
      const newZ = currentZ + 1
      setWindows(prev => prev.map(w =>
        w.id === id
          ? { ...w, isFocused: true, zIndex: newZ }
          : { ...w, isFocused: false }
      ))
      return newZ
    })
  }, [windows])

  const updateWindowPosition = useCallback((id: string, x: number, y: number) => {
    setWindows(prev => prev.map(w =>
      w.id === id ? { ...w, x, y } : w
    ))
  }, [])

  const updateWindowSize = useCallback((id: string, width: number, height: number) => {
    setWindows(prev => prev.map(w =>
      w.id === id ? { ...w, width, height } : w
    ))
  }, [])

  return (
    <WindowManagerContext.Provider value={{
      windows,
      openWindow,
      closeWindow,
      minimizeWindow,
      maximizeWindow,
      restoreWindow,
      focusWindow,
      updateWindowPosition,
      updateWindowSize,
      topZIndex
    }}>
      {children}
    </WindowManagerContext.Provider>
  )
}
