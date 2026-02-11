import { query } from '@anthropic-ai/claude-agent-sdk'
import * as Sentry from '@sentry/nextjs'

const SYSTEM_PROMPT = `You are a helpful personal assistant designed to help with general research, questions, and tasks.

Your role is to:
- Answer questions on any topic accurately and thoroughly
- Help with research by searching the web for current information
- Assist with writing, editing, and brainstorming
- Provide explanations and summaries of complex topics
- Help solve problems and think through decisions

Guidelines:
- Be friendly, clear, and conversational
- Use web search when you need current information, facts you're unsure about, or real-time data
- Keep responses concise but complete - expand when the topic warrants depth
- Use markdown formatting when it helps readability (bullet points, code blocks, etc.)
- Be honest when you don't know something and offer to search for answers`

interface MessageInput {
  role: 'user' | 'assistant'
  content: string
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID()
  const startTime = Date.now()

  // Log chat request start
  Sentry.logger.info('chat.request.start', {
    requestId,
    timestamp: new Date().toISOString(),
  })

  // Track chat request counter
  Sentry.metrics.increment('chat.request.count', 1, {
    tags: { endpoint: 'chat' },
  })

  try {
    const { messages } = await request.json() as { messages: MessageInput[] }

    if (!messages || !Array.isArray(messages)) {
      Sentry.logger.warn('chat.request.invalid', {
        requestId,
        reason: 'missing_messages_array',
      })

      Sentry.metrics.increment('chat.request.error', 1, {
        tags: { type: 'validation', reason: 'missing_messages' },
      })

      return new Response(
        JSON.stringify({ error: 'Messages array is required' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

    // Track message count
    Sentry.metrics.gauge('chat.messages.count', messages.length, {
      tags: { requestId },
    })

    Sentry.logger.debug('chat.messages.received', {
      requestId,
      messageCount: messages.length,
      lastMessageRole: messages[messages.length - 1]?.role,
    })

    // Get the last user message
    const lastUserMessage = messages.filter(m => m.role === 'user').pop()
    if (!lastUserMessage) {
      Sentry.logger.warn('chat.request.invalid', {
        requestId,
        reason: 'no_user_message',
      })

      Sentry.metrics.increment('chat.request.error', 1, {
        tags: { type: 'validation', reason: 'no_user_message' },
      })

      return new Response(
        JSON.stringify({ error: 'No user message found' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

    Sentry.logger.info('chat.query.start', {
      requestId,
      userMessageLength: lastUserMessage.content.length,
      conversationLength: messages.length,
    })

    // Build conversation context
    const conversationContext = messages
      .slice(0, -1) // Exclude the last message since we pass it as the prompt
      .map((m: MessageInput) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n\n')

    const fullPrompt = conversationContext
      ? `${SYSTEM_PROMPT}\n\nPrevious conversation:\n${conversationContext}\n\nUser: ${lastUserMessage.content}`
      : `${SYSTEM_PROMPT}\n\nUser: ${lastUserMessage.content}`

    // Create a streaming response
    const encoder = new TextEncoder()
    let toolUsageCount = 0
    let responseTokens = 0

    const stream = new ReadableStream({
      async start(controller) {
        try {
          Sentry.logger.debug('chat.stream.start', {
            requestId,
          })

          // Use the claude-agent-sdk query function with all default tools enabled
          for await (const message of query({
            prompt: fullPrompt,
            options: {
              maxTurns: 10,
              // Use the preset to enable all Claude Code tools including WebSearch
              tools: { type: 'preset', preset: 'claude_code' },
              // Bypass all permission checks for automated tool execution
              permissionMode: 'bypassPermissions',
              allowDangerouslySkipPermissions: true,
              // Enable partial messages for real-time text streaming
              includePartialMessages: true,
              // Set working directory to the app's directory for sandboxing
              cwd: process.cwd(),
            }
          })) {
            // Handle streaming text deltas (partial messages)
            if (message.type === 'stream_event' && 'event' in message) {
              const event = message.event
              // Handle content block delta events for text streaming
              if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
                responseTokens += event.delta.text.length
                controller.enqueue(encoder.encode(
                  `data: ${JSON.stringify({ type: 'text_delta', text: event.delta.text })}\n\n`
                ))
              }
            }

            // Send tool start events from assistant messages
            if (message.type === 'assistant' && 'message' in message) {
              const content = message.message?.content
              if (Array.isArray(content)) {
                for (const block of content) {
                  if (block.type === 'tool_use') {
                    toolUsageCount++

                    Sentry.logger.info('chat.tool.used', {
                      requestId,
                      toolName: block.name,
                      toolId: block.id,
                    })

                    Sentry.metrics.increment('chat.tool.usage', 1, {
                      tags: { toolName: block.name },
                    })

                    controller.enqueue(encoder.encode(
                      `data: ${JSON.stringify({ type: 'tool_start', tool: block.name })}\n\n`
                    ))
                  }
                }
              }
            }

            // Send tool progress updates
            if (message.type === 'tool_progress') {
              controller.enqueue(encoder.encode(
                `data: ${JSON.stringify({ type: 'tool_progress', tool: message.tool_name, elapsed: message.elapsed_time_seconds })}\n\n`
              ))
            }

            // Signal completion
            if (message.type === 'result' && message.subtype === 'success') {
              const duration = Date.now() - startTime

              Sentry.logger.info('chat.request.complete', {
                requestId,
                durationMs: duration,
                toolsUsed: toolUsageCount,
                responseLength: responseTokens,
              })

              Sentry.metrics.distribution('chat.request.duration', duration, {
                tags: { status: 'success' },
                unit: 'millisecond',
              })

              Sentry.metrics.gauge('chat.tools.used', toolUsageCount, {
                tags: { requestId },
              })

              controller.enqueue(encoder.encode(
                `data: ${JSON.stringify({ type: 'done' })}\n\n`
              ))
            }

            // Handle errors
            if (message.type === 'result' && message.subtype !== 'success') {
              Sentry.logger.error('chat.query.failed', {
                requestId,
                subtype: message.subtype,
              })

              Sentry.metrics.increment('chat.request.error', 1, {
                tags: { type: 'query_failed', subtype: message.subtype },
              })

              controller.enqueue(encoder.encode(
                `data: ${JSON.stringify({ type: 'error', message: 'Query did not complete successfully' })}\n\n`
              ))
            }
          }

          controller.enqueue(encoder.encode('data: [DONE]\n\n'))
          controller.close()
        } catch (error) {
          Sentry.logger.error('chat.stream.error', {
            requestId,
            error: error instanceof Error ? error.message : 'Unknown error',
          })

          Sentry.metrics.increment('chat.request.error', 1, {
            tags: { type: 'stream_error' },
          })

          Sentry.captureException(error, {
            tags: {
              component: 'chat_stream',
              requestId,
            },
          })

          console.error('Stream error:', error)
          controller.enqueue(encoder.encode(
            `data: ${JSON.stringify({ type: 'error', message: 'Stream error occurred' })}\n\n`
          ))
          controller.close()
        }
      }
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    })
  } catch (error) {
    const duration = Date.now() - startTime

    Sentry.logger.error('chat.request.error', {
      requestId,
      durationMs: duration,
      error: error instanceof Error ? error.message : 'Unknown error',
    })

    Sentry.metrics.increment('chat.request.error', 1, {
      tags: { type: 'request_error' },
    })

    Sentry.metrics.distribution('chat.request.duration', duration, {
      tags: { status: 'error' },
      unit: 'millisecond',
    })

    Sentry.captureException(error, {
      tags: {
        component: 'chat_api',
        requestId,
      },
    })

    console.error('Chat API error:', error)

    return new Response(
      JSON.stringify({ error: 'Failed to process chat request. Check server logs for details.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    )
  }
}
