// The browser story runs read the wall clock: sample data is made relative to "now" and screens say "today",
// "tomorrow", "this month". A run near midnight (in Zurich, or between the runner's UTC day and Zurich's) or at a
// month's end asserted a different day than the story was written for, and a story with a fixed date ("logged on
// 19 Nov") broke once real time passed it. Every story starts at the same instant, in the Zurich time zone the test
// browser is set to, and the clock ticks from there, so timers, debounces and "just now" still behave. Move it
// forward only together with the stories that name dates.
export const storyNow = Date.parse('2026-12-03T09:30:00+01:00')

const RealDate = Date
let offset = storyNow - RealDate.now()
const now = () => RealDate.now() + offset

// Replaced on import, before the app's modules make their sample data, and only in the test run: Storybook itself keeps
// the real time. `new Date()` and `Date.now()` follow the story clock; explicit dates are untouched.
if (import.meta.env.MODE === 'test')
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget),
    // `Date()` called without `new` returns the current time as text.
    apply: () => new RealDate(now()).toString(),
    get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
  })

/** Restarts the story clock at `storyNow`; called before each story. */
export function resetStoryClock() {
  offset = storyNow - RealDate.now()
}
