const { strict: assert } = require('node:assert');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function benchmark(page, input, settled, stats) {
  const press = [], taps = [], drags = [], settle = [];
  async function waitForFrame(count) {
    const limit = performance.now() + 3000;
    while (!settled() || stats().sent <= count) {
      if (performance.now() > limit) throw new Error('LCD update timed out');
      await delay(2);
    }
    return stats().lastAck;
  }
  async function tap(action) {
    const box = await page.locator('#view [data-do="'+action+'"]').first().boundingBox();
    const xy = [Math.floor(box.x+box.width/2),Math.floor(box.y+box.height/2)];
    const count = stats().sent, down = performance.now();
    await input('D',...xy);
    press.push(Math.round(await waitForFrame(count)-down));
    await delay(Math.max(0,down+55-performance.now()));
    const before = stats().sent, start = performance.now();
    await input('U',...xy);
    taps.push(Math.round(await waitForFrame(before)-start));
    await delay(150);
  }
  for (let i = 0; i < 3; i++) {
    await tap('go:tools');
    await tap('back');
  }
  await tap('go:tools');
  for (const up of [true,false,true,false]) {
    const start = performance.now(), y = up ? 228 : 68;
    await input('D',120,y);
    const count = stats().sent;
    for (let j = 1; j <= 40; j++) {
      await delay(Math.max(0,start+j*25-performance.now()));
      await input('M',120,y+(up ? -1 : 1)*j*4);
    }
    const end = performance.now(), sent = stats().sent;
    drags.push(Math.round((sent-count)*1000/(end-start)));
    await input('U',120,up ? 68 : 228);
    const position = await page.locator('#view .scroll').evaluate(el => el.scrollTop);
    assert.equal(position,up ? 160 : 0);
    await delay(450);
    assert.ok(settled() && sent > count);
    settle.push(Math.round(stats().lastAck-end));
  }
  const list = page.locator('#view .scroll');
  const title = await page.locator('#view h1').innerText();
  await input('D',120,158);
  await input('M',120,84);
  assert.equal(await list.evaluate(el => el.scrollTop),74);
  await input('M',120,158);
  await input('U',120,158);
  assert.equal(await list.evaluate(el => el.scrollTop),0);
  assert.equal(await page.locator('#view h1').innerText(),title);
  console.log('Press to highlight ms',press,'release to page ms',taps);
  console.log('Drag fps',drags,'release to last frame ms',settle);
};
