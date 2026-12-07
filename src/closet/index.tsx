/**
 * クローゼット（ホームのボタンを押したときに読み込む）
 * リメイクの注文の演出（OrderShow）は、「つくる」と同じ部品・同じ絵（洋服屋の店員とお店）
 */
import orderArt from '../assets/shop/order.webp';
import shopArt from '../assets/shop/shop.webp';
import ticketArt from '../assets/shop/ticket.webp';
import type { ShopArt } from '../appStudio/OrderShow';
import { Closet } from './Closet';
import type { ClosetProps } from './Closet';
import './closet.css';

const ART: ShopArt = { shop: shopArt, order: orderArt, ticket: ticketArt };

export default function ClosetRoot(props: ClosetProps) {
  return <Closet art={ART} {...props} />;
}
