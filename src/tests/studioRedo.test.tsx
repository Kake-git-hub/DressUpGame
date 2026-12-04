/**
 * スタジオの「作り直す」: 直してほしいことを書いてから、作り直す
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RedoButton } from '../studio/RedoButton';

describe('RedoButton', () => {
  it('押すとコメントの欄が出て、書いた内容と一緒に作り直す', () => {
    const onRedo = vi.fn();
    render(<RedoButton onRedo={onRedo} />);
    expect(screen.queryByTestId('redo-comment')).toBeNull();
    fireEvent.click(screen.getByTestId('redo-open'));
    expect(onRedo).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('redo-comment'), { target: { value: ' そでを みじかく ' } });
    fireEvent.click(screen.getByTestId('redo-go'));
    expect(onRedo).toHaveBeenCalledWith('そでを みじかく');
  });
  it('コメントが空でも作り直せる。「やめる」で欄を閉じる', () => {
    const onRedo = vi.fn();
    render(<RedoButton onRedo={onRedo} />);
    fireEvent.click(screen.getByTestId('redo-open'));
    fireEvent.click(screen.getByTestId('redo-cancel'));
    expect(screen.queryByTestId('redo-comment')).toBeNull();
    expect(onRedo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('redo-open'));
    fireEvent.click(screen.getByTestId('redo-go'));
    expect(onRedo).toHaveBeenCalledWith('');
  });
});
