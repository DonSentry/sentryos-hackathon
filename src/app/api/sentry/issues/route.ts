import * as Sentry from '@sentry/nextjs'
import { NextRequest } from 'next/server'

export async function GET(request: NextRequest) {
  const requestId = crypto.randomUUID()
  const startTime = Date.now()

  Sentry.logger.info('sentry.api.issues.request', {
    requestId,
  })

  try {
    const searchParams = request.nextUrl.searchParams
    const project = searchParams.get('project')
    const status = searchParams.get('status') || 'unresolved'
    const limit = searchParams.get('limit') || '25'

    const sentryOrg = process.env.SENTRY_ORG
    const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN

    if (!sentryOrg || !sentryAuthToken) {
      Sentry.logger.error('sentry.api.config.missing', {
        requestId,
        hasOrg: !!sentryOrg,
        hasToken: !!sentryAuthToken,
      })

      return Response.json(
        { error: 'Sentry API not configured. Set SENTRY_ORG and SENTRY_AUTH_TOKEN environment variables.' },
        { status: 500 }
      )
    }

    // Build the Sentry API URL
    let url = `https://sentry.io/api/0/organizations/${sentryOrg}/issues/?query=is:${status}`
    if (project) {
      url += `&project=${project}`
    }
    url += `&limit=${limit}&sort=date`

    Sentry.logger.debug('sentry.api.fetch', {
      requestId,
      url: url.replace(sentryAuthToken, '[REDACTED]'),
    })

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${sentryAuthToken}`,
      },
      next: { revalidate: 10 }, // Cache for 10 seconds
    })

    if (!response.ok) {
      throw new Error(`Sentry API returned ${response.status}`)
    }

    const issues = await response.json()
    const duration = Date.now() - startTime

    Sentry.logger.info('sentry.api.issues.success', {
      requestId,
      issueCount: issues.length,
      durationMs: duration,
    })

    Sentry.metrics.increment('sentry.api.issues.request', 1, {
      tags: { status: 'success' },
    })

    Sentry.metrics.distribution('sentry.api.issues.duration', duration, {
      unit: 'millisecond',
    })

    return Response.json(issues)
  } catch (error) {
    const duration = Date.now() - startTime

    Sentry.logger.error('sentry.api.issues.error', {
      requestId,
      error: error instanceof Error ? error.message : 'Unknown error',
      durationMs: duration,
    })

    Sentry.metrics.increment('sentry.api.issues.request', 1, {
      tags: { status: 'error' },
    })

    Sentry.captureException(error, {
      tags: {
        component: 'sentry_api',
        requestId,
      },
    })

    return Response.json(
      { error: 'Failed to fetch Sentry issues' },
      { status: 500 }
    )
  }
}
