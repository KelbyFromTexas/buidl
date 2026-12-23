/** Ordered bounded inbox for one handoff. No frame or socket references here. */
export type RoomPacket = Record<string, unknown> & { t: string };
export class HandoffBuffer {
  #before: RoomPacket[] = [];
  #after: RoomPacket[] = [];
  #bytes = 0;
  #welcomed = false;
  #maxPackets: number;
  #maxBytes: number;
  constructor(maxPackets = 256, maxBytes = 1024 * 1024) { this.#maxPackets = maxPackets; this.#maxBytes = maxBytes; }
  /** Return false without retaining an overflow packet, allowing rollback to replay it once. */
  add(packet: RoomPacket, bytes: number): boolean {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || this.#before.length + this.#after.length >= this.#maxPackets || this.#bytes + bytes > this.#maxBytes) return false;
    (this.#welcomed ? this.#after : this.#before).push(packet);
    this.#bytes += bytes;
    return true;
  }
  markWelcome(): void { this.#welcomed = true; }
  /** A full resync supersedes pre-welcome roster/state, but not transient events. */
  candidatePackets(): RoomPacket[] {
    return [...this.#before.filter((p) => p.t === 'event'), ...this.#after];
  }
  rollbackPackets(): RoomPacket[] { return [...this.#before, ...this.#after]; }
}
