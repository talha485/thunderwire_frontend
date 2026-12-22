// Packet-loss simulator: pretends the network lost some packets.
class LossSimulator {
  #rate = 0;

  constructor(rate = 0, random = Math.random) {
    this.random = random;
    this.rate = rate;
  }

  get rate() {
    return this.#rate;
  }

  set rate(value) {
    if (!(value >= 0 && value <= 1)) throw new RangeError("loss rate must be between 0 and 1");
    this.#rate = value;
  }

  shouldDrop() {
    return this.random() < this.#rate;
  }
}

module.exports = { LossSimulator };
