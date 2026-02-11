'use client'

import { useState, useEffect } from 'react'
import { AlertCircle, Clock, Users, RefreshCw, ExternalLink, CheckCircle, XCircle } from 'lucide-react'
import * as Sentry from '@sentry/nextjs'

interface SentryIssue {
  id: string
  title: string
  culprit: string
  permalink: string
  count: string
  userCount: number
  lastSeen: string
  firstSeen: string
  level: string
  status: string
  project: {
    name: string
    slug: string
  }
  metadata: {
    type?: string
    value?: string
  }
}

export function WarRoom() {
  const [issues, setIssues] = useState<SentryIssue[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date())
  const [selectedIssue, setSelectedIssue] = useState<SentryIssue | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(true)

  const fetchIssues = async () => {
    try {
      Sentry.logger.debug('warroom.fetch.start', {
        timestamp: new Date().toISOString(),
      })

      const response = await fetch('/api/sentry/issues?status=unresolved&limit=50')

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to fetch issues')
      }

      const data = await response.json()
      setIssues(data)
      setError(null)
      setLastUpdate(new Date())

      Sentry.logger.info('warroom.fetch.success', {
        issueCount: data.length,
      })

      Sentry.metrics.gauge('warroom.issues.count', data.length)
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to load issues'
      setError(errorMessage)

      Sentry.logger.error('warroom.fetch.error', {
        error: errorMessage,
      })

      Sentry.captureException(err, {
        tags: { component: 'warroom' },
      })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchIssues()

    // Auto-refresh every 30 seconds if enabled
    if (autoRefresh) {
      const interval = setInterval(fetchIssues, 30000)
      return () => clearInterval(interval)
    }
  }, [autoRefresh])

  const handleRefresh = () => {
    setLoading(true)
    fetchIssues()

    Sentry.metrics.increment('warroom.refresh.manual', 1)
  }

  const handleIssueClick = (issue: SentryIssue) => {
    setSelectedIssue(issue)

    Sentry.logger.info('warroom.issue.selected', {
      issueId: issue.id,
      issueTitle: issue.title,
    })

    Sentry.metrics.increment('warroom.issue.clicked', 1)
  }

  const getIssueLevelColor = (level: string) => {
    switch (level) {
      case 'error':
        return 'text-red-400'
      case 'warning':
        return 'text-yellow-400'
      case 'info':
        return 'text-blue-400'
      default:
        return 'text-gray-400'
    }
  }

  const getIssueLevelBg = (level: string) => {
    switch (level) {
      case 'error':
        return 'bg-red-500/10 border-red-500/20'
      case 'warning':
        return 'bg-yellow-500/10 border-yellow-500/20'
      case 'info':
        return 'bg-blue-500/10 border-blue-500/20'
      default:
        return 'bg-gray-500/10 border-gray-500/20'
    }
  }

  const formatRelativeTime = (dateString: string) => {
    const date = new Date(dateString)
    const now = new Date()
    const diffMs = now.getTime() - date.getTime()
    const diffMins = Math.floor(diffMs / 60000)
    const diffHours = Math.floor(diffMins / 60)
    const diffDays = Math.floor(diffHours / 24)

    if (diffMins < 1) return 'just now'
    if (diffMins < 60) return `${diffMins}m ago`
    if (diffHours < 24) return `${diffHours}h ago`
    return `${diffDays}d ago`
  }

  return (
    <div className="h-full flex flex-col bg-[#1e1a2a]">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#362552] bg-[#2a2438]">
        <div className="flex items-center gap-2">
          <AlertCircle className="w-5 h-5 text-[#ff45a8]" />
          <span className="text-sm font-semibold text-[#e8e4f0]">War Room</span>
          <span className="text-xs text-[#9086a3]">({issues.length} active issues)</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setAutoRefresh(!autoRefresh)}
            className={`p-1.5 rounded transition-colors ${
              autoRefresh
                ? 'bg-[#7553ff]/20 text-[#7553ff]'
                : 'bg-[#362552] text-[#9086a3] hover:bg-[#362552]/70'
            }`}
            title={autoRefresh ? 'Auto-refresh enabled' : 'Auto-refresh disabled'}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${autoRefresh ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={handleRefresh}
            disabled={loading}
            className="p-1.5 rounded bg-[#7553ff] hover:bg-[#8c6fff] disabled:bg-[#362552] disabled:cursor-not-allowed transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-white ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Status Bar */}
      <div className="flex items-center justify-between px-4 py-2 bg-[#2a2438]/50 border-b border-[#362552]">
        <div className="flex items-center gap-4 text-xs text-[#9086a3]">
          <div className="flex items-center gap-1">
            <Clock className="w-3 h-3" />
            <span>Updated {formatRelativeTime(lastUpdate.toISOString())}</span>
          </div>
          {autoRefresh && (
            <span className="text-[#7553ff]">• Auto-refreshing every 30s</span>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-hidden flex">
        {/* Issues List */}
        <div className="flex-1 overflow-y-auto">
          {loading && issues.length === 0 ? (
            <div className="flex items-center justify-center h-full">
              <div className="text-center">
                <RefreshCw className="w-8 h-8 text-[#7553ff] animate-spin mx-auto mb-2" />
                <p className="text-sm text-[#9086a3]">Loading issues...</p>
              </div>
            </div>
          ) : error ? (
            <div className="flex items-center justify-center h-full p-4">
              <div className="text-center max-w-md">
                <XCircle className="w-8 h-8 text-red-400 mx-auto mb-2" />
                <p className="text-sm text-[#e8e4f0] mb-1">Failed to load issues</p>
                <p className="text-xs text-[#9086a3]">{error}</p>
                <button
                  onClick={handleRefresh}
                  className="mt-3 px-3 py-1.5 bg-[#7553ff] hover:bg-[#8c6fff] text-white text-xs rounded transition-colors"
                >
                  Try Again
                </button>
              </div>
            </div>
          ) : issues.length === 0 ? (
            <div className="flex items-center justify-center h-full">
              <div className="text-center">
                <CheckCircle className="w-8 h-8 text-green-400 mx-auto mb-2" />
                <p className="text-sm text-[#e8e4f0]">No unresolved issues</p>
                <p className="text-xs text-[#9086a3] mt-1">All clear! 🎉</p>
              </div>
            </div>
          ) : (
            <div className="p-3 space-y-2">
              {issues.map((issue) => (
                <div
                  key={issue.id}
                  onClick={() => handleIssueClick(issue)}
                  className={`p-3 rounded-lg border cursor-pointer transition-all ${
                    selectedIssue?.id === issue.id
                      ? 'bg-[#7553ff]/10 border-[#7553ff]'
                      : `${getIssueLevelBg(issue.level)} hover:border-[#7553ff]/50`
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex-1 min-w-0">
                      <h3 className="text-sm font-medium text-[#e8e4f0] truncate">
                        {issue.metadata.type || issue.title}
                      </h3>
                      <p className="text-xs text-[#9086a3] truncate mt-0.5">
                        {issue.culprit || issue.metadata.value || 'Unknown location'}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-medium px-2 py-0.5 rounded ${getIssueLevelColor(
                        issue.level
                      )}`}
                    >
                      {issue.level.toUpperCase()}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-3 text-[#9086a3]">
                      <span className="flex items-center gap-1">
                        <AlertCircle className="w-3 h-3" />
                        {issue.count}
                      </span>
                      <span className="flex items-center gap-1">
                        <Users className="w-3 h-3" />
                        {issue.userCount}
                      </span>
                      <span>{issue.project.name}</span>
                    </div>
                    <span className="text-[#9086a3]">{formatRelativeTime(issue.lastSeen)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Issue Details Panel */}
        {selectedIssue && (
          <div className="w-80 border-l border-[#362552] bg-[#2a2438] overflow-y-auto">
            <div className="p-4">
              <div className="flex items-start justify-between mb-3">
                <h3 className="text-sm font-semibold text-[#e8e4f0]">Issue Details</h3>
                <button
                  onClick={() => setSelectedIssue(null)}
                  className="text-[#9086a3] hover:text-[#e8e4f0]"
                >
                  ×
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="text-xs text-[#9086a3] block mb-1">Error Type</label>
                  <p className="text-sm text-[#e8e4f0] break-words">
                    {selectedIssue.metadata.type || selectedIssue.title}
                  </p>
                </div>

                <div>
                  <label className="text-xs text-[#9086a3] block mb-1">Message</label>
                  <p className="text-sm text-[#e8e4f0] break-words">
                    {selectedIssue.metadata.value || 'No message'}
                  </p>
                </div>

                <div>
                  <label className="text-xs text-[#9086a3] block mb-1">Location</label>
                  <p className="text-sm text-[#e8e4f0] break-words font-mono text-xs">
                    {selectedIssue.culprit || 'Unknown'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-[#9086a3] block mb-1">Events</label>
                    <p className="text-sm text-[#e8e4f0]">{selectedIssue.count}</p>
                  </div>
                  <div>
                    <label className="text-xs text-[#9086a3] block mb-1">Users</label>
                    <p className="text-sm text-[#e8e4f0]">{selectedIssue.userCount}</p>
                  </div>
                </div>

                <div>
                  <label className="text-xs text-[#9086a3] block mb-1">Project</label>
                  <p className="text-sm text-[#e8e4f0]">{selectedIssue.project.name}</p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-[#9086a3] block mb-1">First Seen</label>
                    <p className="text-xs text-[#e8e4f0]">
                      {formatRelativeTime(selectedIssue.firstSeen)}
                    </p>
                  </div>
                  <div>
                    <label className="text-xs text-[#9086a3] block mb-1">Last Seen</label>
                    <p className="text-xs text-[#e8e4f0]">
                      {formatRelativeTime(selectedIssue.lastSeen)}
                    </p>
                  </div>
                </div>

                <a
                  href={selectedIssue.permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 w-full px-3 py-2 bg-[#7553ff] hover:bg-[#8c6fff] text-white text-sm rounded transition-colors mt-4"
                >
                  <span>Open in Sentry</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
