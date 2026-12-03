type Client = { isMutating: () => number; isFetching: () => number }

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))

/**
 * Storybook afterEach, before the accessibility check: resolves once the story's query client has nothing saving
 * or loading, React has rendered the result, and the finite animations that render started have ended. A play may
 * end while a save it started is still pending: the buttons it disabled come back only when it settles, so the check
 * would measure a half-faded button or a page still aria-hidden under a closing menu. Each wait is capped, because a
 * story may hold a request open on purpose or show an animation that never plays.
 */
export async function settle(client: Client | null, cap = 3000) {
  // The story clock moves Date (story-clock.ts), so the cap uses the monotonic clock.
  const end = performance.now() + cap
  await new Promise<void>((resolve) => {
    const check = () => {
      if (
        !client ||
        (client.isMutating() === 0 && client.isFetching() === 0) ||
        performance.now() >= end
      )
        resolve()
      else setTimeout(check, 20)
    }
    check()
  })
  await frame()
  await frame()
  const finite = document
    .getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
  await Promise.race([
    Promise.allSettled(finite.map((animation) => animation.finished)),
    new Promise((resolve) => setTimeout(resolve, 1000)),
  ])
}
