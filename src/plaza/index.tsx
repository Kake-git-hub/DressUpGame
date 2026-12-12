/**
 * ひろば（ホームのボタン・「ひろばに だす」を押したときに読み込む）
 */
import { PlazaScreen } from './PlazaScreen';
import type { PlazaScreenProps } from './PlazaScreen';
import './plaza.css';

export default function PlazaRoot(props: PlazaScreenProps) {
  return <PlazaScreen {...props} />;
}
