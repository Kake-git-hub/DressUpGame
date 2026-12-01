/**
 * チケットの画面（ホームの「チケット」を押したときに読み込む。ゲームの最初の読み込みには入れない）
 */
import { Tickets } from './Tickets';
import type { TicketsProps } from './Tickets';
import './appStudio.css';

export default function TicketsRoot(props: TicketsProps) {
  return <Tickets {...props} />;
}
