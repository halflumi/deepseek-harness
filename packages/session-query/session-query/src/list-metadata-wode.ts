import type { SessionEvent } from '@deepseek-ai/dsh-session'

export function wodeAdvancesSessionActivity(event: SessionEvent): boolean {
  switch (event.type) {
    case 'user/message': {
      const kind: string = event.data.source.kind
      return kind === 'user' || kind === 'schedule' || kind === 'user-question-reply'
    }
    case 'assistant/message':
    case 'assistant/attempt':
    case 'tool/call':
      return true
    case 'tool/result':
      return event.surfaceOp === 'append'
    default:
      return false
  }
}
