// Connects and, if the stick does not know this browser yet, compares the codes and presses button A of the emulated stick.
import assert from 'node:assert/strict';
/** The small web server of the stick drops the oldest of its few connections, so a request may need a second try. */
export const get = async u => { for (let i = 0; ; i++) try { return await (await fetch(u, { headers: { connection: 'close' } })).text(); } catch (e) { if (i > 4) throw e; await new Promise(r => setTimeout(r, 200)); } };
export async function connect(p, base) {
  const state = () => p.evaluate(() => nx.dev.state); assert.equal(await state(), 'off'); await p.click('#conn');
  for (let i = 0; i < 200; i++) {
    const s = await state(); if (s === 'on') return;
    if (s === 'asking') { const code = await p.evaluate(() => nx.dev.code), shown = await get(`${base}press?peek`); if (shown) { assert.equal(shown, code); await get(`${base}press?a`); await p.waitForFunction(() => nx.dev.state !== 'asking'); } }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`not connected: ${await p.evaluate(() => nx.dev.error)}`);
}
