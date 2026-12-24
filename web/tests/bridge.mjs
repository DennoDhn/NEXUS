// Test helper: replaces the Bluetooth radio by a bridge to the firmware in QEMU. Real Bluetooth is NOT covered.
export const fakeBluetooth = () => {
  const dev = new EventTarget(), data = new EventTarget(); let ws, session; globalThis.maxWrite = 0; globalThis.opens = 0;
  data.readValue = async () => new DataView(new TextEncoder().encode(session).buffer); data.startNotifications = async () => data;
  const cmd = { writeValueWithResponse: async v => { if (ws?.readyState !== 1) throw new Error('GATT Server is disconnected'); maxWrite = Math.max(maxWrite, v.length); ws.send(v); await new Promise(r => setTimeout(r, 15)); } };
  dev.gatt = { connect: async () => { opens++; session = await (await fetch('/session')).text(); ws = new WebSocket(`ws://${location.host}/ws`); ws.binaryType = 'arraybuffer'; const w = ws; await new Promise(r => w.onopen = r);
      w.onmessage = e => { const pad = new Uint8Array(e.data.byteLength + 3); pad.set(new Uint8Array(e.data), 3); const ev = new Event('characteristicvaluechanged'); Object.defineProperty(ev, 'target', { value: { value: new DataView(pad.buffer, 3) } }); data.dispatchEvent(ev); };
      w.onclose = () => dev.dispatchEvent(new Event('gattserverdisconnected')); return { getPrimaryService: async () => ({ getCharacteristic: async u => u.endsWith('2') ? data : cmd }) }; }, disconnect: () => ws?.close() };
  Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => dev } });
};
export const flags = ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets,BlockInsecurePrivateNetworkRequests'];
