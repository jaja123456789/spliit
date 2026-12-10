import { expect, type Page } from '@playwright/test'
import http from 'node:http'
import type { AddressInfo, Socket } from 'node:net'

/**
 * The app behind a switch: a pass-through proxy on its own port that can drop every connection,
 * the way a phone with no signal does.
 *
 * `context.setOffline(true)` is not enough to test offline use. It takes the page off the network,
 * but not reliably the service worker, which went on fetching fresh pages from the server, so
 * a test passed while the same steps failed on a phone. Here every request, the worker's included,
 * meets a connection that closes with no answer. Its own port is its own origin, so it gets its own
 * service worker and caches, and parallel tests do not share them. Cookies ignore the port, so a
 * sign-in on the app's own address carries over.
 */
export async function startCuttableProxy(target = 'http://localhost:3000') {
  const upstream = new URL(target)
  let cut = false
  const sockets = new Set<Socket>()

  const server = http.createServer((request, response) => {
    if (cut) {
      request.socket.destroy()
      return
    }
    const forward = http.request(
      {
        hostname: upstream.hostname,
        port: upstream.port,
        method: request.method,
        path: request.url,
        headers: request.headers,
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(response)
      },
    )
    forward.on('error', () => response.destroy())
    request.pipe(forward)
  })
  server.on('connection', (socket) => {
    if (cut) {
      socket.destroy()
      return
    }
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve))
  const { port } = server.address() as AddressInfo

  return {
    url: `http://localhost:${port}`,
    /** No network: open connections close, and new ones close as soon as they open. */
    cut() {
      cut = true
      for (const socket of sockets) socket.destroy()
      sockets.clear()
    },
    restore() {
      cut = false
    },
    async close() {
      cut = true
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/**
 * Waits until the service worker has stopped saving: nothing new in its caches for a second and a
 * half. Saving a group for offline use runs in the background, page after page and then the code
 * they load later; cutting the network before it is done leaves a page saved without its code.
 */
export async function untilSavingSettles(page: Page) {
  let last = -1
  await expect
    .poll(
      async () => {
        const count = await page.evaluate(async () => {
          let total = 0
          for (const name of await caches.keys()) {
            total += (await (await caches.open(name)).keys()).length
          }
          return total
        })
        const settled = count === last
        last = count
        return settled
      },
      { intervals: [1_500], timeout: 30_000 },
    )
    .toBe(true)
}
