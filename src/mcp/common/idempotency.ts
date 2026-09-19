export class IdempotencyManager {
  private static cache = new Map<string, { result: any; expiresAt: number }>();
  private static readonly TTL_MS = 5 * 60 * 1000; // 5 minutes

  /**
   * Get cached result for an idempotency key if still valid.
   */
  static get(key?: string): any | null {
    if (!key) return null;
    const item = this.cache.get(key);
    if (!item) return null;
    if (Date.now() > item.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return item.result;
  }

  /**
   * Store result for an idempotency key.
   */
  static set(key: string, result: any): void {
    if (!key) return;
    this.cache.set(key, {
      result,
      expiresAt: Date.now() + this.TTL_MS,
    });

    // Cleanup expired keys periodically
    if (this.cache.size > 500) {
      const now = Date.now();
      for (const [k, val] of this.cache.entries()) {
        if (now > val.expiresAt) {
          this.cache.delete(k);
        }
      }
    }
  }
}
