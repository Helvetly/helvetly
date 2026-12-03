// A test that prints an error or a warning it did not ask for fails: an unhandled API request (msw), an update
// outside act(), a suspended act that was not awaited, a React render error. Each one is a test running a path it
// does not assert. A test that means to log spies on console and asserts on it; a spy with its own
// implementation keeps the message from reaching this guard.
let printed: string[] = []

const text = (args: unknown[]) =>
  args.map((arg) => (arg instanceof Error ? (arg.stack ?? arg.message) : String(arg))).join(' ')

// A ResizeObserver whose callback changes the size it watches (a combobox fitting its chips) makes Chrome dispatch this
// window error and deliver the remaining sizes in the next frame. A real page's console never shows it, but the
// browser test runner prints it as console.error, so a story failed or passed by how a frame fell. Only that exact
// notification is let through; every other window error still fails the story.
const resizeLoop = /^Error: ResizeObserver loop completed with undelivered notifications\.(\n|$)/

/** Records every console.error and console.warn from now on; it still prints. */
export function guardConsole() {
  for (const level of ['error', 'warn'] as const) {
    const print = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      if (!resizeLoop.test(text(args))) printed.push(`console.${level}: ${text(args)}`)
      print(...args)
    }
  }
}

/** Throws when anything was printed since the last call. */
export function expectQuietConsole() {
  const messages = printed
  printed = []
  if (messages.length > 0)
    throw new Error(
      `Unexpected console output (fix the cause, or spy and assert on it):\n${messages.join('\n')}`,
    )
}
