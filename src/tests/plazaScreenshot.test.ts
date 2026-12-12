/**
 * PixiEngine.takeScreenshot({ background: false }): 背景を描かずに写して、あとで元へ戻す（ひろばに出す絵）
 */
import { describe, expect, it, vi } from 'vitest';

const { apps, containers, FakeApp } = vi.hoisted(() => {
  const containers: { label: string; visible: boolean }[] = [];
  const apps: { renders: (boolean | undefined)[]; failRender: boolean }[] = [];
  class FakeApp {
    stage = { addChild: () => {} };
    renderer = { resolution: 1 };
    canvas = { width: 100, height: 100, toDataURL: () => 'data:image/png;base64,AAAA' };
    renders: (boolean | undefined)[] = []; // 描いたとき、背景が見えていたか
    failRender = false;
    constructor() {
      apps.push(this);
    }
    async init() {}
    render() {
      this.renders.push(containers.find((c) => c.label === 'backgroundContainer')?.visible);
      if (this.failRender) throw new Error('boom');
    }
    destroy() {}
  }
  return { apps, containers, FakeApp };
});
vi.mock('pixi.js', () => ({
  Application: FakeApp,
  Container: class {
    label = '';
    visible = true;
    constructor() {
      containers.push(this);
    }
  },
  Graphics: class {},
  Sprite: class {},
  Assets: { setPreferences: () => {}, reset: () => {} },
  ColorMatrixFilter: class {},
  Texture: class {},
}));

import { PixiEngine } from '../engine/PixiEngine';

async function ready() {
  apps.length = 0;
  containers.length = 0;
  const engine = new PixiEngine();
  await engine.init(document.createElement('canvas'), 100, 100);
  const background = containers.find((c) => c.label === 'backgroundContainer')!;
  return { engine, app: apps[0], background };
}

describe('PixiEngine: 背景なしの写真', () => {
  it('ふつうの写真は、背景を描く', async () => {
    const { engine, app } = await ready();
    expect(await engine.takeScreenshot()).toBe('data:image/png;base64,AAAA');
    expect(app.renders.at(-1)).toBe(true);
  });

  it('background: false は、背景を描かずに写して、元へ戻す', async () => {
    const { engine, app, background } = await ready();
    expect(await engine.takeScreenshot({ background: false })).toBe('data:image/png;base64,AAAA');
    // 写すときは背景なし。そのあと、画面を背景つきに描き直す
    expect(app.renders).toEqual([false, true]);
    expect(background.visible).toBe(true);
  });

  it('写すのに失敗しても、背景は元へ戻る', async () => {
    const { engine, app, background } = await ready();
    app.failRender = true;
    expect(await engine.takeScreenshot({ background: false })).toBeNull();
    expect(background.visible).toBe(true);
  });

  it('もともと隠れていた背景は、隠れたまま', async () => {
    const { engine, background } = await ready();
    background.visible = false;
    await engine.takeScreenshot({ background: false });
    expect(background.visible).toBe(false);
  });
});
