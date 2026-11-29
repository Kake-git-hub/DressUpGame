/**
 * アルバム（ホームのボタンを押したときに読み込む）
 * （集合写真の、保護者の確認 AdultGate の見た目は appStudio.css にある。注文の演出 OrderShow は、「つくる」・ポーズと同じ部品）
 */
import '../appStudio/appStudio.css';
import type { ShopArt } from '../appStudio/OrderShow';
import orderArt from '../assets/photo/order.webp';
import studioArt from '../assets/photo/studio.webp';
import ticketArt from '../assets/photo/ticket.webp';
import { Album } from './Album';
import type { AlbumProps } from './Album';
import './album.css';

// 注文の演出の絵（写真屋さんとスタジオ。ポーズの画面と同じ絵）
const ART: ShopArt = { shop: studioArt, order: orderArt, ticket: ticketArt };

export default function AlbumRoot(props: AlbumProps) {
  return <Album art={ART} {...props} />;
}
