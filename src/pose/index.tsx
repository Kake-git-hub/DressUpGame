/**
 * ポーズの画面。ゲームの最初の読み込みには入れず、カメラのボタンを押したときに読み込む
 * （保護者の確認 AdultGate の見た目は、appStudio.css にある。注文の演出 OrderShow は、「つくる」と同じ部品）
 */
import './pose.css';
import '../appStudio/appStudio.css';
import type { ShopArt } from '../appStudio/OrderShow';
import orderArt from '../assets/photo/order.webp';
import studioArt from '../assets/photo/studio.webp';
import ticketArt from '../assets/photo/ticket.webp';
import { PoseScreen } from './PoseScreen';
import type { PoseScreenProps } from './PoseScreen';

export type { PoseScreenProps } from './PoseScreen';

// 注文の演出の絵（写真屋さんとスタジオ。この画面と一緒に、開いたときに読み込む）
const ART: ShopArt = { shop: studioArt, order: orderArt, ticket: ticketArt };

export default function PoseRoot(props: PoseScreenProps) {
  return <PoseScreen art={ART} {...props} />;
}
