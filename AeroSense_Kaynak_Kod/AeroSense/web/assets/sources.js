/* AeroSense - veri kaynakları (simülasyon, USB seri, WebSocket, kayıt oynatma)
   Her kaynak örnekleri [zaman_ms, ivme1_g, ivme2_g, yuk_g] dizisi olarak iletir. */
(function (g) {
  'use strict';

  // Satır çözümleyici: "ms,ivme1,ivme2,yuk" (başlık ve hatalı satırlar atlanır)
  function parseLine(line) {
    const p = line.trim().split(/[,;\t ]+/);
    if (p.length < 4) return null;
    const v = p.slice(0, 4).map(Number);
    return v.every(Number.isFinite) ? v : null;
  }

  class SimSource {
    constructor(emit, status, fs) { this.emit = emit; this.status = status; this.sim = new Model.Simulator(fs); this.fs = fs; this.t = 0; this.id = 0; this.name = 'Simülasyon'; }
    prefill(sec) { const out = []; for (let i = 0; i < sec * this.fs; i++) out.push(this.sample()); this.emit(out, true); }
    sample() { this.t += 1000 / this.fs; return [Math.round(this.t)].concat(this.sim.next()); }
    start() {
      let last = performance.now(), acc = 0;
      this.id = setInterval(() => {
        const now = performance.now(); acc += (now - last) * this.fs / 1000; last = now;
        const n = Math.min(Math.floor(acc), this.fs); acc -= n;
        const out = []; for (let i = 0; i < n; i++) out.push(this.sample());
        if (out.length) this.emit(out);
      }, 40);
      this.status('live', 'Simülasyon');
    }
    stop() { clearInterval(this.id); this.status('idle', 'Simülasyon · durdu'); }
  }

  class SerialSource {
    constructor(emit, status, baud) { this.emit = emit; this.status = status; this.baud = baud; this.name = 'USB seri'; }
    async start() {
      if (!('serial' in navigator)) { this.status('err', 'Tarayıcı seri portu desteklemiyor'); throw new Error('Bu tarayıcı Web Serial desteklemiyor. Chrome veya Edge kullanın.'); }
      this.port = this.port || await navigator.serial.requestPort();
      await this.port.open({ baudRate: this.baud });
      this.status('live', 'USB seri · ' + this.baud);
      this.run = true; this.loop();
    }
    async loop() {
      const dec = new TextDecoder(); let buf = '';
      try {
        this.reader = this.port.readable.getReader();
        while (this.run) {
          const { value, done } = await this.reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split(/\r?\n/); buf = lines.pop();
          const out = []; for (const l of lines) { const v = parseLine(l); if (v) out.push(v); }
          if (out.length) this.emit(out);
        }
      } catch (e) { this.status('err', 'Seri bağlantı koptu'); }
      finally { try { this.reader.releaseLock(); } catch (e) {} }
    }
    async stop() { this.run = false; try { await this.reader?.cancel(); } catch (e) {} try { await this.port?.close(); } catch (e) {} this.status('idle', 'USB seri · kapalı'); }
  }

  class WsSource {
    constructor(emit, status, url) { this.emit = emit; this.status = status; this.url = url; this.name = 'Wi-Fi'; }
    start() {
      return new Promise((res, rej) => {
        let ws;
        try { ws = new WebSocket(this.url); } catch (e) { this.status('err', 'Geçersiz adres'); return rej(e); }
        this.ws = ws;
        ws.onopen = () => { this.status('live', 'Wi-Fi · bağlı'); res(); };
        ws.onerror = () => { this.status('err', 'Wi-Fi bağlantı hatası'); rej(new Error('WebSocket bağlantısı kurulamadı: ' + this.url)); };
        ws.onclose = () => this.status('idle', 'Wi-Fi · kapalı');
        ws.onmessage = ev => { const out = []; for (const l of String(ev.data).split(/\r?\n/)) { const v = parseLine(l); if (v) out.push(v); } if (out.length) this.emit(out); };
      });
    }
    stop() { try { this.ws?.close(); } catch (e) {} }
  }

  class ReplaySource {
    constructor(emit, status, rows, fs, title) { this.emit = emit; this.status = status; this.rows = rows; this.fs = fs; this.i = 0; this.title = title; this.name = 'Oynatma'; }
    start() {
      let last = performance.now(), acc = 0;
      this.status('live', 'Oynatılıyor · ' + this.title);
      this.id = setInterval(() => {
        const now = performance.now(); acc += (now - last) * this.fs / 1000; last = now;
        const n = Math.floor(acc); acc -= n;
        const out = this.rows.slice(this.i, this.i + n); this.i += n;
        if (out.length) this.emit(out);
        if (this.i >= this.rows.length) { this.stop(); this.status('idle', 'Oynatma bitti'); }
      }, 40);
    }
    stop() { clearInterval(this.id); }
  }

  g.Sources = { SimSource, SerialSource, WsSource, ReplaySource, parseLine };
})(window);
