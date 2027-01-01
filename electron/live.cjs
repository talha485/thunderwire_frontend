// Keeps one HTTPS request to the server open and passes on every line that
// arrives: new messages, who is online, who is typing, calls (see chat/live.py).
// If the connection ends, it is opened again until stop() is called.
const SILENCE_MS = 40_000; // the server sends at least a ping every 15 s
const RETRY_MS = [500, 1000, 2000, 4000];

class LiveUpdates {
  #run = 0; // changes with every start and stop, so old callbacks do nothing
  #close = null;
  #timer = null;

  // open({ token, onEvent, onEnd }) starts a request and returns a close function.
  constructor(open, onEvent) {
    this.open = open;
    this.onEvent = onEvent;
  }

  start(token) {
    this.stop();
    this.#connect(token, this.#run, 0);
  }

  stop() {
    this.#run++;
    clearTimeout(this.#timer);
    this.#close?.();
    this.#close = null;
  }

  #connect(token, run, failures) {
    const active = () => run === this.#run;
    const watch = () => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => this.#close?.(), SILENCE_MS); // ends the request, see onEnd
    };
    watch();
    this.#close = this.open({
      token,
      onEvent: (event) => {
        if (!active()) return;
        watch();
        failures = 0;
        if (event.type !== "ping") this.onEvent(event);
      },
      onEnd: (status) => {
        if (!active()) return;
        clearTimeout(this.#timer);
        this.onEvent({ type: "offline", status });
        if (status === 401) return; // signed out
        this.#timer = setTimeout(() => this.#connect(token, run, failures + 1),
          RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      },
    });
  }
}

module.exports = { LiveUpdates };
