import { spawn, spawnSync } from 'node:child_process'
import process from 'node:process'

const isWindows = process.platform === 'win32'
const windowsCommandShell = process.env.ComSpec || 'cmd.exe'
const forceDelayMs = 1500
const children = new Map()
let shuttingDown = false
let forcedShutdown = false
let requestedExitCode = 0
let forceTimer = null

// Return whether a spawned service still has a live process to terminate.
const isChildRunning = child => Boolean(child.pid) && child.exitCode === null && child.signalCode === null

// Send a signal to the full Unix process group created for one development service.
const signalUnixProcessTree = (child, signal) => {
  if (!child.pid || !isChildRunning(child)) return

  try {
    process.kill(-child.pid, signal)
  } catch (error) {
    if (error?.code !== 'ESRCH') {
      console.error(`Impossible d'arrêter le processus ${child.pid} :`, error)
    }
  }
}

// Force-stop a Windows process and every descendant created below it.
const forceKillWindowsProcessTree = child => {
  if (!child.pid || !isChildRunning(child)) return

  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
    stdio: 'ignore',
    windowsHide: true
  })
}

// Ask one development service to stop, keeping a hard process-tree fallback available.
const requestChildStop = (child, source) => {
  if (!isChildRunning(child)) return

  if (!isWindows) {
    signalUnixProcessTree(child, source === 'SIGTERM' ? 'SIGTERM' : 'SIGINT')
    return
  }

  // CTRL+C is delivered by Windows to every process sharing this console.
  // For non-console-triggered shutdowns, terminate the npm wrapper and let the fallback remove descendants.
  if (source !== 'SIGINT') {
    child.kill('SIGTERM')
  }
}

// Force-stop all remaining frontend/backend process trees without leaving watchers behind.
const forceStopRemainingChildren = () => {
  forcedShutdown = true

  for (const child of children.values()) {
    if (isWindows) {
      forceKillWindowsProcessTree(child)
    } else {
      signalUnixProcessTree(child, 'SIGKILL')
    }
  }
}

// Exit the supervisor only after both service wrappers have actually stopped.
const finishIfStopped = () => {
  if (children.size > 0) return

  if (forceTimer) {
    clearTimeout(forceTimer)
    forceTimer = null
  }

  process.exitCode = requestedExitCode
}

// Stop both development services once, while repeated Ctrl+C requests an immediate hard cleanup.
const beginShutdown = source => {
  if (shuttingDown) {
    forceStopRemainingChildren()
    return
  }

  shuttingDown = true
  console.log('\nArrêt de 4GMs…')

  for (const child of children.values()) {
    requestChildStop(child, source)
  }

  forceTimer = setTimeout(() => {
    forceStopRemainingChildren()
  }, forceDelayMs)
}

// Spawn one npm development service while preserving its output in the current terminal.
const spawnService = (name, script) => {
  // Windows .cmd files are not standalone executables: launch npm through cmd.exe explicitly.
  const command = isWindows ? windowsCommandShell : 'npm'
  const args = isWindows ? ['/d', '/s', '/c', `npm run ${script}`] : ['run', script]
  const child = spawn(command, args, {
    stdio: 'inherit',
    windowsHide: false,
    detached: !isWindows
  })

  children.set(name, child)

  child.once('error', error => {
    console.error(`[${name}] Impossible de démarrer :`, error)
    requestedExitCode = 1
    beginShutdown('service-error')
  })

  child.once('exit', (code, signal) => {
    children.delete(name)

    if (!shuttingDown) {
      requestedExitCode = code ?? (signal ? 1 : 0)
      beginShutdown('service-exit')
    }

    finishIfStopped()
  })
}

process.on('SIGINT', () => beginShutdown('SIGINT'))
process.on('SIGTERM', () => beginShutdown('SIGTERM'))
process.on('SIGHUP', () => beginShutdown('SIGHUP'))
process.on('exit', () => forceStopRemainingChildren())

spawnService('backend', 'dev:backend')
spawnService('frontend', 'dev:frontend')
