/**
 * ポーズの画面。ゲームの最初の読み込みには入れず、カメラのボタンを押したときに読み込む
 * （保護者の確認 AdultGate の見た目は、appStudio.css にある）
 */
import './pose.css';
import '../appStudio/appStudio.css';
import { PoseScreen } from './PoseScreen';

export type { PoseScreenProps } from './PoseScreen';
export default PoseScreen;
