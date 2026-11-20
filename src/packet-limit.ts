/**
 * D630: "under" a limit means fewer characters than it. What treecontext
 * adds unasked, a session-start packet, comes to fewer characters than its
 * source's budget: a packet of exactly the budget is over it and gives way
 * as one that passes it does. This is the one place that rule lives: every
 * budget comparison in the packet's building goes through the most a packet
 * may hold, so "fits" there reads `<= packetRoom(budget)`.
 */
export const packetRoom = (limit: number): number => limit - 1
