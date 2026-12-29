import { fork } from 'node:child_process'
import { cpus } from 'node:os'

const FIRST_PORT = Number(process.env.PORTS) || 4600
const WORKERS = Number(process.env.WORKERS) || Math.min(6, Math.max(1, Math.floor(cpus().length / 2)))

/**
 * Runs the attacks of a file in several processes. Whoever is free gets the next
 * one, so a slow attack does not hold up the others. Resolves to the exit code.
 */
export async function shareOut(file, args) {
  let queue = null
  let done = 0
  let failed = 0
  await Promise.all(
    Array.from({ length: WORKERS }, (_, i) => {
      const worker = fork(file, args, { env: { ...process.env, PORTS: String(FIRST_PORT + i * 10) } })
      const next = () => {
        const name = queue.shift()
        if (name) worker.send(name)
        else worker.disconnect()
      }
      let current = false
      worker.on('message', ({ names, line, ok }) => {
        queue ??= names
        if (line) {
          console.log(line)
          done++
          if (!ok) failed++
        }
        current = queue.length > 0
        next()
      })
      return new Promise((resolve) => {
        worker.on('exit', () => {
          if (current) {
            failed++
            console.log('GOT THROUGH  a worker stopped in the middle of an attack')
          }
          resolve()
        })
      })
    }),
  )
  console.log(`${done - failed} of ${done} attacks blocked`)
  return failed || !done ? 1 : 0
}
