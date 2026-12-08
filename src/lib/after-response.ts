import { after } from 'next/server'

/**
 * Work that should not hold up the answer: it starts once the response has been sent.
 *
 * Outside a request — a script, a test calling a procedure directly — Next has nowhere to hang it
 * and `after` throws, so it simply runs then, unawaited. Either way a failure is logged, never
 * thrown: whoever asked has their answer already.
 */
export function runAfterResponse(label: string, task: () => Promise<unknown>) {
  const run = () =>
    task().catch((error) => console.error(`${label} failed:`, error))
  try {
    after(run)
  } catch {
    void run()
  }
}
