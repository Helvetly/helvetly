import '@helvetly/ui/globals.css'
import '../src/app/portal.css'
import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { fontClassName } from '@helvetly/ui/lib/fonts'
import { cn } from '@helvetly/ui/lib/utils'
import { expectQuietConsole, guardConsole } from '@helvetly/vitest-config/console-guard'
import { expectTypedFormButtons } from '@helvetly/vitest-config/form-buttons'
import { settle } from '@helvetly/vitest-config/settle'
import { resetStoryClock } from '@helvetly/vitest-config/story-clock'
import { expectAllHandled, mswLoader } from '@helvetly/vitest-config/storybook-msw'
import type { Preview } from '@storybook/nextjs-vite'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { configure } from 'storybook/test'

// findBy…/waitFor give up after 1 s by default. In the full browser run a heavy screen can take longer to render
// (settings, books, ledger), so a random one failed although nothing was wrong; 5 s waits for slow renders only and
// still fails a story whose expected state never appears.
configure({ asyncUtilTimeout: 5000 })

// Only the test run fails a story on console output; the built Storybook (and its screenshots) shows the story.
if (import.meta.env.MODE === 'test') guardConsole()

// In the test run enter and exit animations and transitions end at once: a play asserting a dialog that was still
// fading in read opacity 0 under CI load; a menu still fading out kept the page aria-hidden; the accessibility check
// measured a button still fading back from disabled. Delays (a "Saved" note that fades after a while) and looping
// animations (spinners) keep their timing; Storybook itself keeps all motion.
if (import.meta.env.MODE === 'test') {
  const style = document.createElement('style')
  style.textContent = `
    [class*='animate-in'], [class*='animate-out']:not([class*='delay-']) { animation-duration: 0s !important; }
    *, *::before, *::after { transition-duration: 0s !important; }
  `
  document.head.append(style)
}

// The story's query client, so afterEach can wait for what the play left in flight.
let storyClient: QueryClient | null = null

function StoryProviders({
  children,
  ownMain,
  bare,
}: {
  children: ReactNode
  ownMain: boolean
  bare: boolean
}) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: Infinity },
          mutations: { retry: false },
        },
      }),
  )
  useEffect(() => {
    storyClient = client
    return () => {
      if (storyClient === client) storyClient = null
    }
  }, [client])
  const Surface = ownMain ? 'div' : 'main'
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider delayDuration={0}>
        {/* `bare`: a whole app shell (the "Pages/…" stories) fills the frame like the real app. */}
        <Surface className={cn('min-h-screen bg-background text-foreground', !bare && 'p-6')}>
          {children}
        </Surface>
      </TooltipProvider>
    </QueryClientProvider>
  )
}

// Pages keep view state in the real URL (setUrlQuery: `/quotes?id=…`), and every story of a file shares one
// document; without a reset, the next story would open on the last one's drawer, tab or filter.
const startUrl = window.location.href

const preview: Preview = {
  beforeEach: (context) => {
    // Each story starts at the same instant (story-clock.ts).
    resetStoryClock()
    window.history.replaceState(null, '', startUrl)
    // sonner replays every toast still open when a Toaster mounts: the last story's toast would show in this one.
    toast.dismiss()
    const root = document.documentElement
    root.classList.add(...fontClassName.split(' '))
    const previous = root.classList.contains('dark')
    root.classList.toggle('dark', context.parameters.dark === true)
    return () => {
      root.classList.toggle('dark', previous)
    }
  },
  decorators: [
    (Story, context) => (
      <StoryProviders
        key={context.id}
        ownMain={context.parameters.ownMain === true}
        bare={context.parameters.bare === true}
      >
        <Story />
      </StoryProviders>
    ),
  ],
  afterEach: async () => {
    // Before the accessibility check (settle.ts).
    await settle(storyClient)
    expectTypedFormButtons()
    expectAllHandled()
    expectQuietConsole()
  },
  loaders: [mswLoader()],
  parameters: {
    nextjs: { appDirectory: true },
    a11y: { test: 'error' },
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
  },
}

export default preview
