/**
 * How a child that kills itself with SIGKILL (tests/helpers/store-opener.ts)
 * is told to have died there, on every system. It writes OPENER_KILL_MARK to
 * stderr just before the kill, so a test sees it reached the kill and not
 * some other end. The status is the system's: on Linux and macOS the child
 * ends by the signal (no exit status); on Windows there are no signals, and
 * Node's kill with SIGKILL ends the process with exit code 1 (libuv's
 * TerminateProcess).
 */
export const OPENER_KILL_MARK = 'store-opener: killing itself now (SIGKILL)'
export const KILLED_STATUS: number | null = process.platform === 'win32' ? 1 : null
