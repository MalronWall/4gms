import { fork, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { RESTART_EXIT_CODE } from './lib/serverRestart.js'

const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
const entry = fileURLToPath(new URL('./serverWorker.' + extension, import.meta.url))
let worker: ChildProcess
let stopping = false

const launch = () => {
  worker = fork(entry, { stdio: 'inherit' })
  worker.once('error', error => {
    console.error(error)
    process.exitCode = 1
  })
  worker.once('exit', code => {
    if (!stopping && code === RESTART_EXIT_CODE) {
      launch()
      return
    }
    process.exitCode = stopping ? 0 : code ?? 1
  })
}

const forwardStopSignal = (signal: NodeJS.Signals) => {
  if (stopping) return
  stopping = true
  worker.kill(signal)
}

process.on('SIGTERM', forwardStopSignal)
process.on('SIGINT', forwardStopSignal)
launch()
