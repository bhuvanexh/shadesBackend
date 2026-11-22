class NoopStore {
  init() {}
  async increment() {
    return { totalHits: 0, resetTime: new Date() };
  }
  async decrement() {}
  async resetKey() {}
}

export default NoopStore;
