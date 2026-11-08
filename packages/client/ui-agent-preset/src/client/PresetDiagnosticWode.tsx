import { useState } from 'react'
import { IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives'

export function PresetDiagnosticWode({ error }: { error: string }) {
  const [dismissed, setDismissed] = useState(false)
  if (dismissed) return null
  return <Toast
    text={error}
    icon={<IconWarningOutlineRegular />}
    holdMs={8000}
    anchor={document.querySelector<HTMLElement>('[data-composer-card]')}
    onDone={() => { setDismissed(true) }}
  />
}
