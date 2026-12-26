/**
 * The orientation search: the fixed words every session is told to search by
 * at its start. One spelling, read by the handshake and its long form
 * (server/instructions.ts), by the session-start reminder and the block
 * install writes (server/installer.ts), and by what a search's reply names
 * beside its hits, where these words count for nothing (D1926,
 * search-names.ts). A leaf.
 */
export const ORIENTATION_QUERY = 'what was I working on, what was the next step'
