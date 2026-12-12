/**
 * アプリの中のスタジオ（入口の確認 + 画面）。ゲームの最初の読み込みには入れず、「つくる」を押したときに読み込む。
 */
import { useState } from 'react';
import type { ManifestCategory } from '../content/manifest';
import type { CloudSession } from '../cloud/session';
import type { BackgroundData, ClothingItemData, DollData } from '../types';
import { AdultGate } from './AdultGate';
import orderArt from '../assets/shop/order.webp';
import shopArt from '../assets/shop/shop.webp';
import ticketArt from '../assets/shop/ticket.webp';
import { AppStudio } from './AppStudio';
import type { ShopArt } from './OrderShow';
import './appStudio.css';

export interface StudioRootProps {
  session: CloudSession;
  dolls: DollData[];
  categoriesByDoll: Record<string, ManifestCategory[]>;
  clothing: ClothingItemData[];
  backgrounds?: BackgroundData[]; // 背景の一覧（「はいけい」の絵に使う）
  initialDollId: string;
  onClose: () => void;
  onOrdered?: (jobId: string) => void; // チケットを切ったあとの OK（クローゼットへ）
  plaza?: boolean; // ひろばの背景を作る（v0.93.0）
  skipGate?: boolean; // 保護者の確認をしない（販売を始めるまで）
  demo?: boolean; // 確認用（偽物の裏側）
}

// 注文の演出の絵（洋服屋の店員とお店。この画面と一緒に、開いたときに読み込む）
const ART: ShopArt = { shop: shopArt, order: orderArt, ticket: ticketArt };

export default function StudioRoot({ session, dolls, categoriesByDoll, clothing, backgrounds, initialDollId, onClose, onOrdered, plaza = false, skipGate = false, demo = false }: StudioRootProps) {
  // 保護者の確認は、開くたびに毎回たずねる（覚えない）
  const [confirmed, setConfirmed] = useState(skipGate);
  // 確認の間も、うしろは「つくる」の画面の色（ホームや遊ぶ画面は、うしろに無い）
  if (!confirmed) {
    return (
      <>
        <div className="studio-screen" aria-hidden="true" />
        <AdultGate onCancel={onClose} onPass={() => setConfirmed(true)} />
      </>
    );
  }
  return <AppStudio session={session} dolls={dolls} categoriesByDoll={categoriesByDoll} clothing={clothing} backgrounds={backgrounds} initialDollId={initialDollId} onClose={onClose} onOrdered={onOrdered} plaza={plaza} demo={demo} art={ART} />;
}
