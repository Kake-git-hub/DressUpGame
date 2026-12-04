/**
 * PixiEngine の始まりと片付けの順番
 * 開発用の設定（StrictMode。PC スタジオの「ゲームで確認」は、いつもこれ）では、同じキャンバスで、始める → すぐ片付ける → もう一度始める、の順に走る。
 * 片付けたほうが、キャンバスに触ったり、作りかけの Application を残したりしない。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apps, FakeApp } = vi.hoisted(() => {
  const apps: { destroyCalls: boolean[]; finishInit: () => void }[] = [];
  class FakeApp {
    stage: { addChild: () => void } | null = { addChild: () => {} };
    destroyCalls: boolean[] = []; // 片付けを頼まれたとき、始まりが済んでいたか
    inited = false;
    finishInit: () => void = () => {};
    constructor() {
      apps.push(this);
    }
    init() {
      return new Promise<void>((resolve) => {
        this.finishInit = () => {
          this.inited = true;
          resolve();
        };
      });
    }
    destroy() {
      this.destroyCalls.push(this.inited);
      this.stage = null;
    }
  }
  return { apps, FakeApp };
});
vi.mock('pixi.js', () => ({
  Application: FakeApp,
  Container: class {
    label = '';
  },
  Graphics: class {},
  Sprite: class {},
  Assets: { setPreferences: () => {}, reset: () => {} },
  ColorMatrixFilter: class {},
  Texture: class {},
}));

import { PixiEngine } from '../engine/PixiEngine';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('PixiEngine: 始まりと片付けの順番', () => {
  beforeEach(() => {
    apps.length = 0;
  });

  it('始めてすぐ（同じ流れの中で）片付けたら、Application を作らない（キャンバスに触らない）', async () => {
    const engine = new PixiEngine();
    const done = engine.init(document.createElement('canvas'), 100, 100);
    engine.destroy();
    await done;
    expect(apps).toHaveLength(0);
    expect(engine.isInitialized()).toBe(false);
  });

  it('始まりの途中で片付けたら、始まりが済んでから 1 回だけ片付ける（途中では壊さない）', async () => {
    const engine = new PixiEngine();
    const done = engine.init(document.createElement('canvas'), 100, 100);
    await flush();
    expect(apps).toHaveLength(1);
    engine.destroy();
    expect(apps[0].destroyCalls).toEqual([]);
    apps[0].finishInit();
    await done;
    expect(apps[0].destroyCalls).toEqual([true]);
    expect(engine.isInitialized()).toBe(false);
  });

  it('ふつうに始めて、片付ける', async () => {
    const engine = new PixiEngine();
    const done = engine.init(document.createElement('canvas'), 100, 100);
    await flush();
    apps[0].finishInit();
    await done;
    expect(engine.isInitialized()).toBe(true);
    engine.destroy();
    expect(apps[0].destroyCalls).toEqual([true]);
  });
});
