/**
 * ホームのログインの欄（v0.54.0）: ログインしていない間は、「つくる」「クローゼット」「アルバム」をさわれない
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HomeScreen from '../home/HomeScreen';
import { LoginAsk } from '../home/LoginNotice';

afterEach(cleanup);

describe('ホーム: ログインの欄', () => {
  it('ログインしていない: 欄が大きく出て、「あそぶ」だけ押せる（ほかは 🔒 で、押しても何も起きない。印も出さない）', () => {
    const onPlay = vi.fn();
    const onCreate = vi.fn();
    const onCloset = vi.fn();
    const onAlbum = vi.fn();
    render(<HomeScreen onPlay={onPlay} onCreate={onCreate} onCloset={onCloset} closetDot onAlbum={onAlbum} albumDot login={<button data-testid="slot">login</button>} signedIn={false} />);
    expect(screen.getByTestId('home-login').className).not.toContain('signed-in');
    expect(screen.getByTestId('slot')).toBeTruthy();
    for (const id of ['home-create', 'home-closet', 'home-album']) {
      const button = screen.getByTestId(id) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.className).toContain('locked');
      fireEvent.click(button);
    }
    expect(onCreate).not.toHaveBeenCalled();
    expect(onCloset).not.toHaveBeenCalled();
    expect(onAlbum).not.toHaveBeenCalled();
    expect(screen.queryByTestId('home-closet-dot')).toBeNull();
    expect(screen.queryByTestId('home-album-dot')).toBeNull();
    fireEvent.click(screen.getByTestId('home-play'));
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('ログインしている: 欄は小さく、ボタンはみな押せる。ゲームから来たときの目立たせは、ログインしていない間だけ', () => {
    const onCreate = vi.fn();
    const { rerender } = render(<HomeScreen onPlay={() => undefined} onCreate={onCreate} login={<span />} signedIn loginHighlight />);
    expect(screen.getByTestId('home-login').className).toContain('signed-in');
    expect(screen.getByTestId('home-login').className).not.toContain('highlight');
    fireEvent.click(screen.getByTestId('home-create'));
    expect(onCreate).toHaveBeenCalledTimes(1);
    rerender(<HomeScreen onPlay={() => undefined} onCreate={onCreate} login={<span />} signedIn={false} loginHighlight />);
    expect(screen.getByTestId('home-login').className).toContain('highlight');
  });

  it('欄を渡さなければ（「つくる」を隠した端末）、欄は出さず、ボタンも閉じない', () => {
    const onCreate = vi.fn();
    render(<HomeScreen onPlay={() => undefined} onCreate={onCreate} signedIn={false} />);
    expect(screen.queryByTestId('home-login')).toBeNull();
    fireEvent.click(screen.getByTestId('home-create'));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });
});

describe('📷 のログインの案内', () => {
  it('「ログインへ」と「とじる」', () => {
    const onLogin = vi.fn();
    const onClose = vi.fn();
    render(<LoginAsk onLogin={onLogin} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('login-ask-go'));
    expect(onLogin).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('login-ask-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
